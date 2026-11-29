import { Service, type Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { appendPluginRecord } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z as zod } from 'zod'
import type { ZodType } from 'zod'
import { applyEvent, EMPTY_TREE, isBranchPoint, keepRanges, onBranch } from '@dsh-omp/tree-core'
import type { TreeNode, TreeState } from '@dsh-omp/tree-core'
import { summarize as runSummary } from '@dsh-omp/tree-core/host'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Message } from '@deepseek-ai/dsh-llm'
import { installBranchView, treeOf } from './view.ts'
import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'

const BRANCH_SUMMARY_INSTRUCTION = 'Summarize the abandoned branch for the next turn: what was attempted, what was decided, which files changed, and what remains open. Plain text only.'

const SUMMARY_MAX_TOKENS = 2048

/** The text a rewound user request restores into the editor. */
function userTextOf(session: Session, seq: number): string | null {
  const event = session.eventAt(seq as SessionSeq)
  if (event === undefined || event.type !== 'user/message') return null
  const text = event.data.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
  return text === '' ? null : text
}

/** Messages on the old branch that the new leaf drops, oldest first. */
function abandonedMessages(session: Session, state: TreeState, leaf: number | null): Message[] {
  const ranges = keepRanges({ ...state, jumps: [...state.jumps, { seq: session.seq, target: leaf }] })
  const messages: Message[] = []
  for (const seq of session.surface.nodes) {
    if (onBranch(ranges, seq)) continue
    const event = session.eventAt(seq as SessionSeq)
    const message = event === undefined ? null : session.deriveEventMessage(event)
    if (message !== null) messages.push(message)
  }
  return messages
}

/** Images a rewound user message carried, in order. */
function imagesOf(session: Session, seq: number): readonly unknown[] {
  const event = session.eventAt(seq as SessionSeq)
  if (event === undefined || event.type !== 'user/message') return []
  return event.data.content.filter(block => block.type === 'image')
}

/** A cut the LLM adapter can serialize: a tail may not keep an unanswered tool call. */
function jumpable(session: Session, node: TreeNode): boolean {
  if (isBranchPoint(node)) return true
  if (node.kind !== 'assistant') return false
  const event = session.eventAt(node.seq as SessionSeq)
  return event !== undefined && event.type === 'assistant/message'
    && !event.data.message.content.some(block => block.type === 'tool-call')
}

/** The checkpoint message a compaction summary produced; jumping there replays the compacted view. */
function checkpointOf(session: Session, summary: number): number | null {
  for (let at = summary + 1; at < session.seq; at += 1) {
    const event = session.eventAt(at as SessionSeq)
    if (event === undefined || event.type !== 'user/message') continue
    if (event.sourceEventSeqs?.includes(summary as SessionSeq) === true) return at
  }
  return null
}

export { installBranchView }

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'omp-tree/branch-summary': { readonly kind: 'omp-tree/branch-summary' }
  }
}

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    'plugin:omp-tree/jump': { node: number | null }
    'plugin:omp-tree/shadow': { kind: 'compaction' | 'prompt' | 'prune', shadowed: readonly number[], atSeq: number, tokens: number }
    'plugin:omp-tree/unshadow': { shadow: number, target: number | null }
    'plugin:omp-tree/label': { node: number, label: string }
  }
}

const treeSchema: ZodType<TreeState> = zod.object({
  nodes: zod.array(zod.object({
    seq: zod.number().int().nonnegative(),
    parent: zod.number().int().nonnegative().nullable(),
    kind: zod.enum(['user', 'assistant', 'tool', 'compaction']),
    preview: zod.string(),
    injected: zod.boolean(),
    source: zod.string().nullable(),
    label: zod.string().nullable(),
  }).strict()),
  cursor: zod.number().int().nonnegative().nullable(),
  jumps: zod.array(zod.object({
    seq: zod.number().int().nonnegative(),
    target: zod.number().int().nonnegative().nullable(),
  }).strict()),
  shadows: zod.array(zod.object({
    seq: zod.number().int().nonnegative(),
    atSeq: zod.number().int().nonnegative(),
    shadowed: zod.array(zod.number().int().nonnegative()),
    tokens: zod.number().int().nonnegative(),
  }).strict()),
  unshadows: zod.array(zod.number().int().nonnegative()),
}).strict()

/** The folded tree, published whole; summaries skip it because it grows with the log. */
export const treeProjection = {
  key: 'ompTree',
  stateVersion: 8,
  stateSchema: treeSchema,
  init: () => EMPTY_TREE,
  apply: applyEvent,
  wire: { viewSchema: treeSchema, view: state => state, summary: false },
} satisfies ProjectionDefinition<'ompTree', TreeState>

