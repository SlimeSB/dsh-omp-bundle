import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { SessionProjectionSummaryExcluded } from '@deepseek-ai/dsh-session-projection/types'
import type { ElisionRegion, TreeElision, TreeElisionInput } from './elide.ts'

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Session tree folded from the surface log; excluded from Session summaries. */
    ompTree: SessionProjectionSummaryExcluded<TreeState>
  }
}

/** What one row of the tree was taken from. */
export type TreeNodeKind = 'user' | 'assistant' | 'tool' | 'compaction' | 'branch-summary' | 'developer' | 'system' | 'model'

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

/** One surface replacement and the log seq of the event that performed it. */
export interface TreeReplacement {
  readonly seq: number
  readonly start: number
  readonly end: number
}

/** The whole tree plus the branch leaf. */
export interface TreeState {
  readonly nodes: readonly TreeNode[]
  readonly cursor: number | null
  readonly jumps: readonly TreeJump[]
  readonly shadows: readonly TreeShadow[]
  /** Seqs of cancelled shadow records; they no longer remove anything from the branch. */
  readonly unshadows: readonly number[]
  /** Formatting labels of tool calls whose result has not landed yet, keyed by call id. */
  readonly calls: Readonly<Record<string, string>>
  /** Most recent `provider/model` seen in a request header; null before the first. */
  readonly model: string | null
  /** Every surface replacement with its event seq, so the live branch keeps only its own. */
  readonly replacements: readonly TreeReplacement[]
  /** Committed elision records; only those on the live branch reduce the model view. */
  readonly elisions: readonly TreeElision[]
}

/** Inclusive event-sequence span kept on the branch. */
export interface SeqRange {
  readonly start: number
  readonly end: number
}

export const EMPTY_TREE: TreeState = {
  nodes: [],
  cursor: null,
  jumps: [],
  shadows: [],
  unshadows: [],
  calls: {},
  model: null,
  replacements: [],
  elisions: [],
}

/** Open end for the live branch tail; consumers clamp it to their window. */
export const OPEN_END = Number.MAX_SAFE_INTEGER

const PREVIEW_LIMIT = 160
const CALL_PREVIEW_LIMIT = 40
const BASH_PREVIEW_LIMIT = 50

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

