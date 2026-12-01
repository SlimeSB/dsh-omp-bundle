export const DEFAULT_RESERVE_TOKENS = 16_384
const THRESHOLD_CEILING_TOKENS = 690_000

export interface ThresholdConfig {
  readonly thresholdTokens: number
  readonly thresholdPercent: number
  readonly reserveTokens: number
  readonly baseWindowTokens?: number
}

export type ModelThreshold =
  | { readonly kind: 'base' | 'fixed', readonly tokens: number }
  | { readonly kind: 'percent', readonly percent: number }

/** OMP: at least 15% of the window or the configured reserve, defaulting to 16384 when unset. */
export function effectiveReserveTokens(contextWindow: number, reserveTokens: number): number {
  return Math.max(Math.floor(contextWindow * 0.15), reserveTokens > 0 ? reserveTokens : DEFAULT_RESERVE_TOKENS)
}

/** Prompt budget: the window less the effective reserve; an unset reserve with no practical budget falls back to 15%. */
export function promptBudgetTokens(contextWindow: number, reserveTokens: number): number {
  const proportional = Math.max(1, Math.floor(contextWindow * 0.15))
  const reserve = effectiveReserveTokens(contextWindow, reserveTokens)
  const headroom = (reserveTokens <= 0 && reserve >= contextWindow - proportional) || reserve >= contextWindow
    ? proportional
    : reserve
  return Math.max(0, Math.min(contextWindow - 1, contextWindow - headroom))
}

/** One modelThresholds entry (90000, "f90000", "80%"); anything else is ignored. */
export function modelThresholdOf(entry: unknown): ModelThreshold | null {
  if (typeof entry === 'number') {
    return Number.isSafeInteger(entry) && entry > 0 ? { kind: 'base', tokens: entry } : null
  }
  if (typeof entry !== 'string') return null
  const text = entry.trim()
  const fixed = /^f(\d+)$/iu.exec(text)
  if (fixed !== null) {
    const tokens = Number(fixed[1])
    return Number.isSafeInteger(tokens) && tokens > 0 ? { kind: 'fixed', tokens } : null
  }
  const percent = /^(\d+(?:\.\d+)?)%$/u.exec(text)
  const value = percent === null ? Number.NaN : Number(percent[1])
  return value > 0 && value <= 100 ? { kind: 'percent', percent: value } : null
}

/** Exact provider/model first, else the longest wildcard prefix (OMP's modelThresholds lookup). */
export function matchModelThreshold(table: Readonly<Record<string, string | number>>, selector: string): unknown {
  if (Object.hasOwn(table, selector)) return table[selector]
  let best: string | undefined
  for (const key of Object.keys(table)) {
    if (!key.endsWith('*') || !selector.startsWith(key.slice(0, -1))) continue
    if (best === undefined || key.length > best.length) best = key
  }
  return best === undefined ? undefined : table[best]
}

/** Explicit-token, explicit-percent, then the prompt budget capped at 690k unless a model base rescales it. */
export function resolveThresholdTokens(contextWindow: number, config: ThresholdConfig): number {
  if (config.thresholdTokens > 0) {
    return config.thresholdTokens >= contextWindow
      ? promptBudgetTokens(contextWindow, config.reserveTokens)
      : Math.max(1, Math.min(contextWindow - 1, config.thresholdTokens))
  }
  const base = config.baseWindowTokens !== undefined && Number.isFinite(config.baseWindowTokens) && config.baseWindowTokens > 0
    ? Math.min(contextWindow, config.baseWindowTokens)
    : undefined
  const window = base ?? contextWindow
  if (config.thresholdPercent > 0) {
    const percent = Math.min(99, Math.max(1, config.thresholdPercent))
    return Math.max(1, Math.floor(window * percent / 100))
  }
  const budget = promptBudgetTokens(window, config.reserveTokens)
  return Math.max(1, base !== undefined ? budget : Math.min(budget, THRESHOLD_CEILING_TOKENS))
}
