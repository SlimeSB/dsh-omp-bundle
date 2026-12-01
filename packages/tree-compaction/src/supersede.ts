import type { Context } from '@deepseek-ai/cordis'
import type { Message, ToolResultMessage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-token-meter'
import { elideMessage, elisionsOf, previewOfMessage } from '@dsh-omp/tree-core'
import type { TreeElision, TreeElisionInput, TreeState } from '@dsh-omp/tree-core'
import type { ShakePlan } from './shake.ts'

/** Exact placeholder written over a read a newer read of the same file made stale. */
export const SUPERSEDED_NOTICE = '[Superseded by a newer read of this file]'

export interface SupersedeOptions {
  /** Warm prompt-cache suffix above which a candidate waits for a cold-cache pass; undefined prunes unconditionally. */
  readonly suffixBudget: number | undefined
}

interface ReadCall {
  readonly args: Record<string, unknown> | undefined
  readonly path: string
  readonly selector: string
}

interface ReadResult {
  readonly seq: number
  readonly path: string
  readonly key: string
  readonly complete: boolean
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/** The read call behind one result, and whether the result proves it showed the whole file. */
function readCallOf(call: ReadCall, message: ToolResultMessage, meta: unknown): { path: string, selector: string, complete: boolean } {
  const details = recordOf(meta)
  const lines = details?.['lines']
  const last = Array.isArray(lines) && lines.length > 0 ? recordOf(lines[lines.length - 1])?.['number'] : undefined
  const complete = call.args?.['offset'] === undefined
    && call.args?.['limit'] === undefined
    && typeof details?.['totalLines'] === 'number'
    && details['offset'] === 1
    && last === details['totalLines']
    && message.content.some(block => block.type === 'text' && block.text.length > 0)
  return { path: call.path, selector: call.selector, complete }
}

/** Plan the elisions that retire reads a newer read of the same file superseded. */
export function planSupersede(
  ctx: Context,
  session: Session,
  state: TreeState,
  options: SupersedeOptions,
): ShakePlan {
  const meter = ctx.tokenMeter
  const active = new Map<number, TreeElision>()
  for (const elision of elisionsOf(state)) active.set(elision.node, elision)
  const calls = new Map<string, ReadCall>()
  for (let at = 0; at < session.seq; at += 1) {
    const event = session.eventAt(at as SessionSeq)
    if (event?.type !== 'tool/call' || event.data.name !== 'read') continue
    let args: Record<string, unknown> | undefined
    try {
      args = recordOf(JSON.parse(event.data.arguments))
    } catch {
      args = undefined
    }
    const raw = args?.['file_path'] ?? args?.['path']
    if (typeof raw !== 'string' || raw === '' || raw.includes('://')) continue
    calls.set(event.data.callId, {
      args,
      path: raw,
      selector: `${String(args?.['offset'] ?? 1)}:${String(args?.['limit'] ?? '')}`,
    })
  }
  const nodes = session.surface.nodes
  const messages = new Map<number, Message | null>()
  const readOf = (seq: number): { message: Message | null, result: ReadResult | null } => {
    const cached = messages.get(seq)
    if (cached !== undefined) return { message: cached, result: null }
    const event = session.eventAt(seq as SessionSeq)
    const message = event === undefined ? null : session.deriveEventMessage(event)
    messages.set(seq, message)
    if (event?.type !== 'tool/result' || message === null || message.role !== 'tool' || message.isError === true) {
      return { message, result: null }
    }
    const call = calls.get(message.toolCallId)
    if (call === undefined) return { message, result: null }
    const read = readCallOf(call, message, event.data.meta)
    return {
      message,
      result: { seq, path: read.path, key: `${read.path}\u0000${read.selector}`, complete: read.complete },
    }
  }
  const reads: ReadResult[] = []
  const newestComplete = new Map<string, number>()
  for (const seq of nodes) {
    const read = readOf(seq).result
    if (read === null) continue
    reads.push(read)
    if (read.complete) newestComplete.set(read.path, seq)
  }
  const newestByKey = new Map<string, number>()
  for (const read of reads) newestByKey.set(read.key, read.seq)
  const prices = new Map<number, number>()
  const price = (seq: number): number => {
    const cached = prices.get(seq)
    if (cached !== undefined) return cached
    let message = readOf(seq).message
    const elision = active.get(seq)
    if (message !== null && elision !== undefined) message = elideMessage(message, elision)
    const tokens = message === null ? 0 : meter.estimateMessage(message)
    prices.set(seq, tokens)
    return tokens
  }
  const suffix = new Map<number, number>()
  let after = 0
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const seq = nodes[index]
    if (seq === undefined) continue
    suffix.set(seq, after)
    after += price(seq)
  }
  const elisions: TreeElisionInput[] = []
  let total = 0
  for (const read of reads) {
    if (active.has(read.seq)) continue
    const complete = newestComplete.get(read.path)
    if ((complete === undefined || read.seq >= complete) && (newestByKey.get(read.key) ?? 0) <= read.seq) continue
    const budget = options.suffixBudget
    if (budget !== undefined && (suffix.get(read.seq) ?? 0) > budget) continue
    const message = readOf(read.seq).message
    if (message === null) continue
    const before = price(read.seq)
    const final = elideMessage(message, { seq: 0, node: read.seq, kind: 'tool-result', replacement: SUPERSEDED_NOTICE, tokens: 0, preview: SUPERSEDED_NOTICE })
    const tokens = Math.max(0, before - meter.estimateMessage(final))
    if (tokens === 0) continue
    elisions.push({ node: read.seq, kind: 'tool-result', replacement: SUPERSEDED_NOTICE, tokens, preview: previewOfMessage(final) })
    total += tokens
  }
  return { elisions, tokens: total }
}
