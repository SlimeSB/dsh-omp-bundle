import { parentsOf } from '@dsh-omp/tree-core'
import type { TreeNode, TreeState } from '@dsh-omp/tree-core'

/** One guide cell: whether an ancestor column continues below, and whether it holds the leaf. */
export interface Gutter {
  readonly position: number
  readonly show: boolean
  readonly live: boolean
}

/** One flattened row: every generation indents one level. */
export interface TreeRow {
  readonly node: TreeNode
  readonly indent: number
  readonly isLast: boolean
  readonly showConnector: boolean
  readonly gutters: readonly Gutter[]
  readonly children: number
  readonly virtual: boolean
}

/** Flattened rows plus the maps the guides and anchors need. */
export interface TreeLayout {
  readonly rows: readonly TreeRow[]
  readonly hot: ReadonlyMap<number, boolean>
  readonly active: ReadonlySet<number>
  readonly parents: ReadonlyMap<number, number | null>
  readonly multiRoot: boolean
}

/** One branch of a fork: its head and the chain the columns view renders below it. */
export interface ColumnBranch {
  readonly head: TreeNode
  readonly chain: readonly TreeNode[]
}

/** The columns view: shared prefix rows, then one chain per branch at the nearest fork. */
export interface ColumnsPlan {
  readonly prefix: readonly TreeNode[]
  readonly branches: readonly ColumnBranch[]
}

export type TreeFilter = 'default' | 'all' | 'user' | 'no-tools' | 'on-path' | 'labeled'

/** Mechanics rows, not entries; hidden by the default filter. */
const BOOKKEEPING: ReadonlySet<string> = new Set(['system', 'model', 'label'])

export const ROW_HEIGHT = 26
const OVERSCAN = 6

/** Visible row slice for a fixed-height list; rows outside are replaced by two spacers. */
export function windowOf(total: number, scrollTop: number, viewport: number): { start: number, end: number } {
  const rows = Math.ceil((viewport === 0 ? 600 : viewport) / ROW_HEIGHT)
  const first = Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN
  const start = Math.max(0, Math.min(first, total - rows - OVERSCAN))
  return { start, end: Math.min(total, start + rows + OVERSCAN * 2) }
}

interface Structure {
  readonly bySeq: Map<number, TreeNode>
  readonly children: Map<number | null, TreeNode[]>
  readonly roots: TreeNode[]
  readonly parents: ReadonlyMap<number, number | null>
}

/** Children in log order over the nodes the surface kept; a replaced parent resolves to its replacement. */
function structureOf(state: TreeState): Structure {
  const parents = parentsOf(state)
  const nodes = state.nodes.filter(node => parents.has(node.seq))
  const bySeq = new Map(nodes.map(node => [node.seq, node]))
  const children = new Map<number | null, TreeNode[]>()
  const roots: TreeNode[] = []
  for (const node of nodes) {
    const key = parents.get(node.seq) ?? null
    if (key === null || !bySeq.has(key)) roots.push(node)
    const siblings = children.get(key)
    if (siblings === undefined) children.set(key, [node])
    else siblings.push(node)
  }
  return { bySeq, children, roots, parents }
}

/** Every node from the leaf up, as a set; a null leaf yields an empty path. */
export function pathOf(state: TreeState): Set<number> {
  const { parents } = structureOf(state)
  const path = new Set<number>()
  let cursor = state.cursor
  while (cursor !== null && !path.has(cursor)) {
    path.add(cursor)
    cursor = parents.get(cursor) ?? null
  }
  return path
}

/** Every node once, children before parents; explicit stack, so a deep chain cannot overflow. */
function postorderOf(children: Map<number | null, TreeNode[]>, roots: readonly TreeNode[]): TreeNode[] {
  const sequence: TreeNode[] = []
  const pending = [...roots]
  while (pending.length > 0) {
    const node = pending.pop()
    if (node === undefined) break
    sequence.push(node)
    for (const child of children.get(node.seq) ?? []) pending.push(child)
  }
  return sequence.reverse()
}

/** A node is hot when the leaf is inside its subtree. */
function hotOf(children: Map<number | null, TreeNode[]>, roots: readonly TreeNode[], active: ReadonlySet<number>): Map<number, boolean> {
  const hot = new Map<number, boolean>()
  for (const node of postorderOf(children, roots)) {
    let value = active.has(node.seq)
    for (const child of children.get(node.seq) ?? []) if (hot.get(child.seq) === true) value = true
    hot.set(node.seq, value)
  }
  return hot
}

