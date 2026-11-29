import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { SessionProjectionSummaryExcluded } from '@deepseek-ai/dsh-session-projection/types'

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Session tree folded from the surface log; excluded from Session summaries. */
    ompTree: SessionProjectionSummaryExcluded<TreeState>
  }
}

/** What one row of the tree was taken from. */
export type TreeNodeKind = 'user' | 'assistant' | 'tool' | 'compaction'

/** One conversation entry committed to the log; `seq` is its identity. */
export interface TreeNode {
  readonly seq: number
  readonly parent: number | null
  readonly kind: TreeNodeKind
  readonly preview: string
  /** A context injection rather than a human request; only real requests make safe cut points. */
  readonly injected: boolean
  /** Injection source of a context message (e.g. `time-context`); null for a real entry. */
  readonly source: string | null
  readonly label: string | null
}

/** One leaf move: after this record the branch continues from `target`. */
export interface TreeJump {
  readonly seq: number
  /** Leaf after the jump; null rewinds to the empty root. */
  readonly target: number | null
}

/** One shadow record: the seqs it removed, valid only while its checkpoint is on the branch. */
export interface TreeShadow {
  readonly seq: number
  readonly atSeq: number
  readonly shadowed: readonly number[]
  /** Tokens the shadowed entries cost, so the UI can price a shadow without re-deriving it. */
  readonly tokens: number
}

/** The whole tree plus the branch leaf. */
export interface TreeState {
  readonly nodes: readonly TreeNode[]
  readonly cursor: number | null
  readonly jumps: readonly TreeJump[]
  readonly shadows: readonly TreeShadow[]
  /** Seqs of cancelled shadow records; they no longer remove anything from the branch. */
  readonly unshadows: readonly number[]
}

/** Inclusive event-sequence span kept on the branch. */
export interface SeqRange {
  readonly start: number
  readonly end: number
}

export const EMPTY_TREE: TreeState = { nodes: [], cursor: null, jumps: [], shadows: [], unshadows: [] }

/** Open end for the live branch tail; consumers clamp it to their window. */
export const OPEN_END = Number.MAX_SAFE_INTEGER

const PREVIEW_LIMIT = 160

export interface EventFacts {
  readonly type: string
  readonly seq: number
  readonly data: unknown
  readonly surfaceOp?: unknown
}

/** Plugin records and compaction types merge in packages this bundle does not depend on. */
export function factsOf(event: SessionEvent): EventFacts {
  return event as unknown as EventFacts
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(textOf).join(' ')
  const record = asRecord(value)
  if (record === undefined) return ''
  if (record['type'] === 'reasoning' || record['type'] === 'thinking') return ''
  if (typeof record['text'] === 'string') return record['text']
  if (typeof record['name'] === 'string') return record['name']
  return 'content' in record ? textOf(record['content']) : ''
}

/** Collapse whitespace and cap the cell; the limit is a display budget, not storage. */
function snippet(text: string): string {
  return text.replace(/\s+/gu, ' ').trim().slice(0, PREVIEW_LIMIT)
}

/** The entry role one event contributes, or null when it is not an entry. */
export function kindOf(event: SessionEvent): TreeNodeKind | null {
  switch (factsOf(event).type) {
    case 'user/message': return 'user'
    case 'assistant/message': return 'assistant'
    case 'tool/result': return 'tool'
    case 'compaction/summary': return 'compaction'
    default: return null
  }
}

/** The one-line row text for an entry event. */
export function previewOf(event: SessionEvent): string {
  const facts = factsOf(event)
  if (facts.type === 'compaction/summary') {
    const record = asRecord(facts.data)
    return record === undefined || !('summary' in record) ? '' : snippet(textOf(record['summary']))
  }
  if (facts.type === 'user/message') {
    const text = snippet(textOf(asRecord(facts.data)?.['content']))
    return text === '' ? '(no content)' : text
  }
  if (facts.type !== 'assistant/message' && facts.type !== 'tool/result') return ''
  const message = asRecord(asRecord(facts.data)?.['message'])
  const text = snippet(textOf(message?.['content']))
  if (text !== '') return text
  if (facts.type === 'tool/result') return message?.['isError'] === true ? '(failed)' : '(tool result)'
  return '(no content)'
}

const REAL_SOURCES = new Set(['user', 'retry', 'command'])

/** The injection source of a context message (e.g. `time-context`); null for a real entry. */
export function sourceOf(event: SessionEvent): string | null {
  if (kindOf(event) !== 'user') return null
  const kind = asRecord(asRecord(factsOf(event).data)?.['source'])?.['kind']
  return typeof kind === 'string' && !REAL_SOURCES.has(kind) ? kind : null
}

/** Context injections share the user role but are not requests a branch may start from. */
export function injectedOf(event: SessionEvent): boolean {
  return sourceOf(event) !== null
}

function labelOf(event: SessionEvent): { node: number, label: string } | null {
  const facts = factsOf(event)
  if (facts.type !== 'plugin:omp-tree/label') return null
  const record = asRecord(facts.data)
  const node = record?.['node']
  const label = record?.['label']
  if (typeof node !== 'number' || typeof label !== 'string') return null
  return { node, label }
}

