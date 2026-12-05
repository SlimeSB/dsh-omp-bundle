import { Service, type Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import z from '@deepseek-ai/schemastery'
import { z as zod } from 'zod'
import type { ZodType } from 'zod'
import { applyEvent, EMPTY_TREE, factsOf, filesBlock, filesOf, keepRanges, onBranch, replacedOf } from '@dsh-omp/tree-core'
import type { TreeState } from '@dsh-omp/tree-core'
import { summarize as runSummary } from '@dsh-omp/tree-core/host'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Message } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-token-meter'
import { BranchToolHistory, installBranchView, treeOf } from './view.ts'
import { registerTreeTools } from './tools.ts'
import type { Session, SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session'

const BRANCH_SUMMARY_INSTRUCTION = 'Summarize the abandoned branch for the next turn: what was attempted, what was decided, which files changed, and what remains open. Plain text only.'

const BRANCH_SUMMARY_PREAMBLE = 'User explored another conversation branch, then returned here.\nExploration summary:'

const SUMMARY_MAX_TOKENS = 2048

const PREVIEW_MAX_CHARS = 16_000

const controllers = new WeakMap<Agent, AbortController>()

function textOfBlocks(blocks: unknown): string {
  if (!Array.isArray(blocks)) return ''
  return blocks.flatMap((block) => {
    if (typeof block !== 'object' || block === null || !('type' in block) || block.type !== 'text') return []
    if (!('text' in block) || typeof block.text !== 'string') return []
    return [block.text]
  }).join('\n')
}

/** The text a rewound user request restores into the editor. */
function userTextOf(session: Session, seq: number): string | null {
  const event = session.eventAt(seq as SessionSeq)
  if (event === undefined || event.type !== 'user/message') return null
  const text = event.data.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
  return text === '' ? null : text
}

/** Every committed event this move drops, oldest first; log-only events included. */
function abandonedEvents(session: Session, state: TreeState, leaf: number | null): SessionEvent[] {
  const next = keepRanges({ ...state, jumps: [...state.jumps, { seq: session.seq, target: leaf }] })
  const current = keepRanges(state)
  const events: SessionEvent[] = []
  for (let at = 0; at < session.seq; at += 1) {
    if (!onBranch(current, at) || onBranch(next, at)) continue
    const event = session.eventAt(at as SessionSeq)
    if (event !== undefined) events.push(event)
  }
  return events
}

/** OMP sizes a branch summary to the window: keep the newest messages that fit, oldest dropped. */
function fitToWindow(ctx: Context, agent: Agent, messages: readonly Message[], reserveTokens: number): readonly Message[] {
  const meter = ctx.get('tokenMeter')
  const contextWindow = agent.session.requestContext()?.contextWindow
  if (meter === undefined || contextWindow === undefined) return messages
  const budget = contextWindow - reserveTokens
  const kept: Message[] = []
  let total = 0
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined) continue
    const tokens = meter.estimateMessage(message)
    if (kept.length > 0 && total + tokens > budget) break
    total += tokens
    kept.unshift(message)
  }
  return kept
}

/** Images a rewound user message carried, in order. */
function imagesOf(session: Session, seq: number): readonly unknown[] {
  const event = session.eventAt(seq as SessionSeq)
  if (event === undefined || event.type !== 'user/message') return []
  return event.data.content.filter(block => block.type === 'image')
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

export { BranchToolHistory, installBranchView, treeOf }

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'omp-tree/branch-summary': { readonly kind: 'omp-tree/branch-summary' }
    'omp-tree/checkpoint-reminder': { readonly kind: 'omp-tree/checkpoint-reminder' }
  }
}

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    'plugin:omp-tree/jump': { node: number | null }
    'plugin:omp-tree/shadow': { kind: 'compaction' | 'prompt' | 'prune', shadowed: readonly number[], atSeq: number, tokens: number }
    'plugin:omp-tree/unshadow': { shadow: number, target: number | null }
    'plugin:omp-tree/label': { node: number, label: string }
    'plugin:omp-tree/checkpoint': { goal: string, call: string, node: number | null, startedAt: string }
    'plugin:omp-tree/rewind': { checkpoint: number, report: string }
    'plugin:omp-tree/rewind-done': { checkpoint: number }
  }
}

