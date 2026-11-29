export type SpanKind = 'user' | 'assistant' | 'tool' | 'compaction'

export interface SpanNode {
  readonly seq: number
  readonly tokens: number
  readonly kind: SpanKind
  readonly turnStart: boolean
  readonly opens: number
  readonly closes: number
}

export interface Span {
  readonly start: number
  readonly end: number
  readonly cut: number
  readonly prefixStart: number | null
  readonly shadowedTokens: number
}

/** 切点不落在工具结果或未闭合的调用上；落在轮中时报告轮首，单独摘要前缀。 */
export function selectSpan(nodes: readonly SpanNode[], retainTokens: number): Span | null {
  if (nodes.length === 0) return null
  const total = nodes.reduce((sum, node) => sum + node.tokens, 0)
  if (total <= retainTokens) return null
  const start = 0
  const balanceBefore: number[] = [0]
  for (const node of nodes) {
    balanceBefore.push((balanceBefore[balanceBefore.length - 1] ?? 0) + node.opens - node.closes)
  }

  let cut = nodes.length
  let accumulated = 0
  for (let index = nodes.length - 1; index > start; index -= 1) {
    const node = nodes[index]
    if (node === undefined) continue
    accumulated += node.tokens
    cut = index
    if (accumulated >= retainTokens) break
  }
  while (cut > start) {
    const node = nodes[cut]
    if (node !== undefined && node.kind !== 'tool' && balanceBefore[cut] === 0) break
    cut -= 1
  }
  if (cut <= start) return null

  const shadowedTokens = nodes.slice(start, cut).reduce((total, node) => total + node.tokens, 0)
  return {
    start,
    end: cut - 1,
    cut,
    prefixStart: nodes[cut]?.turnStart === true ? null : lastTurnStart(nodes, start, cut),
    shadowedTokens,
  }
}

function lastTurnStart(nodes: readonly SpanNode[], start: number, cut: number): number | null {
  for (let index = cut - 1; index >= start; index -= 1) {
    if (nodes[index]?.turnStart === true) return index
  }
  return null
}