function jumpOf(event: SessionEvent): { target: number | null } | null {
  const facts = factsOf(event)
  if (facts.type !== 'plugin:omp-tree/jump') return null
  const node = asRecord(facts.data)?.['node']
  if (node === null) return { target: null }
  return typeof node === 'number' && Number.isSafeInteger(node) ? { target: node } : null
}

function replacedStartOf(event: SessionEvent): number | null {
  const op = asRecord(factsOf(event).surfaceOp)
  if (op?.['op'] !== 'replace') return null
  const start = op['startSeq']
  return typeof start === 'number' ? start : null
}

/** A replacement lands where the range it shadows began; an append hangs off the leaf. */
function parentOf(state: TreeState, event: SessionEvent): number | null {
  const start = replacedStartOf(event)
  if (start === null) return state.cursor
  return state.nodes.find(node => node.seq === start)?.parent ?? state.cursor
}

/** Entries append under the leaf; a jump record moves it. Other events keep the state reference. */
export function applyEvent(state: TreeState, event: SessionEvent): TreeState {
  const facts = factsOf(event)
  const jump = jumpOf(event)
  if (jump !== null) {
    const { target } = jump
    if (target === state.cursor) return state
    if (target !== null && !state.nodes.some(node => node.seq === target)) return state
    return { ...state, cursor: target, jumps: [...state.jumps, { seq: facts.seq, target }] }
  }
  const label = labelOf(event)
  if (label !== null) {
    if (!state.nodes.some(node => node.seq === label.node)) return state
    const value = label.label === '' ? null : label.label
    return { ...state, nodes: state.nodes.map(node => node.seq === label.node ? { ...node, label: value } : node) }
  }
  if (facts.type === 'plugin:omp-tree/shadow') {
    const data = asRecord(facts.data)
    const list = data?.['shadowed']
    const atSeq = data?.['atSeq']
    const tokens = data?.['tokens']
    if (!Array.isArray(list) || typeof atSeq !== 'number') return state
    const added = list.filter((seq): seq is number => typeof seq === 'number')
    return added.length === 0 ? state : {
      ...state,
      shadows: [...state.shadows, { seq: facts.seq, atSeq, shadowed: added, tokens: typeof tokens === 'number' ? tokens : 0 }],
    }
  }
  if (facts.type === 'plugin:omp-tree/unshadow') {
    const data = asRecord(facts.data)
    const shadow = data?.['shadow']
    const target = data?.['target']
    if (typeof shadow !== 'number' || state.unshadows.includes(shadow)) return state
    if (!state.shadows.some(record => record.seq === shadow)) return state
    if (target !== null && typeof target !== 'number') return state
    if (typeof target === 'number' && !state.nodes.some(node => node.seq === target)) return state
    return { ...state, unshadows: [...state.unshadows, shadow], cursor: target ?? state.cursor }
  }
  const kind = kindOf(event)
  if (kind === null) return state
  const source = sourceOf(event)
  return {
    nodes: [...state.nodes, { seq: facts.seq, parent: parentOf(state, event), kind, preview: previewOf(event), injected: source !== null, source, label: null }],
    cursor: facts.seq,
    jumps: state.jumps,
    shadows: state.shadows,
    unshadows: state.unshadows,
  }
}

/** The jump that opened the segment containing `node`, if any. */
function segmentOf(jumps: readonly TreeJump[], node: number): TreeJump | undefined {
  let opened: TreeJump | undefined
  for (const jump of jumps) if (jump.seq < node) opened = jump
  return opened
}

/** The leaf's segment, then each ancestor segment up to its fork point; everything else is abandoned. */
export function keepRanges(state: TreeState): readonly SeqRange[] {
  const last = state.jumps.at(-1)
  if (last === undefined) return [{ start: 0, end: OPEN_END }]
  const ranges: SeqRange[] = [{ start: last.seq + 1, end: OPEN_END }]
  const head = (state.nodes[0]?.seq ?? 0) - 1
  if (state.nodes.length > 0 && head >= 0) ranges.push({ start: 0, end: head })
  const seen = new Set<number>()
  let node: number | null = last.target
  while (node !== null && !seen.has(node)) {
    seen.add(node)
    const jump = segmentOf(state.jumps, node)
    ranges.push({ start: jump === undefined ? 0 : jump.seq + 1, end: node })
    node = jump?.target ?? null
  }
  return ranges.sort((left, right) => left.start - right.start)
}

/** Whether a sequence number falls on the branch. */
export function onBranch(ranges: readonly SeqRange[], seq: number): boolean {
  return ranges.some(range => seq >= range.start && seq <= range.end)
}

/** Only a human request prefix is a safe cut; ending elsewhere can leave an unanswered tool call. */
export function isBranchPoint(node: TreeNode): boolean {
  return (node.kind === 'user' && !node.injected) || node.kind === 'compaction'
}
