import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ColumnBranch, ColumnsPlan, TreeFilter, TreeLayout, TreeRow } from './model.ts'
import { branchNavOf, columnsOf, droppedTurnsOf, filterRows, nearestVisible, nodeMatches, rewindTargetsOf, ROW_HEIGHT, treeOf, windowOf } from './model.ts'
import type { TreeNode, TreeNodeKind } from '@dsh-omp/tree-core'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { jumpTo, labelNode } from './action.ts'
import css from './panel.module.css'

export interface Messages {
  readonly view: string
  readonly viewTree: string
  readonly viewColumns: string
  readonly title: string
  readonly search: string
  readonly empty: string
  readonly emptyFilter: string
  readonly emptySearch: string
  readonly hint: string
  readonly filterDefault: string
  readonly filterAll: string
  readonly filterUser: string
  readonly filterNoTools: string
  readonly filterOnPath: string
  readonly filterLabeled: string
  readonly kindUser: string
  readonly kindAssistant: string
  readonly kindTool: string
  readonly kindCompaction: string
  readonly kindBranchSummary: string
  readonly kindDeveloper: string
  readonly kindSystem: string
  readonly kindModel: string
  readonly kindLabel: string
  readonly labelPlaceholder: string
  readonly contextSeen: string
  readonly leaf: string
  readonly currentBranch: string
  readonly jumpTitle: string
  readonly jumpNote: string
  readonly jumpNotePlain: string
  readonly jumpCancel: string
  readonly jumpCancelCompaction: string
  readonly jumpDirect: string
  readonly jumpSummarize: string
  readonly jumpFork: string
  readonly cancelMove: string
  readonly customInstructions: string
  readonly preview: string
  readonly previewLoading: string
  readonly guide: string
  readonly hintColumns: string
  readonly rewound: string
  readonly rewoundTurn: string
  readonly rewoundTurns: string
  readonly undo: string
  readonly rewindHere: string
  readonly continueHere: string
  readonly drops: string
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    ompTree: keyof Messages
  }
}

/** One fork point: where the child branches and what the editor gets back. */
export interface ForkTarget {
  readonly seq: number
  readonly atSeq: number
  readonly isUser: boolean
  readonly dropped: number
}

/** Client-side actions the panel calls without importing the sidebar workspace or question plugins. */
export interface TreeInjected {
  actions: {
    fork: (sessionId: SessionId, target: ForkTarget) => Promise<void>
    cancelCompaction: (sessionId: SessionId, node: number) => Promise<void>
    restoreImages: (sessionId: SessionId, images: readonly unknown[]) => void
    preview: (sessionId: SessionId, seq: number) => Promise<{ text: string, kind: string }>
    features: (sessionId: SessionId) => Promise<{ branchSummary: boolean }>
    cancelMove: (sessionId: SessionId) => Promise<void>
  }
}

export type TreeViewProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<'ompTree'> & InjectFace<TreeInjected>

/** Shared body props: the sidebar pane and the full-page Conversation view differ only in runtime extras. */
export interface TreePanelProps {
  readonly sessionId: SessionId
  readonly useProjection: TreeViewProps['useProjection']
  readonly inputActions?: TreeViewProps['inputActions']
  readonly actions: TreeInjected['actions']
  readonly t: TreeViewProps['t']
}

const FILTERS: readonly TreeFilter[] = ['default', 'all', 'user', 'no-tools', 'on-path', 'labeled']
const FILTER_LABEL: Readonly<Record<TreeFilter, keyof Messages>> = {
  default: 'filterDefault',
  all: 'filterAll',
  user: 'filterUser',
  'no-tools': 'filterNoTools',
  'on-path': 'filterOnPath',
  labeled: 'filterLabeled',
}
const filterStore = createSnapshotStore<{ mode: TreeFilter }>({ mode: 'default' }, { persist: { name: 'omp-tree:filter' } })

function isTreeFilter(value: unknown): value is TreeFilter {
  return FILTERS.some(filter => filter === value)
}

function filterMode(): TreeFilter {
  const state: unknown = filterStore.getSnapshot()
  const mode = typeof state === 'object' && state !== null && 'mode' in state ? state.mode : undefined
  return isTreeFilter(mode) ? mode : 'default'
}

function setFilter(next: TreeFilter): void {
  filterStore.set({ mode: isTreeFilter(next) ? next : 'default' })
}

const GUIDE_PITCH = 14