/** Pre-order rows (demo flatten): depth grows only at forks; the active branch comes first, then subtree size, then seq. */
export function treeOf(state: TreeState): TreeLayout {
  const { children, roots, parents } = structureOf(state)
  const active = pathOf(state)
  const hot = hotOf(children, roots, active)
  const multiRoot = roots.length > 1
  const size = new Map<number, number>()
  for (const node of postorderOf(children, roots)) {
    let total = 1
    for (const child of children.get(node.seq) ?? []) total += size.get(child.seq) ?? 0
    size.set(node.seq, total)
  }
  const order = (siblings: readonly TreeNode[]): TreeNode[] => [...siblings].sort((left, right) =>
    Number(active.has(right.seq)) - Number(active.has(left.seq))
    || (size.get(left.seq) ?? 0) - (size.get(right.seq) ?? 0)
    || left.seq - right.seq)

  const rows: TreeRow[] = []
  const stack: TreeRow[] = []
  const rootsOrdered = order(roots)
  for (let index = rootsOrdered.length - 1; index >= 0; index -= 1) {
    const root = rootsOrdered[index]
    if (root === undefined) continue
    stack.push({
      node: root,
      indent: multiRoot ? 1 : 0,
      isLast: index === rootsOrdered.length - 1,
      showConnector: multiRoot,
      gutters: [],
      children: (children.get(root.seq) ?? []).length,
      virtual: multiRoot,
    })
  }
  while (stack.length > 0) {
    const row = stack.pop()
    if (row === undefined) break
    rows.push(row)
    const kids = children.get(row.node.seq) ?? []
    const multiple = kids.length > 1
    const ordered = multiple ? order(kids) : kids
    const childIndent = multiple || row.virtual ? row.indent + 1 : row.indent
    const connectorDisplayed = row.showConnector && !row.virtual
    const displayIndent = multiRoot ? Math.max(0, row.indent - 1) : row.indent
    const connectorPosition = Math.max(0, displayIndent - 1)
    const parent = parents.get(row.node.seq) ?? null
    const rendered = parent === null ? rootsOrdered : order(children.get(parent) ?? [])
    const below = rendered.slice(rendered.findIndex(sibling => sibling.seq === row.node.seq) + 1)
    const liveBelow = !row.isLast && below.some(sibling => hot.get(sibling.seq) === true)
    const childGutters = connectorDisplayed
      ? [...row.gutters, { position: connectorPosition, show: !row.isLast, live: liveBelow }]
      : row.gutters
    for (let index = ordered.length - 1; index >= 0; index -= 1) {
      const node = ordered[index]
      if (node === undefined) continue
      stack.push({
        node,
        indent: childIndent,
        isLast: index === ordered.length - 1,
        showConnector: multiple,
        gutters: childGutters,
        children: (children.get(node.seq) ?? []).length,
        virtual: false,
      })
    }
  }
  return { rows, hot, active, parents, multiRoot }
}

/** Multi-token fuzzy match: every query token's characters appear in order. */
function fuzzyToken(token: string, text: string): boolean {
  let at = 0
  for (const char of token) {
    at = text.indexOf(char, at)
    if (at < 0) return false
    at += 1
  }
  return true
}

/** Whether one node matches a multi-token fuzzy query over its kind, label, and preview. */
export function nodeMatches(node: TreeNode, query: string): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return true
  const text = `${node.kind} ${node.label ?? ''} ${node.preview}`.toLowerCase()
  return tokens.every(token => fuzzyToken(token, text))
}

/** Apply the filter and fuzzy search over each entry's kind, label, and preview. */
export function filterRows(layout: TreeLayout, filter: TreeFilter, query: string): TreeRow[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return layout.rows.filter((row) => {
    if (filter === 'default' && BOOKKEEPING.has(row.node.kind)) return false
    if (filter === 'user' && !(row.node.kind === 'user' && !row.node.injected)) return false
    if (filter === 'no-tools' && (row.node.kind === 'tool' || BOOKKEEPING.has(row.node.kind))) return false
    if (filter === 'on-path' && !layout.active.has(row.node.seq)) return false
    if (filter === 'labeled' && row.node.label === null) return false
    if (tokens.length === 0) return true
    const text = `${row.node.kind} ${row.node.label ?? ''} ${row.node.preview}`.toLowerCase()
    return tokens.every(token => fuzzyToken(token, text))
  })
}

