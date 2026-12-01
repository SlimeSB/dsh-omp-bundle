import type { Context } from '@deepseek-ai/cordis'
import type { Message } from '@deepseek-ai/dsh-llm'
import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-token-meter'
import { elideMessage, elisionsOf, previewOfMessage, scanTextBlocks } from '@dsh-omp/tree-core'
import type { ElisionRegion, TreeElision, TreeElisionInput, TreeState } from '@dsh-omp/tree-core'

export interface ShakeOptions {
  /** Keep the newest context tokens intact. */
  readonly protectTokens: number
  /** Write nothing when the estimated saving is below this. */
  readonly minSavings: number
}

/** Auto-shake: conservative tail protection and savings gate. */
export const AUTO_SHAKE: ShakeOptions = { protectTokens: 16_000, minSavings: 4_000 }

/** Manual `/shake`: aggressive, still keeps the tail the agent is working from. */
export const MANUAL_SHAKE: ShakeOptions = { protectTokens: 4_000, minSavings: 0 }

/** Overflow rescue: the blocker may be the newest result, so no tail is protected. */
export const RESCUE_SHAKE: ShakeOptions = { protectTokens: 0, minSavings: 0 }

export interface ShakePlan {
  readonly elisions: readonly TreeElisionInput[]
  readonly tokens: number
}

const BLOCK_MIN_TOKENS = 400
const PROBE = '[shaken]'

function toolCallsOf(session: Session): ReadonlyMap<string, string> {
  const calls = new Map<string, string>()
  for (let at = 0; at < session.seq; at += 1) {
    const event = session.eventAt(at as SessionSeq)
    if (event?.type === 'tool/call') calls.set(event.data.callId, event.data.name)
  }
  return calls
}

/** OMP also protects skill/spill reads; dsh has no read-scheme for either, so only the skill tool remains. */
function protectedCall(name: string | undefined): boolean {
  return name === 'skill'
}

/** Plan the elisions that would shrink the branch; writing them is the caller's job. */
export function planShake(ctx: Context, session: Session, state: TreeState, options: ShakeOptions): ShakePlan {
  const meter = ctx.tokenMeter
  const calls = toolCallsOf(session)
  const active = new Map<number, TreeElision>()
  for (const elision of elisionsOf(state)) active.set(elision.node, elision)
  const effective = (seq: number): Message | null => {
    const event = session.eventAt(seq as SessionSeq)
    if (event === undefined) return null
    const message = session.deriveEventMessage(event)
    if (message === null) return null
    const elision = active.get(seq)
    return elision === undefined ? message : elideMessage(message, elision)
  }
  const prices = new Map<number, number>()
  const price = (seq: number): number => {
    const cached = prices.get(seq)
    if (cached !== undefined) return cached
    const message = effective(seq)
    const tokens = message === null ? 0 : meter.estimateMessage(message)
    prices.set(seq, tokens)
    return tokens
  }
  const nodes = session.surface.nodes
  const protect = new Set<number>()
  let later = 0
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const seq = nodes[index]
    if (seq === undefined) continue
    if (later < options.protectTokens) protect.add(seq)
    later += price(seq)
  }
  const elisions: TreeElisionInput[] = []
  let total = 0
  for (const seq of nodes) {
    if (protect.has(seq) || active.has(seq)) continue
    const event = session.eventAt(seq)
    if (event === undefined || (event.type === 'user/message' && event.data.source.kind === 'compact-checkpoint')) continue
    const message = effective(seq)
    if (message === null) continue
    const before = price(seq)
    if (message.role === 'tool') {
      if (protectedCall(calls.get(message.toolCallId))) continue
      if (!message.content.some(block => block.type === 'text' && block.text.length > 0)) continue
      const probe = elideMessage(message, { seq: 0, node: seq, kind: 'tool-result', replacement: PROBE, tokens: 0, preview: '' })
      const removed = Math.max(0, before - meter.estimateMessage(probe))
      if (removed === 0) continue
      const replacement = `[shaken ~${removed} tokens]`
      const final = elideMessage(message, { seq: 0, node: seq, kind: 'tool-result', replacement, tokens: 0, preview: '' })
      const tokens = Math.max(0, before - meter.estimateMessage(final))
      if (tokens === 0) continue
      elisions.push({ node: seq, kind: 'tool-result', replacement, tokens, preview: replacement })
      total += tokens
      continue
    }
    if (message.role !== 'assistant' && message.role !== 'user' && message.role !== 'developer') continue
    const regions: ElisionRegion[] = []
    for (const [block, content] of message.content.entries()) {
      if (content.type !== 'text' || content.text.length === 0) continue
      for (const range of scanTextBlocks(content.text)) {
        if (range.end <= range.start) continue
        const probe = elideMessage(message, {
          seq: 0, node: seq, kind: 'text', tokens: 0, preview: '',
          regions: [{ block, start: range.start, end: range.end, replacement: PROBE }],
        })
        const removed = Math.max(0, before - meter.estimateMessage(probe))
        if (removed < BLOCK_MIN_TOKENS) continue
        regions.push({ block, start: range.start, end: range.end, replacement: `[shaken ~${removed} tokens]` })
      }
    }
    if (regions.length === 0) continue
    const final = elideMessage(message, { seq: 0, node: seq, kind: 'text', tokens: 0, preview: '', regions })
    const tokens = Math.max(0, before - meter.estimateMessage(final))
    if (tokens === 0) continue
    elisions.push({ node: seq, kind: 'text', regions, tokens, preview: previewOfMessage(final) })
    total += tokens
  }
  if (total < options.minSavings) return { elisions: [], tokens: 0 }
  return { elisions, tokens: total }
}