function kindLabel(kind: TreeNodeKind, t: (key: keyof Messages) => string): string {
  switch (kind) {
    case 'user': return t('kindUser')
    case 'assistant': return t('kindAssistant')
    case 'tool': return t('kindTool')
    case 'compaction': return t('kindCompaction')
    case 'branch-summary': return t('kindBranchSummary')
    case 'developer': return t('kindDeveloper')
    case 'system': return t('kindSystem')
    case 'model': return t('kindModel')
    case 'label': return t('kindLabel')
  }
}

/** An injected context names its source, never the user colour; a branch summary is the jump's own content. */
function displayKindOf(node: TreeNode, t: (key: keyof Messages) => string): { readonly label: string, readonly kind: string } {
  if (node.kind === 'branch-summary') return { label: t('kindBranchSummary'), kind: 'branch-summary' }
  return node.source === null
    ? { label: kindLabel(node.kind, t), kind: node.kind }
    : { label: `[${node.source}]`, kind: 'injected' }
}

function highlight(text: string, query: string): ReactNode {
  const needle = query.trim()
  if (needle === '') return text
  const haystack = text.toLowerCase()
  const target = needle.toLowerCase()
  const parts: ReactNode[] = []
  let at = 0
  for (let found = haystack.indexOf(target); found >= 0; found = haystack.indexOf(target, at)) {
    if (found > at) parts.push(text.slice(at, found))
    parts.push(<mark key={`${found}`} className={css.hit}>{text.slice(found, found + needle.length)}</mark>)
    at = found + needle.length
  }
  if (at < text.length) parts.push(text.slice(at))
  return parts
}

/** Guides: inherited columns continue as verticals; only a fork sibling carries the elbow. */
function Guides({ row, layout }: { row: TreeRow, layout: TreeLayout }): ReactElement | null {
  const depth = layout.multiRoot ? Math.max(0, row.indent - 1) : row.indent
  if (depth === 0) return null
  const width = depth * GUIDE_PITCH
  const mid = ROW_HEIGHT / 2
  const connector = row.showConnector && !row.virtual ? (row.isLast ? 'elbow' : 'tee') : null
  const paths: ReactElement[] = []
  for (let level = 0; level < depth; level += 1) {
    const x = level * GUIDE_PITCH + 7
    if (connector !== null && level === depth - 1) {
      const live = layout.hot.get(row.node.seq) === true
      const d = row.isLast
        ? `M${x} 0 V${mid - 5} Q${x} ${mid} ${x + 5} ${mid} H${width}`
        : `M${x} 0 V${ROW_HEIGHT} M${x} ${mid} H${width}`
      paths.push(<path key={`c${level}`} d={d} data-live={live ? 'true' : 'false'} />)
      continue
    }
    const gutter = row.gutters.find(item => item.position === level && item.show)
    if (gutter === undefined) continue
    paths.push(<path key={`g${level}`} d={`M${x} 0 V${ROW_HEIGHT}`} data-live={gutter.live ? 'true' : 'false'} />)
  }
  return <svg className={css.guides} width={width} height={ROW_HEIGHT} aria-hidden="true">{paths}</svg>
}

/** A branch point a click can rewind from: a real user request, not an injected reminder. */
function rewindable(node: TreeNode): boolean {
  return node.kind === 'user' && !node.injected
}

function ColumnBox({ node, selected, off, onPick, t }: { node: TreeNode, selected: boolean, off: boolean, onPick: (node: TreeNode) => void, t: (key: keyof Messages) => string }): ReactElement {
  const kind = displayKindOf(node, t)
  return (
    <button
      type="button"
      className={css.turnBox}
      data-selected={selected ? 'true' : 'false'}
      data-off={off ? 'true' : 'false'}
      onClick={() => onPick(node)}
    >
      <span className={css.turnKind} data-kind={kind.kind}>{kind.label}</span>
      <span className={css.turnText}>{node.preview}</span>
    </button>
  )
}