function collapsed(text: string, limit: number): string {
  return text.replace(/\s+/gu, ' ').trim().slice(0, limit)
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/** Host fs tools name the path `file_path`; OMP-style calls use `path`. */
function pathOfArgs(args: Record<string, unknown>): string | undefined {
  return stringOf(args['file_path']) ?? stringOf(args['path'])
}

/** One-line label for a tool call, from its raw argument JSON; malformed input never throws. */
export function formatToolCall(name: string, argsJson: string): string {
  const fallback = `[${name}: ${collapsed(argsJson, CALL_PREVIEW_LIMIT)}]`
  let parsed: unknown
  try {
    parsed = JSON.parse(argsJson)
  } catch {
    return fallback
  }
  const args = asRecord(parsed)
  if (args === undefined) return fallback
  switch (name) {
    case 'read': {
      const path = pathOfArgs(args)
      if (path === undefined) return fallback
      const offset = args['offset']
      const limit = args['limit']
      const start = typeof offset === 'number' ? offset : 1
      if (typeof limit !== 'number') return typeof offset === 'number' ? `[read: ${path}:${start}-]` : `[read: ${path}]`
      return `[read: ${path}:${start}-${start + limit - 1}]`
    }
    case 'write': {
      const path = pathOfArgs(args)
      return path === undefined ? fallback : `[write: ${path}]`
    }
    case 'edit': {
      const path = pathOfArgs(args)
      return path === undefined ? fallback : `[edit: ${path}]`
    }
    case 'bash': {
      const command = stringOf(args['command'])
      return command === undefined ? fallback : `[bash: ${collapsed(command, BASH_PREVIEW_LIMIT)}]`
    }
    case 'grep': {
      const pattern = stringOf(args['pattern'])
      return pattern === undefined ? fallback : `[grep: /${pattern}/ in ${pathOfArgs(args) ?? '.'}]`
    }
    case 'glob': {
      const pattern = stringOf(args['pattern'])
      return pattern === undefined ? fallback : `[glob: ${pattern}]`
    }
    case 'ls': return `[ls: ${pathOfArgs(args) ?? '.'}]`
    default: return fallback
  }
}

function stripBranchSummary(text: string): string {
  return text.replace(/^\s*<branch-summary>\s*/u, '').replace(/\s*<\/branch-summary>\s*$/u, '')
}

/** The entry role one event contributes, or null when it is not an entry. */
export function kindOf(event: SessionEvent): TreeNodeKind | null {
  switch (factsOf(event).type) {
    case 'user/message': return sourceOf(event) === 'omp-tree/branch-summary' ? 'branch-summary' : 'user'
    case 'developer/message': return 'developer'
    case 'system/message': return 'system'
    case 'assistant/message': return 'assistant'
    case 'tool/result': return 'tool'
    case 'compaction/summary': return 'compaction'
    default: return null
  }
}

/** The one-line row text for an entry event; `calls` labels a tool result from its pending call. */
export function previewOf(event: SessionEvent, calls: Readonly<Record<string, string>> = {}): string {
  const facts = factsOf(event)
  if (facts.type === 'compaction/summary') {
    const record = asRecord(facts.data)
    return record === undefined || !('summary' in record) ? '' : snippet(textOf(record['summary']))
  }
  if (facts.type === 'user/message') {
    const raw = textOf(asRecord(facts.data)?.['content'])
    const text = snippet(sourceOf(event) === 'omp-tree/branch-summary' ? stripBranchSummary(raw) : raw)
    return text === '' ? '(no content)' : text
  }
  if (facts.type === 'developer/message' || facts.type === 'system/message') {
    const message = asRecord(asRecord(facts.data)?.['message'])
    const text = snippet(textOf(message?.['content']))
    return text === '' ? '(no content)' : text
  }
  if (facts.type === 'tool/result') {
    const message = asRecord(asRecord(facts.data)?.['message'])
    const callId = message?.['toolCallId']
    if (typeof callId === 'string') {
      const label = calls[callId]
      if (label !== undefined) return label
    }
    const text = snippet(textOf(message?.['content']))
    if (text !== '') return text
    return message?.['isError'] === true ? '(failed)' : '(tool result)'
  }
  if (facts.type === 'assistant/message') {
    const message = asRecord(asRecord(facts.data)?.['message'])
    const text = snippet(textOf(message?.['content']))
    return text === '' ? '(no content)' : text
  }
  return ''
}

const REAL_SOURCES = new Set(['user', 'retry', 'command'])

/** The injection source of a context message (e.g. `time-context`); null for a real entry. */
export function sourceOf(event: SessionEvent): string | null {
  const facts = factsOf(event)
  if (facts.type !== 'user/message') return null
  const kind = asRecord(asRecord(facts.data)?.['source'])?.['kind']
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

/** One validated elision record; malformed plugin data never changes the tree. */
function elisionOf(event: SessionEvent): TreeElisionInput | null {
  const facts = factsOf(event)
  if (facts.type !== 'plugin:omp-tree/elide') return null
  const data = asRecord(facts.data)
  const node = data?.['node']
  const tokens = data?.['tokens']
  const preview = data?.['preview']
  if (typeof node !== 'number' || typeof tokens !== 'number' || typeof preview !== 'string') return null
  if (data?.['kind'] === 'tool-result') {
    const replacement = data['replacement']
    if (typeof replacement !== 'string') return null
    return { node, kind: 'tool-result', replacement, tokens, preview }
  }
  if (data?.['kind'] !== 'text') return null
  const raw = data['regions']
  if (!Array.isArray(raw) || raw.length === 0) return null
  const regions: ElisionRegion[] = []
  for (const item of raw) {
    const region = asRecord(item)
    const block = region?.['block']
    const start = region?.['start']
    const end = region?.['end']
    const replacement = region?.['replacement']
    if (typeof block !== 'number' || typeof start !== 'number' || typeof end !== 'number' || typeof replacement !== 'string') return null
    if (start > end) return null
    regions.push({ block, start, end, replacement })
  }
  return { node, kind: 'text', regions, tokens, preview }
}

function jumpOf(event: SessionEvent): { target: number | null } | null {
  const facts = factsOf(event)
  if (facts.type !== 'plugin:omp-tree/jump') return null
  const node = asRecord(facts.data)?.['node']
  if (node === null) return { target: null }
  return typeof node === 'number' && Number.isSafeInteger(node) ? { target: node } : null
}

function replacedRangeOf(event: SessionEvent): { start: number, end: number } | null {
  const op = asRecord(factsOf(event).surfaceOp)
  if (op?.['op'] !== 'replace') return null
  const start = op['startSeq']
  const end = op['endSeq']
  if (typeof start !== 'number' || typeof end !== 'number' || end < start) return null
  return { start, end }
}

/** A replacement lands where the range it shadows began; an append hangs off the leaf. */
function parentOf(state: TreeState, event: SessionEvent): number | null {
  const range = replacedRangeOf(event)
  if (range === null) return state.cursor
  return state.nodes.find(node => node.seq === range.start)?.parent ?? state.cursor
}

function withoutCall(calls: Readonly<Record<string, string>>, callId: unknown): Readonly<Record<string, string>> {
  if (typeof callId !== 'string' || !Object.hasOwn(calls, callId)) return calls
  const next: Record<string, string> = {}
  for (const [id, label] of Object.entries(calls)) if (id !== callId) next[id] = label
  return next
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
    const target = state.nodes.find(node => node.seq === label.node)
    if (target === undefined) return state
    const value = label.label === '' ? null : label.label
    if (target.label === value) return state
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
  const elision = elisionOf(event)
  if (elision !== null) {
    if (!state.nodes.some(node => node.seq === elision.node)) return state
    return {
      ...state,
      nodes: state.nodes.map(node => node.seq === elision.node ? { ...node, preview: elision.preview } : node),
      elisions: [...state.elisions, { seq: facts.seq, ...elision }],
    }
  }
  if (facts.type === 'plugin:omp-tree/short-summary') {
    const data = asRecord(facts.data)
    const summary = data?.['summary']
    const text = data?.['text']
    if (typeof summary !== 'number' || typeof text !== 'string') return state
    if (!state.nodes.some(node => node.seq === summary && node.kind === 'compaction')) return state
    return { ...state, nodes: state.nodes.map(node => node.seq === summary ? { ...node, preview: snippet(text) } : node) }
  }
  if (facts.type === 'request/header') {
    const header = asRecord(asRecord(facts.data)?.['header'])
    const config = asRecord(header?.['config'])
    const provider = config?.['provider']
    const model = config?.['model']
    if (typeof provider !== 'string' || typeof model !== 'string') return state
    const key = `${provider}/${model}`
    if (key === state.model) return state
    return {
      ...state,
      nodes: [...state.nodes, { seq: facts.seq, parent: state.cursor, kind: 'model', preview: `[model: ${key}]`, injected: false, source: null, label: null }],
      cursor: facts.seq,
      model: key,
    }
  }
  if (facts.type === 'tool/call') {
    const data = asRecord(facts.data)
    const callId = data?.['callId']
    const name = data?.['name']
    const args = data?.['arguments']
    if (typeof callId !== 'string' || typeof name !== 'string' || typeof args !== 'string') return state
    return { ...state, calls: { ...state.calls, [callId]: formatToolCall(name, args) } }
  }
  const range = replacedRangeOf(event)
  const replacements = range === null ? state.replacements : [...state.replacements, { seq: facts.seq, ...range }]
  const kind = kindOf(event)
  if (kind === null) {
    return replacements === state.replacements ? state : { ...state, replacements }
  }
  const source = sourceOf(event)
  const preview = previewOf(event, state.calls)
  const calls = kind === 'tool'
    ? withoutCall(state.calls, asRecord(asRecord(facts.data)?.['message'])?.['toolCallId'])
    : state.calls
  // A replacement inserted before existing nodes is not the surface leaf; keep the live cursor so later appends follow it.
  const replacedBeforeLeaf = range !== null
    && state.nodes.some(node => node.parent !== null && node.parent >= range.start && node.parent <= range.end)
  return {
    ...state,
    nodes: [...state.nodes, { seq: facts.seq, parent: parentOf(state, event), kind, preview, injected: source !== null, source, label: null }],
    cursor: replacedBeforeLeaf ? state.cursor : facts.seq,
    calls,
    replacements,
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

/** One branch's ranges, replacements, hidden entries, and the shadow records that apply. */
export interface BranchVisibility {
  readonly ranges: readonly SeqRange[]
  readonly cancelled: ReadonlySet<number>
  readonly replaced: ReadonlySet<number>
  readonly hidden: ReadonlySet<number>
  readonly shadows: readonly TreeShadow[]
}

/** The single source of truth for what a branch hides; the model view and the UI filter both read it. */
export function branchVisibility(state: TreeState): BranchVisibility {
  const ranges = keepRanges(state)
  const cancelled = new Set(state.unshadows)
  const shadows = state.shadows.filter(shadow => !cancelled.has(shadow.seq) && onBranch(ranges, shadow.atSeq))
  const hidden = new Set<number>()
  for (const shadow of shadows) for (const seq of shadow.shadowed) hidden.add(seq)
  return { ranges, cancelled, replaced: replacedSetOf(state, ranges), hidden, shadows }
}

function replacedSetOf(state: TreeState, ranges: readonly SeqRange[]): ReadonlySet<number> {
  const hidden = new Set<number>()
  for (const replacement of state.replacements) {
    if (!onBranch(ranges, replacement.seq)) continue
    for (let seq = replacement.start; seq <= replacement.end; seq += 1) hidden.add(seq)
  }
  return hidden
}

/** Elisions committed on the live branch, oldest first; applying them in order lets later ones win. */
export function elisionsOf(state: TreeState): readonly TreeElision[] {
  const ranges = keepRanges(state)
  return state.elisions.filter(elision => onBranch(ranges, elision.seq))
}

/** Seqs hidden by replacements whose event is still on the live branch. */
export function replacedOf(state: TreeState): readonly number[] {
  return [...replacedSetOf(state, keepRanges(state))].sort((left, right) => left - right)
}

/** Branch-aware parents: a hidden node's children continue from the replacement that hid it. */
export function parentsOf(state: TreeState): ReadonlyMap<number, number | null> {
  const ranges = keepRanges(state)
  const hidden = replacedSetOf(state, ranges)
  const replacements = state.replacements.filter(replacement => onBranch(ranges, replacement.seq))
  const rawParent = new Map(state.nodes.map(node => [node.seq, node.parent]))
  const replacementOf = (seq: number): number | undefined => {
    for (let at = replacements.length - 1; at >= 0; at -= 1) {
      const replacement = replacements[at]
      if (replacement !== undefined && seq >= replacement.start && seq <= replacement.end) return replacement.seq
    }
    return undefined
  }
  const descendsFrom = (start: number, target: number): boolean => {
    let current: number | null = start
    const seen = new Set<number>()
    while (current !== null && !seen.has(current)) {
      if (current === target) return true
      seen.add(current)
      current = rawParent.get(current) ?? null
    }
    return false
  }
  const resolve = (parent: number | null, child: number): number | null => {
    let current = parent
    const seen = new Set<number>()
    while (current !== null) {
      const replacement = replacementOf(current)
      if (replacement === undefined || seen.has(current)) return current
      // A replacement appended below this child cannot take the child's place without a cycle.
      if (descendsFrom(replacement, child)) return rawParent.get(current) ?? null
      seen.add(current)
      current = replacement
    }
    return null
  }
  const parents = new Map<number, number | null>()
  for (const node of state.nodes) {
    if (hidden.has(node.seq)) continue
    parents.set(node.seq, resolve(node.parent, node.seq))
  }
  return parents
}