const treeSchema: ZodType<TreeState> = zod.object({
  nodes: zod.array(zod.object({
    seq: zod.number().int().nonnegative(),
    parent: zod.number().int().nonnegative().nullable(),
    kind: zod.enum(['user', 'assistant', 'tool', 'compaction', 'branch-summary', 'developer', 'system', 'model']),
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
  elisions: zod.array(zod.union([
    zod.object({
      seq: zod.number().int().nonnegative(),
      node: zod.number().int().nonnegative(),
      kind: zod.literal('tool-result'),
      replacement: zod.string(),
      tokens: zod.number().int().nonnegative(),
      preview: zod.string(),
    }).strict(),
    zod.object({
      seq: zod.number().int().nonnegative(),
      node: zod.number().int().nonnegative(),
      kind: zod.literal('text'),
      regions: zod.array(zod.object({
        block: zod.number().int().nonnegative(),
        start: zod.number().int().nonnegative(),
        end: zod.number().int().nonnegative(),
        replacement: zod.string(),
      }).strict()).min(1),
      tokens: zod.number().int().nonnegative(),
      preview: zod.string(),
    }).strict(),
  ])),
  calls: zod.record(zod.string(), zod.string()),
  model: zod.string().nullable(),
  replacements: zod.array(zod.object({
    seq: zod.number().int().nonnegative(),
    start: zod.number().int().nonnegative(),
    end: zod.number().int().nonnegative(),
  }).strict()),
}).strict()

/** The folded tree, published whole; summaries skip it because it grows with the log. */
export const treeProjection = {
  key: 'ompTree',
  stateVersion: 13,
  stateSchema: treeSchema,
  init: () => EMPTY_TREE,
  apply: applyEvent,
  wire: { viewSchema: treeSchema, view: state => state, summary: false },
} satisfies ProjectionDefinition<'ompTree', TreeState>

/** `ctx.ompSessionTree`: folds the tree, moves the branch leaf, and owns the Session view layer. */
export default class SessionTreeService extends TypertRemoteService {
  static inject = ['sessionProjections', 'llm', 'sessions', 'tools']

  /** OMP's `checkpoint.enabled` and `branchSummary` settings: tools and summarization stay off until config enables them. */
  static Config = z.object({
    checkpointEnabled: z.boolean().default(false),
    branchSummaryEnabled: z.boolean().default(false),
    branchSummaryReserveTokens: z.number().default(16_384),
  })

  private readonly checkpointEnabled: boolean

  private readonly branchSummaryEnabled: boolean

  private readonly branchSummaryReserveTokens: number

  constructor(ctx: Context, config: { checkpointEnabled?: boolean, branchSummaryEnabled?: boolean, branchSummaryReserveTokens?: number } = {}) {
    super(ctx, 'ompSessionTree')
    this.checkpointEnabled = config.checkpointEnabled ?? false
    this.branchSummaryEnabled = config.branchSummaryEnabled ?? false
    this.branchSummaryReserveTokens = config.branchSummaryReserveTokens ?? 16_384
  }

  protected async [Service.init](): Promise<void> {
    this.ctx.effect(() => installBranchView(this.ctx), 'omp-session-tree: branch view')
    await this.ctx.sessionProjections.register(treeProjection)
    registerTreeTools(this.ctx, this.checkpointEnabled)
  }

  /** Folded tree for the branch; the compaction engine prices elisions through it. */
  stateOf(session: Session): TreeState {
    return treeOf(session)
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

  /** Move the leaf to any node; a user request rewinds before itself and restores its text. */
  @Remote
  async move(agent: Agent, node: number, branchSummary: boolean, customInstructions?: string): Promise<{ draft: string | null, images: readonly unknown[] }> {
    try {
      return await agent.runMaintenance(async (signal) => {
        const session = agent.session
        const state = treeOf(session)
        const target = state.nodes.find(candidate => candidate.seq === node)
        if (target === undefined) throw new Error(`omp-session-tree: ${node} is not a tree node`)
        if (replacedOf(state).includes(node)) throw new Error(`omp-session-tree: ${node} was replaced by newer content`)
        const checkpoint = target.kind === 'compaction' ? checkpointOf(session, node) : null
        const rewind = target.kind === 'user' && !target.injected
        const leaf = target.kind === 'compaction' ? checkpoint ?? node : rewind ? target.parent : node
        let summaryText: string | null = null
        if (branchSummary && this.branchSummaryEnabled) {
          const events = abandonedEvents(session, state, leaf)
          const messages: Message[] = events.flatMap((event) => {
            const message = session.deriveEventMessage(event)
            return message === null ? [] : [message]
          })
          if (messages.length > 0) {
            const controller = new AbortController()
            controllers.set(agent, controller)
            try {
              const operationSignal = AbortSignal.any([signal, controller.signal])
              const call = await runSummary(this.ctx, agent, {
                messages: fitToWindow(this.ctx, agent, messages, this.branchSummaryReserveTokens),
                instruction: customInstructions?.trim() || BRANCH_SUMMARY_INSTRUCTION,
              }, SUMMARY_MAX_TOKENS, operationSignal)
              const text = textOfBlocks(call.summary).trim()
              const files = filesBlock(filesOf(events))
              if (text !== '') summaryText = `${BRANCH_SUMMARY_PREAMBLE}\n${text}${files === '' ? '' : `\n${files}`}`
            } finally {
              if (controllers.get(agent) === controller) controllers.delete(agent)
            }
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

  /** Abort the branch summary a live move is running. */
  @Remote
  async cancelMove(agent: Agent): Promise<null> {
    controllers.get(agent)?.abort()
    return null
  }

  /** Images a rewound user request carried, for the rewind view's fork path. */
  @Remote
  async images(agent: Agent, node: number): Promise<readonly unknown[]> {
    const session = agent.session
    const target = treeOf(session).nodes.find(candidate => candidate.seq === node)
    if (target === undefined) throw new Error(`omp-session-tree: ${node} is not a tree node`)
    return imagesOf(session, node)
  }

  /** Panel feature probe: whether a jump may summarize the abandoned branch. */
  @Remote
  async features(agent: Agent): Promise<{ branchSummary: boolean }> {
    void agent
    return { branchSummary: this.branchSummaryEnabled }
  }

  /** Full user text a rewound request restores into the editor. */
  @Remote
  async draft(agent: Agent, node: number): Promise<string | null> {
    const session = agent.session
    const target = treeOf(session).nodes.find(candidate => candidate.seq === node)
    if (target === undefined) throw new Error(`omp-session-tree: ${node} is not a tree node`)
    return userTextOf(session, node)
  }

  /** Full text behind one tree row, for the panel preview. */
  @Remote
  async preview(agent: Agent, node: number): Promise<{ text: string, kind: string }> {
    const session = agent.session
    const target = treeOf(session).nodes.find(candidate => candidate.seq === node)
    if (target === undefined) throw new Error(`omp-session-tree: ${node} is not a tree node`)
    const event = session.eventAt(node as SessionSeq)
    let text = target.preview
    if (event !== undefined) {
      const facts = factsOf(event)
      if (facts.type === 'compaction/summary') {
        const data: unknown = facts.data
        const full = typeof data === 'object' && data !== null && 'summary' in data ? textOfBlocks(data.summary) : ''
        if (full !== '') text = full
      } else {
        const message = session.deriveEventMessage(event)
        const full = message === null ? '' : textOfBlocks(message.content)
        if (full !== '') text = full
      }
    }
    return { text: text.slice(0, PREVIEW_MAX_CHARS), kind: target.kind }
  }
}