/** Prefix lane, the current column, then one column per sibling branch. */
function Columns({ plan, mainSeq, matches, onPick, t }: {
  plan: ColumnsPlan
  mainSeq: number | null
  matches: readonly TreeNode[] | null
  onPick: (node: TreeNode) => void
  t: (key: keyof Messages) => string
}): ReactElement {
  const mainBox = (node: TreeNode): ReactElement => (
    <ColumnBox key={node.seq} node={node} selected={node.seq === mainSeq} off={false} onPick={onPick} t={t} />
  )
  if (matches !== null) {
    return (
      <div className={css.columns}>
        <div className={css.lane}>{matches.map(mainBox)}</div>
      </div>
    )
  }
  const currentIndex = plan.branches.findIndex(branch => branch.chain.some(node => node.seq === mainSeq))
  if (plan.branches.length <= 1 || currentIndex < 0) {
    const chain = plan.branches[Math.max(currentIndex, 0)]?.chain ?? []
    return (
      <div className={css.columns}>
        <div className={css.lane}>{plan.prefix.map(mainBox)}{chain.map(mainBox)}</div>
      </div>
    )
  }
  const labelOf = (branch: ColumnBranch): string => {
    const user = branch.chain.find(node => node.kind === 'user' && !node.injected) ?? branch.chain[0]
    return user === undefined ? '' : `${displayKindOf(user, t).label}: ${user.preview.slice(0, 20)}`
  }
  const total = plan.branches.length
  return (
    <div className={css.columns}>
      <div className={css.lane}>{plan.prefix.map(mainBox)}</div>
      <div className={css.columnRow}>
        {plan.branches.map((branch, index) => {
          const onBranch = index === currentIndex
          return (
            <div className={css.column} key={branch.head.seq}>
              <div className={css.columnHead} data-active={onBranch ? 'true' : 'false'}>
                {`⑂ ${index + 1}/${total} · ${onBranch ? t('currentBranch') : labelOf(branch)}`}
              </div>
              <div className={css.lane}>
                {branch.chain.map(node => (
                  <ColumnBox key={node.seq} node={node} selected={node.seq === mainSeq} off={!onBranch} onPick={onPick} t={t} />
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Session header button that opens the tree tab in the right sidebar. */
export function OpenTreeButton(props: PropsRuntime<'conversation.session.header.actions'> & PropsLocale<'ompTree'> & InjectFace<{ open: () => void }>): ReactElement {
  return (
    <button type="button" className={css.headerButton} title={props.t('title')} onClick={props.open}>
      {props.t('view')}
    </button>
  )
}

/** The Session tree: rows, a columns view, a preview of the selection, and a jump dialog. */
export function TreePanel(props: TreePanelProps): ReactElement {
  const tree = props.useProjection('ompTree')
  const filter = useSyncExternalStore(filterStore.subscribe, filterMode)
  const [query, setQuery] = useState('')
  const [view, setView] = useState<'tree' | 'columns'>('tree')
  const [branchSummaryEnabled, setBranchSummaryEnabled] = useState(false)
  const [selected, setSelected] = useState<number | null>(null)
  const [pending, setPending] = useState<TreeNode | null>(null)
  const [busy, setBusy] = useState(false)
  const [forkBusy, setForkBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewport, setViewport] = useState(0)
  const [labelFor, setLabelFor] = useState<number | null>(null)
  const [labelText, setLabelText] = useState('')
  const [instructions, setInstructions] = useState('')
  const [previewBody, setPreviewBody] = useState<{ seq: number, text: string } | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const columnsList = useRef<HTMLDivElement>(null)
  const labelInput = useRef<HTMLInputElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const keys = useRef<((event: globalThis.KeyboardEvent) => void) | null>(null)
  const jumpRequest = useRef(0)
  const labelRequest = useRef(0)
  const previewRequest = useRef(0)
  const lastCursor = useRef<number | null>(null)
  const layout = useMemo(() => (tree === undefined ? null : treeOf(tree)), [tree])
  const visible = useMemo(() => (layout === null ? [] : filterRows(layout, filter, query)), [layout, filter, query])
  const current = selected ?? tree?.cursor ?? null

  useEffect(() => {
    const request = ++previewRequest.current
    const seq = current
    if (seq === null) {
      setPreviewLoading(false)
      return
    }
    setPreviewLoading(true)
    void props.actions.preview(props.sessionId, seq).then((result) => {
      if (previewRequest.current !== request) return
      setPreviewBody({ seq, text: result.text })
      setPreviewLoading(false)
    }).catch(() => {
      if (previewRequest.current === request) setPreviewLoading(false)
    })
  }, [current, props.sessionId])

  useEffect(() => {
    let live = true
    setBranchSummaryEnabled(false)
    void props.actions.features(props.sessionId).then((features) => {
      if (live) setBranchSummaryEnabled(features.branchSummary)
    }).catch(() => {})
    return () => { live = false }
  }, [props.sessionId])

  const nodeMap = useMemo(() => new Map((tree?.nodes ?? []).map(node => [node.seq, node])), [tree])
  const mainSeq = useMemo(() => {
    let node = current === null ? undefined : nodeMap.get(current)
    for (let guard = 0; node !== undefined && guard < 100000; guard += 1) {
      if (node.kind === 'assistant' || (node.kind === 'user' && !node.injected)) return node.seq
      const parent = layout?.parents.get(node.seq) ?? node.parent
      node = parent === null ? undefined : nodeMap.get(parent)
    }
    return current
  }, [nodeMap, current, layout])
  const plan = useMemo(() => (tree === undefined ? null : columnsOf(tree, mainSeq)), [tree, mainSeq])
  const cursor = tree?.cursor ?? null
  const index = visible.findIndex(row => row.node.seq === current)
  const nav = useMemo(() => (layout === null ? null : branchNavOf(layout, visible)), [layout, visible])
  const seen = layout?.active.size ?? 0
  const matches = useMemo(() => {
    if (tree === undefined || layout === null || query.trim() === '') return null
    return layout.rows.map(row => row.node).filter(node => nodeMatches(node, query))
  }, [tree, layout, query])

  useEffect(() => {
    const next = tree?.cursor ?? null
    const previous = lastCursor.current
    lastCursor.current = next
    setSelected(current => (current === null || current === previous ? next : current))
  }, [tree?.cursor])

  useEffect(() => {
    if (view !== 'tree') return
    setScrollTop(0)
    if (list.current !== null) list.current.scrollTop = 0
  }, [view])

  useEffect(() => {
    if (view !== 'tree' || visible.length === 0 || layout === null) return
    if (!visible.some(row => row.node.seq === current)) setSelected(nearestVisible(layout, visible, current))
  }, [view, visible, current, layout])

  useEffect(() => {
    const element = list.current
    if (element === null) return
    const resize = new ResizeObserver(() => setViewport(element.clientHeight))
    resize.observe(element)
    setViewport(element.clientHeight)
    return () => resize.disconnect()
  }, [view, layout])

  useEffect(() => {
    const element = list.current
    if (element === null || index < 0) return
    const top = index * ROW_HEIGHT
    if (top < element.scrollTop) element.scrollTop = top
    else if (top + ROW_HEIGHT > element.scrollTop + element.clientHeight) element.scrollTop = top + ROW_HEIGHT - element.clientHeight
  }, [index])

  useEffect(() => { if (labelFor !== null) labelInput.current?.focus() }, [labelFor])

  useEffect(() => { if (pending !== null) dialog.current?.querySelector('textarea')?.focus() }, [pending])

  useEffect(() => {
    if (view !== 'columns') return
    columnsList.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'center' })
  }, [view, current, mainSeq])

  const moveTo = (at: number, wrap = false): void => {
    if (visible.length === 0) return
    const next = wrap ? (at + visible.length) % visible.length : Math.min(Math.max(at, 0), visible.length - 1)
    const row = visible[next]
    if (row !== undefined) setSelected(row.node.seq)
  }

  const moveTurn = (step: number): void => {
    for (let at = index + step; at >= 0 && at < visible.length; at += step) {
      const row = visible[at]
      if (row !== undefined && (row.node.kind === 'user' || row.node.kind === 'assistant')) {
        setSelected(row.node.seq)
        return
      }
    }
  }

  const requestJump = (node: TreeNode): void => {
    setSelected(node.seq)
    jumpRequest.current += 1
    setError(null)
    setInstructions('')
    setPending(node)
  }

  const cancelJump = (): void => {
    jumpRequest.current += 1
    setPending(null)
  }

  const confirmJump = async (summarize: boolean): Promise<void> => {
    if (pending === null || busy) return
    const request = ++jumpRequest.current
    const node = pending
    setBusy(true)
    setError(null)
    try {
      const result = await jumpTo(props.sessionId, node.seq, summarize, summarize ? instructions.trim() || undefined : undefined)
      if (jumpRequest.current !== request) return
      if (result.draft !== null) props.inputActions?.setDraft(result.draft)
      if (result.images.length > 0) props.actions.restoreImages(props.sessionId, result.images)
      setPending(null)
    } catch (cause: unknown) {
      if (jumpRequest.current === request) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const cancelCompaction = async (): Promise<void> => {
    if (pending === null || busy) return
    const request = ++jumpRequest.current
    setBusy(true)
    setError(null)
    try {
      await props.actions.cancelCompaction(props.sessionId, pending.seq)
      if (jumpRequest.current === request) setPending(null)
    } catch (cause: unknown) {
      if (jumpRequest.current === request) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const cancelMove = (): void => {
    if (!busy) return
    jumpRequest.current += 1
    setBusy(false)
    void props.actions.cancelMove(props.sessionId).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : String(cause))
    })
  }

  const onDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      cancelJump()
      return
    }
    if (event.key !== 'Tab') return
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    if (buttons.length === 0) return
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const step = event.shiftKey ? -1 : 1
    const next = at < 0 ? buttons[step > 0 ? 0 : buttons.length - 1] : buttons[(at + step + buttons.length) % buttons.length]
    event.preventDefault()
    next?.focus()
  }

  const rowOf = (seq: number | null): TreeRow | null => visible.find(candidate => candidate.node.seq === seq) ?? layout?.rows.find(candidate => candidate.node.seq === seq) ?? null

  const focusSeq = view === 'columns' ? mainSeq : current
  const activeNode: TreeNode | null = rowOf(focusSeq)?.node ?? null
  const activeKind = activeNode === null ? null : displayKindOf(activeNode, props.t)
  const pendingKind = pending === null ? null : displayKindOf(pending, props.t)
  const activeChain: readonly TreeNode[] = plan === null
    ? []
    : plan.branches.length <= 1
      ? [...plan.prefix, ...(plan.branches[0]?.chain ?? [])]
      : plan.branches.find(branch => branch.chain.some(node => node.seq === mainSeq))?.chain ?? []
  const activeAt = activeChain.findIndex(node => node.seq === mainSeq)
  const drops = Math.max(activeChain.length - activeAt - 1, 0)
  const mainBranch = plan === null ? undefined : plan.branches.find(branch => branch.chain.some(node => node.seq === mainSeq))
  const mainLane = plan === null ? [] : [...plan.prefix, ...(mainBranch?.chain ?? [])]
  const mainAt = mainLane.findIndex(node => node.seq === mainSeq)
  const position = view === 'columns' && mainLane.length > 0 && mainAt >= 0 ? `${mainAt + 1}/${mainLane.length} · ` : ''
  const caption = activeNode === null
    ? null
    : activeNode.kind === 'user' && !activeNode.injected
      ? props.t('rewindHere')
      : props.t('continueHere')

  const confirm = (): void => {
    const row = rowOf(current)
    if (row !== null) requestJump(row.node)
  }

  const openLabel = (): void => {
    const row = rowOf(current)
    if (row === null) return
    setLabelFor(row.node.seq)
    setLabelText(row.node.label ?? '')
  }

  const saveLabel = async (): Promise<void> => {
    if (labelFor === null) return
    const request = ++labelRequest.current
    try {
      setError(null)
      await labelNode(props.sessionId, labelFor, labelText.trim())
      if (labelRequest.current === request) setLabelFor(null)
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const closeLabel = (): void => {
    labelRequest.current += 1
    setLabelFor(null)
  }

  const fork = async (): Promise<void> => {
    if (pending === null || forkBusy) return
    setForkBusy(true)
    setError(null)
    try {
      const target = tree === undefined ? undefined : rewindTargetsOf(tree).find(candidate => candidate.seq === pending.seq)
      const isUser = pending.kind === 'user' && !pending.injected
      const atSeq = isUser ? Math.max(0, pending.seq - 1) : target?.lastSeq ?? pending.seq
      await props.actions.fork(props.sessionId, {
        seq: pending.seq,
        atSeq,
        isUser,
        dropped: tree === undefined ? 0 : droppedTurnsOf(tree, atSeq),
      })
      setPending(null)
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setForkBusy(false)
    }
  }

  const moveBranch = (step: number): void => {
    if (nav === null || current === null || nav.targets.length === 0) return
    const head = nav.headOf(current)
    const at = head === null ? -1 : nav.indexByHead.get(head) ?? -1
    const total = nav.targets.length
    const next = at < 0 ? (step > 0 ? 0 : total - 1) : (at + step + total) % total
    const target = nav.targets[next]
    if (target !== undefined) setSelected(target)
  }

  const stepUserTurn = (step: number): void => {
    if (plan === null) return
    const branch = plan.branches.find(candidate => candidate.chain.some(node => node.seq === mainSeq))
    const chain = [...plan.prefix, ...(branch?.chain ?? [])]
    const at = chain.findIndex(node => node.seq === mainSeq)
    for (let index = at + step; index >= 0 && index < chain.length; index += step) {
      const node = chain[index]
      if (node !== undefined && node.kind === 'user' && !node.injected) {
        setSelected(node.seq)
        return
      }
    }
  }

  const cycleSibling = (step: number): void => {
    if (mainSeq === null || layout === null) return
    const parent = layout.parents.get(mainSeq) ?? null
    const siblings = layout.rows
      .map(row => row.node)
      .filter(node => (layout.parents.get(node.seq) ?? null) === parent)
    const at = siblings.findIndex(node => node.seq === mainSeq)
    if (siblings.length <= 1 || at < 0) {
      stepUserTurn(step)
      return
    }
    const next = siblings[(at + step + siblings.length) % siblings.length]
    if (next !== undefined) setSelected(next.seq)
  }

  const confirmActive = (): void => {
    if (activeNode !== null) requestJump(activeNode)
  }

  const moveInColumns = (step: number, edge?: 'home' | 'end'): void => {
    if (plan === null) return
    const branch = plan.branches.find(candidate => candidate.chain.some(node => node.seq === mainSeq))
    const chain = [...plan.prefix, ...(branch?.chain ?? plan.branches[0]?.chain ?? [])]
    if (chain.length === 0) return
    const at = chain.findIndex(node => node.seq === mainSeq)
    const next = edge === 'home' ? 0 : edge === 'end' ? chain.length - 1 : Math.min(Math.max((at < 0 ? 0 : at) + step, 0), chain.length - 1)
    const node = chain[next]
    if (node !== undefined) setSelected(node.seq)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const page = Math.max(1, Math.floor((viewport === 0 ? ROW_HEIGHT * 20 : viewport) / ROW_HEIGHT))
    if (pending !== null) {
      if (event.key === 'Escape') {
        event.preventDefault()
        cancelJump()
      } else if (event.key === 'Enter') {
        event.preventDefault()
        void confirmJump(event.shiftKey && branchSummaryEnabled)
      }
      return
    }
    const cycle = (step: number): void => {
      const at = FILTERS.indexOf(filter)
      setFilter(FILTERS[(at + step + FILTERS.length) % FILTERS.length] ?? 'all')
    }
    if (event.altKey) {
      event.preventDefault()
      const key = event.key.toLowerCase()
      if (key === 'arrowup') moveTurn(-1)
      else if (key === 'arrowdown') moveTurn(1)
      else if (key === 'd') setFilter('default')
      else if (key === 'a') setFilter('all')
      else if (key === 't') setFilter('no-tools')
      else if (key === 'u') setFilter('user')
      else if (key === 'l') setFilter('labeled')
      return
    }
    if (event.ctrlKey) {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        moveBranch(event.key === 'ArrowLeft' ? -1 : 1)
        return
      }
      if (event.key.toLowerCase() === 'o') {
        event.preventDefault()
        cycle(event.shiftKey ? -1 : 1)
      }
      return
    }
    if (event.shiftKey && event.key.toLowerCase() === 'l' && query === '') {
      event.preventDefault()
      openLabel()
      return
    }
    if (event.key === 'f' && query === '') {
      event.preventDefault()
      searchInput.current?.focus()
      return
    }
    if (view === 'columns') {
      const arrows = event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight'
      const step = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1
      if (matches !== null) {
        if (arrows) {
          event.preventDefault()
          const at = matches.findIndex(node => node.seq === current)
          const next = Math.min(Math.max(at + step, 0), matches.length - 1)
          const node = matches[next]
          if (node !== undefined) setSelected(node.seq)
          return
        }
        if (event.key === 'Enter') {
          event.preventDefault()
          confirm()
          return
        }
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault()
        moveInColumns(step)
        return
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        cycleSibling(event.key === 'ArrowRight' ? 1 : -1)
        return
      } else if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault()
        moveInColumns(0, event.key === 'Home' ? 'home' : 'end')
        return
      } else if (event.key === 'Enter') {
        event.preventDefault()
        confirmActive()
        return
      }
    }
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        moveTo(index + 1, true)
        return
      case 'ArrowUp':
        event.preventDefault()
        moveTo(index - 1, true)
        return
      case 'Home':
        event.preventDefault()
        moveTo(0)
        return
      case 'End':
        event.preventDefault()
        moveTo(visible.length - 1)
        return
      case 'PageDown':
      case 'ArrowRight':
        event.preventDefault()
        moveTo(index + page)
        return
      case 'PageUp':
      case 'ArrowLeft':
        event.preventDefault()
        moveTo(index - page)
        return
      case 'Enter':
        event.preventDefault()
        confirm()
        return
      case 'Escape':
        event.preventDefault()
        setQuery('')
        return
      case 'Backspace':
        event.preventDefault()
        setQuery(value => value.slice(0, -1))
        return
    }
    if (event.key.length === 1) {
      event.preventDefault()
      setQuery(value => value + event.key)
    }
  }

  useEffect(() => {
    const handler = (event: globalThis.KeyboardEvent): void => {
      const element = root.current
      if (element === null || element.getBoundingClientRect().height === 0) return
      if (event.defaultPrevented) return
      const target = event.target
      if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
        || target.tagName === 'BUTTON' || target.tagName === 'A' || target.isContentEditable
        || target.closest('[role="button"], [role="menuitem"]') !== null)) return
      keys.current?.(event)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const emptyHint = query.trim() !== '' ? props.t('emptySearch') : props.t('emptyFilter')

  if (layout === null || layout.rows.length === 0) {
    return (
      <div className={css.root}>
        <div className={css.empty}>{props.t('empty')}</div>
      </div>
    )
  }

  const { start, end } = windowOf(visible.length, scrollTop, viewport)
  const slice = visible.slice(start, end)
  keys.current = (event) => onKeyDown(event as unknown as KeyboardEvent<HTMLDivElement>)

  return (
    <div className={css.root} ref={root}>
      <header className={css.head}>
        <h2 className={css.title}>{props.t('title')}</h2>
        <div className={css.views} role="group">
          <button type="button" className={css.viewButton} data-on={view === 'tree' ? 'true' : 'false'} onClick={() => setView('tree')}>
            {props.t('viewTree')}
          </button>
          <button type="button" className={css.viewButton} data-on={view === 'columns' ? 'true' : 'false'} onClick={() => setView('columns')}>
            {props.t('viewColumns')}
          </button>
        </div>
        <input
          className={css.search}
          type="search"
          ref={searchInput}
          value={query}
          placeholder={props.t('search')}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            setQuery('')
          }}
        />
        <div className={css.filters} role="group">
          {FILTERS.map(value => (
            <button
              key={value}
              type="button"
              className={css.filter}
              data-on={filter === value ? 'true' : 'false'}
              onClick={() => setFilter(value)}
            >
              {props.t(FILTER_LABEL[value])}
            </button>
          ))}
        </div>
      </header>
      {view === 'columns'
        ? (
          <div className={css.body} key="columns" ref={columnsList}>
            {plan === null ? null : (
              <Columns
                plan={plan}
                mainSeq={mainSeq}
                matches={matches}
                onPick={(node) => requestJump(node)}
                t={props.t}
              />
            )}
          </div>
        )
        : (
          <div
            className={css.body}
            key="tree"
            role="tree"
            tabIndex={0}
            onKeyDown={onKeyDown}
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
            ref={list}
          >
            {visible.length === 0 ? <div className={css.empty}>{emptyHint}</div> : null}
            <div style={{ height: start * ROW_HEIGHT }} />
            {slice.map((row) => {
              const onPath = layout.active.has(row.node.seq)
              const kind = displayKindOf(row.node, props.t)
              return (
                <div
                  key={row.node.seq}
                  className={css.row}
                  role="treeitem"
                  aria-level={(layout.multiRoot ? Math.max(0, row.indent - 1) : row.indent) + 1}
                  aria-selected={row.node.seq === current}
                  data-current={row.node.seq === cursor ? 'true' : 'false'}
                  data-path={onPath ? 'true' : 'false'}
                  data-rewind={rewindable(row.node) ? 'true' : 'false'}
                  data-picked={row.node.seq === current && rewindable(row.node) ? 'true' : 'false'}
                  data-leaf={row.node.seq === cursor ? 'true' : 'false'}
                  onClick={(event) => {
                    event.currentTarget.parentElement?.focus()
                    requestJump(row.node)
                  }}
                >
                  <span className={css.lead}>{row.node.seq === cursor ? '›' : ''}</span>
                  <Guides row={row} layout={layout} />
                  {onPath ? <span className={css.bullet}>•</span> : null}
                  <span className={css.kind} data-kind={kind.kind}>{kind.label}</span>
                  {row.node.label === null ? null : <span className={css.labelChip}>[{row.node.label}]</span>}
                  <span className={css.preview}>{highlight(row.node.preview, query)}</span>
                  {row.children > 1 ? <span className={css.fork}>⑂{row.children}</span> : null}
                </div>
              )
            })}
            <div style={{ height: Math.max(visible.length - end, 0) * ROW_HEIGHT }} />
          </div>
        )}
      <section className={css.previewPane} aria-label={props.t('preview')}>
        {labelFor === null
          ? (
            <>
              <div className={css.previewHead}>
                <span className={css.kind} data-kind={activeKind?.kind ?? 'user'}>
                  {activeKind?.label ?? props.t('preview')}
                </span>
                {activeNode?.label === null || activeNode === null ? null : <span className={css.labelChip}>[{activeNode.label}]</span>}
                {previewLoading ? <span className={css.previewNote}>{props.t('previewLoading')}</span> : null}
                {caption === null ? null : <span className={css.caption}>{`${caption} · ${props.t('drops')} ${drops}`}</span>}
              </div>
              <pre className={css.previewText}>{previewBody !== null && previewBody.seq === current ? previewBody.text : activeNode?.preview ?? ''}</pre>
            </>
          )
          : (
            <input
              ref={labelInput}
              className={css.labelInput}
              value={labelText}
              placeholder={props.t('labelPlaceholder')}
              onChange={(event) => setLabelText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void saveLabel()
                } else if (event.key === 'Escape') {
                  event.stopPropagation()
                  closeLabel()
                }
              }}
            />
          )}
      </section>
      <footer className={css.foot}>
        <span className={css.hint}>{error ?? (view === 'columns' ? props.t('hintColumns') : props.t('hint'))}</span>
        <span className={css.context}>
          {`${position}${props.t('contextSeen')} ${seen} · ${props.t('leaf')} ${cursor === null ? '∅' : `#${cursor}`}`}
        </span>
      </footer>
      {pending === null ? null : (
        <div className={css.dialogBackdrop}>
          <div ref={dialog} className={css.dialog} role="dialog" aria-modal="true" aria-label={props.t('jumpTitle')} onKeyDown={onDialogKeyDown}>
            <div className={css.dialogTitle}>{props.t('jumpTitle')}</div>
            <div className={css.dialogTarget}>
              <span className={css.kind} data-kind={pendingKind?.kind}>{pendingKind?.label}</span>
              <span className={css.dialogText}>{pending.preview}</span>
            </div>
            <div className={css.dialogNote}>{props.t(branchSummaryEnabled ? 'jumpNote' : 'jumpNotePlain')}</div>
            {branchSummaryEnabled ? (
              <textarea
                className={css.dialogInput}
                rows={2}
                value={instructions}
                placeholder={props.t('customInstructions')}
                onChange={(event) => setInstructions(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  event.stopPropagation()
                  void confirmJump(event.shiftKey && branchSummaryEnabled)
                }}
              />
            ) : null}
            {error === null ? null : <div className={css.error} role="alert">{error}</div>}
            <div className={css.dialogActions}>
              <button type="button" className={css.dialogButton} disabled={busy} onClick={cancelJump}>{props.t('jumpCancel')}</button>
              {busy ? <button type="button" className={css.dialogButton} onClick={cancelMove}>{props.t('cancelMove')}</button> : null}
              {pending.kind === 'compaction' ? <button type="button" className={css.dialogButton} disabled={busy} onClick={() => void cancelCompaction()}>{props.t('jumpCancelCompaction')}</button> : null}
              <button type="button" className={css.dialogButton} disabled={forkBusy} onClick={() => void fork()}>{props.t('jumpFork')}</button>
              {branchSummaryEnabled ? <button type="button" className={css.dialogButton} disabled={busy} onClick={() => void confirmJump(branchSummaryEnabled)}>{props.t('jumpSummarize')}</button> : null}
              <button type="button" className={css.dialogButton} data-primary="true" disabled={busy} onClick={() => void confirmJump(false)}>{props.t('jumpDirect')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** Right-sidebar pane adapter. */
export function TreeView(props: TreeViewProps): ReactElement {
  return <TreePanel sessionId={props.sessionId} useProjection={props.useProjection} inputActions={props.inputActions} actions={props.actions} t={props.t} />
}