/** Where the leaf sits among its nearest fork's branches; `ahead` counts turns below that fork on the leaf's side. */
export function treePositionOf(state: TreeState): { index: number, count: number, ahead: number } {
  const { bySeq, children, parents } = structureOf(state)
  const path: TreeNode[] = []
  const seen = new Set<number>()
  for (let cursor = state.cursor; cursor !== null && !seen.has(cursor);) {
    const node = bySeq.get(cursor)
    if (node === undefined) break
    seen.add(cursor)
    path.push(node)
    cursor = parents.get(cursor) ?? null
  }
  for (const [at, node] of path.entries()) {
    const parent = parents.get(node.seq) ?? null
    const siblings = children.get(parent) ?? []
    if (siblings.length < 2) continue
    const index = siblings.findIndex(sibling => sibling.seq === node.seq) + 1
    const ahead = Math.max(0, path.slice(0, at + 1).filter(isTurn).length - 1)
    return { index, count: siblings.length, ahead }
  }
  return { index: 1, count: 1, ahead: 0 }
}

/** One rewind point the branch view offers: a user prompt or an assistant reply, tool output absorbed. */
export interface RewindTarget {
  readonly seq: number
  readonly lastSeq: number
  readonly kind: 'user' | 'assistant'
  readonly text: string
  readonly isUser: boolean
}

/** Every user prompt and assistant reply the surface kept, sorted by seq; an assistant's tool chain folds into it. */
export function rewindTargetsOf(state: TreeState): RewindTarget[] {
  const { bySeq, children } = structureOf(state)
  const targets: RewindTarget[] = []
  for (const node of bySeq.values()) {
    if (node.kind === 'user' && !node.injected) {
      targets.push({ seq: node.seq, lastSeq: node.seq, kind: 'user', text: node.preview, isUser: true })
      continue
    }
    if (node.kind !== 'assistant') continue
    let last = node.seq
    for (;;) {
      const kids = children.get(last) ?? []
      let next: TreeNode | undefined
      for (const kid of kids) if (kid.kind === 'tool') next = kid
      if (next === undefined) break
      last = next.seq
    }
    targets.push({ seq: node.seq, lastSeq: last, kind: 'assistant', text: node.preview, isUser: false })
  }
  return targets.sort((left, right) => left.seq - right.seq)
}

/** Real user prompts a fork at `boundary` drops from the child: everything after the cut on the current path. */
export function droppedTurnsOf(state: TreeState, boundary: number): number {
  const { bySeq } = structureOf(state)
  let count = 0
  let at = state.cursor
  while (at !== null && at > boundary) {
    const node = bySeq.get(at)
    if (node === undefined) break
    if (node.kind === 'user' && !node.injected) count += 1
    at = node.parent
  }
  return count
}

/** Branch navigation in rendered order, plus where the selection sits at its nearest fork. */
export interface BranchNav {
  readonly targets: readonly number[]
  readonly indexByHead: ReadonlyMap<number, number>
  readonly headOf: (seq: number) => number | null
  readonly childrenOf: (seq: number | null) => readonly number[]
}