/** `ctx.ompSessionTree`: folds the tree, moves the branch leaf, and owns the Session view layer. */
export default class SessionTreeService extends TypertRemoteService {
  static inject = ['sessionProjections', 'llm', 'sessions']

  constructor(ctx: Context) {
    super(ctx, 'ompSessionTree')
  }

  protected async [Service.init](): Promise<void> {
    this.ctx.effect(() => installBranchView(this.ctx), 'omp-session-tree: branch view')
    await this.ctx.sessionProjections.register(treeProjection)
  }

  /** Labels are presentation only: a plugin record the fold applies to one node. */
  @Remote
  async label(agent: Agent, node: number, label: string): Promise<null> {
    const state = treeOf(agent.session)
    if (!state.nodes.some(candidate => candidate.seq === node)) throw new Error(`omp-session-tree: ${node} is not a tree node`)
    appendPluginRecord(agent.session, 'plugin:omp-tree/label', { node, label })
    return null
  }

  /** Cancel one compaction's shadow; a leaf parked on its checkpoint follows the surface back. */
  @Remote
  async cancelCompaction(agent: Agent, node: number): Promise<null> {
    const session = agent.session
    const state = treeOf(session)
    const target = state.nodes.find(candidate => candidate.seq === node)
    if (target === undefined || target.kind !== 'compaction') throw new Error(`omp-session-tree: ${node} is not a compaction node`)
    const checkpoint = checkpointOf(session, node)
    if (checkpoint === null) throw new Error(`omp-session-tree: compaction ${node} has no checkpoint message`)
    const shadow = state.shadows.find(candidate => candidate.atSeq === checkpoint && !state.unshadows.includes(candidate.seq))
    if (shadow === undefined) throw new Error(`omp-session-tree: compaction ${node} has no shadow record to cancel`)
    const nodes = session.surface.nodes
    const at = nodes.indexOf(checkpoint as SessionSeq)
    const tail = at >= 0 ? nodes.slice(at + 1) : []
    // No kept tail: the leaf belongs on the last restored original, not on the prefix.
    const cursor = state.cursor !== checkpoint
      ? state.cursor
      : tail.at(-1) ?? shadow.shadowed.at(-1) ?? null
    appendPluginRecord(session, 'plugin:omp-tree/unshadow', { shadow: shadow.seq, target: cursor })
    return null
  }

  /** Move the leaf to a node; a user request rewinds before itself and restores its text. */
  @Remote
  async move(agent: Agent, node: number, branchSummary: boolean): Promise<{ draft: string | null, images: readonly unknown[] }> {
    try {
      return await agent.runMaintenance(async (signal) => {
        const session = agent.session
        const state = treeOf(session)
        const target = state.nodes.find(candidate => candidate.seq === node)
        if (target === undefined) throw new Error(`omp-session-tree: ${node} is not a tree node`)
        if (!jumpable(session, target)) throw new Error(`omp-session-tree: ${node} is not a safe jump target; pick a user request, a compaction, or an assistant message without tool calls`)
        const checkpoint = target.kind === 'compaction' ? checkpointOf(session, node) : null
        if (target.kind === 'compaction' && checkpoint === null) throw new Error(`omp-session-tree: compaction ${node} has no checkpoint message`)
        const rewind = target.kind === 'user' && !target.injected
        const leaf = checkpoint ?? (rewind ? target.parent : node)
        let summaryText: string | null = null
        if (branchSummary) {
          const messages = abandonedMessages(session, state, leaf)
          if (messages.length > 0) {
            const call = await runSummary(this.ctx, agent, { messages, instruction: BRANCH_SUMMARY_INSTRUCTION }, SUMMARY_MAX_TOKENS, signal)
            summaryText = call.summary.filter(block => block.type === 'text').map(block => block.text).join('\n').trim()
          }
        }
        if (treeOf(session).cursor !== state.cursor) throw new Error('omp-session-tree: the branch moved before the jump could be committed')
        if (leaf !== state.cursor) appendPluginRecord(session, 'plugin:omp-tree/jump', { node: leaf })
        if (summaryText !== null && summaryText !== '') {
          session.append('user/message', createUserMessage({
            content: [{ type: 'text', text: `<branch-summary>\n${summaryText}\n</branch-summary>` }],
            source: { kind: 'omp-tree/branch-summary' },
          }), { surfaceOp: 'append' })
        }
        return { draft: rewind ? userTextOf(session, node) : null, images: rewind ? imagesOf(session, node) : [] }
      })
    } catch (error: unknown) {
      if (error instanceof Error && error.message.includes('already has active work')) throw new Error('omp-session-tree: wait for the running turn to settle')
      throw error
    }
  }
}
