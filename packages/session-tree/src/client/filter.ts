import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { branchVisibility, onBranch } from '@dsh-omp/tree-core'
import type { TreeState } from '@dsh-omp/tree-core'

/** The window and delta shapes this filter forwards; structural so no client internals leak in. */
interface WindowEntry {
  readonly type: 'event' | 'transient'
  readonly event: {
    readonly seq: number
    readonly type?: string
    readonly surfaceOp?: unknown
    readonly sourceEventSeqs?: readonly number[]
  }
}

/** Events that close a turn but carry no surface entry; a branch ending on a message still needs them. */
const CLOSERS = new Set(['step/end', 'turn/end', 'compaction/end'])

interface WindowChange {
  readonly kind: string
  readonly entries?: readonly WindowEntry[]
  readonly attemptId?: string
  readonly entry?: WindowEntry
}

interface EventWindow {
  readonly entries: readonly WindowEntry[]
  readonly hasMore: boolean
  readonly revision: number
  readonly change: WindowChange
}

interface Face {
  getSnapshot(): unknown
  subscribe(listener: () => void): () => void
}

interface EventSource {
  getSnapshot(): EventWindow
  subscribe(listener: () => void): () => void
}

interface Binding {
  eventSource: EventSource
  readonly session: { readonly projections: { faceOf(key: string): Face } }
}

/** Wrap the Session's event window so every conversation view folds the branch, not the log. */
function filterSource(base: EventSource, face: Face): EventSource {
  const listeners = new Set<() => void>()
  let stopBase: (() => void) | undefined
  let stopFace: (() => void) | undefined
  let out: EventWindow | undefined
  let lastKey = ''
  let baseRevision = -1
  let rangeKey = ''
  let shadowKey = ''
  let replacedKey = ''
  const notify = (): void => { for (const listener of [...listeners]) listener() }
  const getSnapshot = (): EventWindow => {
    const window = base.getSnapshot()
    const state = face.getSnapshot() as TreeState | undefined
    const visibility = state === undefined ? undefined : branchVisibility(state)
    const replaced = visibility?.replaced ?? new Set<number>()
    const ranges = visibility?.ranges
    const shadows = visibility?.shadows
    const hidden = visibility?.hidden
    const nextRangeKey = ranges === undefined ? '*' : ranges.map(range => `${range.start}:${range.end}`).join(',')
    const nextShadowKey = shadows === undefined ? '*' : shadows.map(shadow => `${shadow.atSeq}:${shadow.shadowed.length}`).join(',')
    const nextReplacedKey = [...replaced].sort((left, right) => left - right).join(',')
    const key = `${window.revision}|${nextRangeKey}|${nextShadowKey}|${nextReplacedKey}`
    if (out !== undefined && key === lastKey) return out
    const tails: { start: number, end: number }[] = []
    for (let index = 0; index < (ranges?.length ?? 0) - 1; index += 1) {
      const range = ranges?.[index]
      const next = ranges?.[index + 1]
      if (range === undefined || next === undefined || range.end === Number.POSITIVE_INFINITY) continue
      if (next.start > range.end + 1) tails.push({ start: range.end + 1, end: next.start - 1 })
    }
    const closes = (seq: number): boolean => tails.some(tail => seq >= tail.start && seq <= tail.end)
    const keep = (entry: WindowEntry): boolean =>
      entry.type === 'transient'
        || (!replaced.has(entry.event.seq)
          && ranges !== undefined && hidden?.has(entry.event.seq) !== true
          && (onBranch(ranges, entry.event.seq)
            || (entry.event.type !== undefined && CLOSERS.has(entry.event.type) && closes(entry.event.seq))))
    const entries = window.entries.filter(keep)
    let change: WindowChange = { kind: 'replace', entries }
    const incremental = out !== undefined
      && window.revision === baseRevision + 1
      && nextRangeKey === rangeKey
      && nextShadowKey === shadowKey
      && nextReplacedKey === replacedKey
      && (window.change.kind === 'append' || window.change.kind === 'prepend' || window.change.kind === 'settle-assistant')
    if (incremental) {
      if (window.change.kind === 'settle-assistant') {
        const { attemptId, entry } = window.change
        const settle = { kind: window.change.kind, ...(attemptId === undefined ? {} : { attemptId }) }
        if (entry === undefined) change = settle
        else if (keep(entry)) change = { ...settle, entry }
      } else {
        const delta = (window.change.entries ?? []).filter(keep)
        if (delta.length > 0) change = { kind: window.change.kind, entries: delta }
      }
    }
    out = { entries, hasMore: window.hasMore, revision: (out?.revision ?? 0) + 1, change }
    lastKey = key
    baseRevision = window.revision
    rangeKey = nextRangeKey
    shadowKey = nextShadowKey
    replacedKey = nextReplacedKey
    return out
  }
  return {
    getSnapshot,
    subscribe(listener) {
      listeners.add(listener)
      stopBase ??= base.subscribe(notify)
      stopFace ??= face.subscribe(notify)
      return () => {
        listeners.delete(listener)
        if (listeners.size > 0) return
        stopBase?.()
        stopFace?.()
        stopBase = undefined
        stopFace = undefined
      }
    },
  }
}

/**
 * Patch `sessions.binding` once so each Session binding exposes a branch-filtered
 * event window. Conversation views build from that window, never from the raw log.
 */
export function installWindowFilter(sessions: { binding(id: SessionId): unknown }): () => void {
  const hadOwnBinding = Object.hasOwn(sessions, 'binding')
  const original = sessions.binding
  const patched = new Map<object, { readonly original: EventSource, readonly wrapped: EventSource }>()
  let live = true
  const wrapper = ((id: SessionId) => {
    const binding = original.call(sessions, id)
    if (!live || binding === null || typeof binding !== 'object' || patched.has(binding)) return binding
    const record = binding as Binding
    const before = record.eventSource
    const wrapped = filterSource(before, record.session.projections.faceOf('ompTree'))
    record.eventSource = wrapped
    patched.set(record, { original: before, wrapped })
    return binding
  }) as typeof original
  sessions.binding = wrapper
  return () => {
    live = false
    if (sessions.binding === wrapper) {
      if (hadOwnBinding) sessions.binding = original
      else Reflect.deleteProperty(sessions, 'binding')
    }
    for (const [binding, record] of patched) {
      const target = binding as Binding
      if (target.eventSource === record.wrapped) target.eventSource = record.original
    }
    patched.clear()
  }
}