/** Demo-independent port of omp's branchTargets/branchHeadOf. */
export function branchNavOf(layout: TreeLayout, visible: readonly TreeRow[]): BranchNav {
  const shown = new Map<number, number>()
  visible.forEach((row, at) => shown.set(row.node.seq, at))
  const children = new Map<number | null, number[]>()
  for (const row of layout.rows) {
    const siblings = children.get(layout.parents.get(row.node.seq) ?? null)
    if (siblings === undefined) children.set(layout.parents.get(row.node.seq) ?? null, [row.node.seq])
    else siblings.push(row.node.seq)
  }
  const childrenOf = (seq: number | null): readonly number[] => children.get(seq) ?? []
  const firstVisible = new Map<number, number>()
  for (let at = layout.rows.length - 1; at >= 0; at -= 1) {
    const seq = layout.rows[at]?.node.seq
    if (seq === undefined) continue
    let target: number | undefined = shown.has(seq) ? seq : undefined
    if (target === undefined) {
      for (const child of childrenOf(seq)) {
        target = firstVisible.get(child)
        if (target !== undefined) break
      }
    }
    if (target !== undefined) firstVisible.set(seq, target)
  }
  const byTarget = new Map<number, number[]>()
  const addFork = (branches: readonly number[]): void => {
    if (branches.length < 2) return
    for (const head of branches) {
      const target = firstVisible.get(head)
      if (target === undefined) continue
      const heads = byTarget.get(target)
      if (heads === undefined) byTarget.set(target, [head])
      else heads.push(head)
    }
  }
  addFork(childrenOf(null))
  for (const row of layout.rows) addFork(childrenOf(row.node.seq))
  const ordered = [...byTarget.entries()].sort((left, right) => (shown.get(left[0]) ?? 0) - (shown.get(right[0]) ?? 0))
  const indexByHead = new Map<number, number>()
  ordered.forEach((entry, at) => { for (const head of entry[1]) indexByHead.set(head, at) })
  const headOf = (seq: number): number | null => {
    let head = seq
    for (let parent = layout.parents.get(head) ?? null;;) {
      const siblings = parent === null ? childrenOf(null).length : childrenOf(parent).length
      if (siblings > 1) return head
      if (parent === null) return null
      head = parent
      parent = layout.parents.get(head) ?? null
    }
  }
  return { targets: ordered.map(entry => entry[0]), indexByHead, headOf, childrenOf }
}

/** The nearest visible row for a node: itself, its closest visible ancestor, else the first row. */
export function nearestVisible(layout: TreeLayout, visible: readonly TreeRow[], seq: number | null): number | null {
  if (visible.length === 0) return null
  const shown = new Set(visible.map(row => row.node.seq))
  for (let at = seq; at !== null && at !== undefined;) {
    if (shown.has(at)) return at
    at = layout.parents.get(at) ?? null
  }
  return visible[0]?.node.seq ?? null
}

/** A rewind point: a user prompt or an assistant reply; omp's lanes draw nothing else. */
function isTurn(node: TreeNode): boolean {
  return node.kind === 'assistant' || (node.kind === 'user' && !node.injected)
}

/** The turns a branch follows: the active child at every step, else the newest child. */
function chainFrom(children: Map<number | null, TreeNode[]>, active: ReadonlySet<number>, head: TreeNode): TreeNode[] {
  const chain: TreeNode[] = []
  let node: TreeNode | null = head
  for (let guard = 0; node !== null && guard < 100000; guard += 1) {
    if (isTurn(node)) chain.push(node)
    const kids: TreeNode[] = children.get(node.seq) ?? []
    if (kids.length === 0) break
    node = kids.find(child => active.has(child.seq)) ?? kids[kids.length - 1] ?? null
  }
  return chain
}

/** The columns view: the focused node's ancestors above, then its siblings as columns (omp siblingPaths). */
export function columnsOf(state: TreeState, focus: number | null = null): ColumnsPlan | null {
  const { bySeq, children, parents } = structureOf(state)
  const tail = state.nodes[state.nodes.length - 1]
  const leaf = bySeq.get(focus ?? state.cursor ?? tail?.seq ?? -1)
  if (leaf === undefined) return { prefix: [], branches: [] }
  const live = pathOf(state)
  let anchor = leaf
  for (let guard = 0; guard < 100000 && !isTurn(anchor); guard += 1) {
    const parent = parents.get(anchor.seq) ?? null
    const node = parent === null ? undefined : bySeq.get(parent)
    if (node === undefined) break
    anchor = node
  }
  const prefix: TreeNode[] = []
  for (let parent = parents.get(anchor.seq) ?? null; parent !== null; parent = parents.get(parent) ?? null) {
    const node = bySeq.get(parent)
    if (node === undefined) break
    if (isTurn(node)) prefix.unshift(node)
  }
  const anchorParent = parents.get(anchor.seq) ?? null
  const heads = (anchorParent === null ? children.get(null) ?? [] : children.get(anchorParent) ?? [])
    .map(head => ({ head, chain: chainFrom(children, live, head) }))
    .filter(branch => branch.chain.length > 0)
  if (heads.length > 1) return { prefix, branches: heads }
  return { prefix, branches: [{ head: anchor, chain: chainFrom(children, live, anchor) }] }
}
