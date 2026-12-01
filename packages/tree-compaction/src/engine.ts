import { randomUUID } from 'node:crypto'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  CompactionEngine, ManualCompactionError, compactCheckpointSource,
} from '@deepseek-ai/dsh-compaction'
import type { CompactionId, CompactionResult, CompactionTrigger } from '@deepseek-ai/dsh-compaction'
import type { CommandDefinitionId, CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import {
  CONTEXT_WINDOW_EXCEEDED_CODE, LlmError, createUserMessage, errorChain,
} from '@deepseek-ai/dsh-llm'
import type { ContentBlock, Message, ToolSchema } from '@deepseek-ai/dsh-llm'
import { appendPluginRecord } from '@deepseek-ai/dsh-session'
import type { EpochHeader, Session, SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-token-meter'
import type { TokenMeasurement } from '@deepseek-ai/dsh-token-meter'
import { estimateToolsTokens } from '@deepseek-ai/dsh-token-meter/estimate'
import z from '@deepseek-ai/schemastery'
import {
  COMPACTION_INSTRUCTION, SHORT_SUMMARY_INSTRUCTION, TURN_PREFIX_INSTRUCTION,
  UPDATE_COMPACTION_INSTRUCTION, elideMessage, elisionsOf, factsOf, filesBlock, filesFromEvents, filesFromSummary,
  filesOf, frameSummary, injectedOf, kindOf, mergeFiles, selectSpan, withoutFilesBlock,
} from '@dsh-omp/tree-core'
import { summarize } from '@dsh-omp/tree-core/host'
import type { SummarizeInput, SummaryCall } from '@dsh-omp/tree-core/host'
import type { Span, SpanKind, SpanNode, TreeElision, TreeElisionInput, TreeState } from '@dsh-omp/tree-core'
import { AUTO_SHAKE, MANUAL_SHAKE, RESCUE_SHAKE, planShake } from './shake.ts'
import type { ShakeOptions } from './shake.ts'
import { planSupersede } from './supersede.ts'

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    'plugin:omp-tree/short-summary': { summary: number, text: string }
    'plugin:omp-tree/elide': TreeElisionInput
  }
}

const SUMMARY_MAX_TOKENS = 16_384
const DEFAULT_RESERVE_TOKENS = 16_384
const MAX_OVERFLOW_RETRIES = 1
const SHORT_SUMMARY_MAX_TOKENS = 512
const COMPACTION_RECOVERY_BAND = 0.8
const THRESHOLD_CEILING_TOKENS = 690_000
const SUPERSEDE_CACHE_WARM_SUFFIX_TOKENS = 8_000
const SUPERSEDE_COLD_CACHE_MS = 90 * 60_000
type CompactionMethod = 'shake' | 'soft'
type Trigger = CompactionTrigger | 'idle'

/** Raw tree-compaction plugin config; defaults live in the schema. */
interface TreeCompactionConfig {
  readonly enabled: boolean
  readonly thresholdPercent: number
  readonly thresholdTokens: number
  readonly reserveTokens: number
  readonly keepRecentTokens: number
  readonly idleEnabled: boolean
  readonly idleThresholdTokens: number
  readonly idleTimeoutSeconds: number
  readonly midTurnEnabled: boolean
  readonly summaryMaxTokens: number
  readonly shortSummary: boolean
  readonly methodOrder: readonly CompactionMethod[]
  readonly modelThresholds: Readonly<Record<string, string | number>>
  readonly supersedeReads: boolean
}

type TreeCompactionSettings = {
  readonly [K in keyof TreeCompactionConfig]: Volatile<TreeCompactionConfig[K]>
}

type TreeCompactionOptions = Partial<TreeCompactionConfig> | TreeCompactionSettings

/** Loader output is already validated; only a bare/plain config needs schema defaults. */
function isSettings(config: TreeCompactionOptions): config is TreeCompactionSettings {
  const fields = Object.values(config)
  return fields.length > 0 && fields.every(field =>
    typeof field === 'object' && field !== null && 'get' in field && typeof field.get === 'function')
}

interface SpanPlan {
  readonly span: Span
  readonly nodes: readonly SpanNode[]
  readonly events: ReadonlyMap<number, SessionEvent>
  readonly previousSummary: string | undefined
  readonly elisions: ReadonlyMap<number, TreeElision>
}

/** OMP: at least 15% of the window or the configured reserve, defaulting to 16384 when unset. */
function effectiveReserveTokens(contextWindow: number, reserveTokens: number): number {
  return Math.max(Math.floor(contextWindow * 0.15), reserveTokens > 0 ? reserveTokens : DEFAULT_RESERVE_TOKENS)
}

/** Prompt budget: the window less the effective reserve; an unset reserve with no practical budget falls back to 15%. */
function promptBudgetTokens(contextWindow: number, reserveTokens: number): number {
  const proportional = Math.max(1, Math.floor(contextWindow * 0.15))
  const reserve = effectiveReserveTokens(contextWindow, reserveTokens)
  const headroom = (reserveTokens <= 0 && reserve >= contextWindow - proportional) || reserve >= contextWindow
    ? proportional
    : reserve
  return Math.max(0, Math.min(contextWindow - 1, contextWindow - headroom))
}

interface ThresholdConfig {
  readonly thresholdTokens: number
  readonly thresholdPercent: number
  readonly reserveTokens: number
  readonly baseWindowTokens?: number
}

type ModelThreshold =
  | { readonly kind: 'base' | 'fixed', readonly tokens: number }
  | { readonly kind: 'percent', readonly percent: number }

/** One `modelThresholds` entry (`90000`, `"f90000"`, `"80%"`); anything else is ignored. */
function modelThresholdOf(entry: unknown): ModelThreshold | null {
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

/** Exact `provider/model` first, else the longest `…*` prefix (OMP's modelThresholds lookup). */
function matchModelThreshold(table: Readonly<Record<string, string | number>>, selector: string): unknown {
  if (Object.hasOwn(table, selector)) return table[selector]
  let best: string | undefined
  for (const key of Object.keys(table)) {
    if (!key.endsWith('*') || !selector.startsWith(key.slice(0, -1))) continue
    if (best === undefined || key.length > best.length) best = key
  }
  return best === undefined ? undefined : table[best]
}

/** Explicit-token, explicit-percent, then the prompt budget capped at 690k unless a model base rescales it. */
function resolveThresholdTokens(contextWindow: number, config: ThresholdConfig): number {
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

/** Pressure and overflow compaction over the branch view, writing summaries as shadow records. */
export class TreeCompactionEngine extends CompactionEngine {
  static inject = ['tokenMeter', 'ompSessionTree', 'llm', 'commands']

  static Config = z.object({
    enabled: z.boolean().default(true).volatile(),
    thresholdPercent: z.number().default(-1).volatile(),
    thresholdTokens: z.number().default(-1).volatile(),
    reserveTokens: z.number().default(-1).volatile(),
    keepRecentTokens: z.number().default(20_000).volatile(),
    idleEnabled: z.boolean().default(false).volatile(),
    idleThresholdTokens: z.number().default(200_000).volatile(),
    idleTimeoutSeconds: z.number().default(300).volatile(),
    midTurnEnabled: z.boolean().default(true).volatile(),
    summaryMaxTokens: z.number().default(-1).volatile(),
    shortSummary: z.boolean().default(true).volatile(),
    methodOrder: z.array(z.union(['shake', 'soft'])).default(['shake', 'soft']).volatile(),
    modelThresholds: z.dict(z.union([z.number(), z.string()])).default({}).volatile(),
    supersedeReads: z.boolean().default(true).volatile(),
  }) as z<Partial<TreeCompactionConfig>, TreeCompactionSettings>

  private readonly config: TreeCompactionSettings
  private readonly overflowRetries = new WeakMap<Agent, number>()
  private readonly overflowAgents = new WeakMap<Session, Agent>()
  private readonly idleTimers = new Map<Agent, NodeJS.Timeout>()
  private readonly idleSessions = new WeakMap<Session, Agent>()
  private readonly lastEventAt = new WeakMap<Session, number>()

  constructor(ctx: Context, config: TreeCompactionOptions = {}) {
    super(ctx)
    this.config = isSettings(config) ? config : TreeCompactionEngine.Config(config)
    ctx.on('agent/status', ({ agent, status }) => {
      if (status === 'idle') this.overflowRetries.delete(agent)
      this.clearIdle(agent)
      if (status !== 'idle') return
      try {
        this.scheduleIdle(agent)
      } catch (error: unknown) {
        this.ctx.logger.warn(`omp-session-tree: idle scheduling failed: ${String(error)}`)
      }
    })
    ctx.on('agent/created', ({ agent }) => {
      this.clearIdle(agent)
    })
    ctx.on('agent/disposed', ({ agent }) => {
      this.clearIdle(agent)
      this.overflowRetries.delete(agent)
    })
    ctx.on('session/event', (session, event) => {
      if (event.type === 'user/message') {
        const agent = this.idleSessions.get(session)
        if (agent !== undefined) this.clearIdle(agent)
        return
      }
      if (event.type !== 'assistant/message') return
      this.lastEventAt.set(session, Date.now())
      const agent = this.overflowAgents.get(session)
      if (agent !== undefined) this.overflowRetries.delete(agent)
    })
    ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
      if (signal.aborted) return next()
      this.applySupersede(agent)
      if (this.config.midTurnEnabled.get() || this.nextStepOf(agent.session) <= 1) {
        try {
          await this.compactIfNeeded(agent, 'pressure', signal)
        } catch (error: unknown) {
          this.ctx.logger.warn(`omp-session-tree: step compaction failed: ${String(error)}`)
        }
      }
      return next()
    })
    ctx.on('agent/request-error', async ({ agent, failure, signal }, next) => {
      if (failure.code !== CONTEXT_WINDOW_EXCEEDED_CODE || signal.aborted) return next()
      this.overflowAgents.set(agent.session, agent)
      const retries = this.overflowRetries.get(agent) ?? 0
      if (retries >= MAX_OVERFLOW_RETRIES) return next()
      try {
        const before = this.elisionSavings(agent.session)
        const result = await this.compactIfNeeded(agent, 'context-overflow', signal)
        const elided = this.elisionSavings(agent.session)
        if (!signal.aborted && (result !== null || elided > before)) {
          this.overflowRetries.set(agent, retries + 1)
          return { kind: 'retry' }
        }
      } catch (error: unknown) {
        this.ctx.logger.warn(`omp-session-tree: overflow compaction failed: ${String(error)}`)
      }
      return next()
    })
    const engine = this
    ctx.effect(function* () {
      yield ctx.commands.register({
        definitionId: brandString<CommandDefinitionId>('@dsh-omp/command-compact'),
        name: 'compact',
        description: 'Compact context [focus]',
        input: { hint: '[focus]' },
        handler: invocation => engine.handleCompact(invocation),
      })
      yield ctx.commands.register({
        definitionId: brandString<CommandDefinitionId>('@dsh-omp/command-shake'),
        name: 'shake',
        description: 'Elide heavy context in place',
        input: { hint: '[elide]' },
        handler: invocation => engine.handleShake(invocation),
      })
    }, 'omp-tree-compaction commands')
  }

  override async compactIfNeeded(
    agent: Agent,
    trigger: CompactionTrigger,
    signal: AbortSignal,
  ): Promise<CompactionResult | null> {
    return this.maintain(agent, trigger, signal)
  }

  /** Automatic maintenance: run `methodOrder` until one method resolves the trigger. */
  private async maintain(agent: Agent, trigger: Trigger, signal: AbortSignal): Promise<CompactionResult | null> {
    if (!this.config.enabled.get()) return null
    const session = agent.session
    const header = session.requestHeader()
    if (header === undefined) return null
    const contextWindow = session.requestContext()?.contextWindow
    const threshold = contextWindow === undefined ? null : resolveThresholdTokens(contextWindow, this.thresholdConfigOf(session))
    if (trigger === 'pressure') {
      if (threshold === null) return null
      const measured = this.ctx.tokenMeter.measure(session, header)
      if (this.branchTokens(session, measured, header) < threshold) return null
    }
    for (const method of this.methods()) {
      if (method === 'shake') {
        if (!this.applyShake(agent, trigger === 'context-overflow' ? RESCUE_SHAKE : AUTO_SHAKE)) continue
        if (trigger === 'idle') return null
        const residual = this.branchTokens(session, this.ctx.tokenMeter.measure(session, header), header)
        if (trigger === 'pressure' && threshold !== null && residual < threshold) return null
        if (trigger === 'context-overflow' && (contextWindow === undefined || residual <= contextWindow)) return null
        continue
      }
      const measurement = this.ctx.tokenMeter.measure(session, header)
      const plan = this.plan(session, measurement, trigger === 'context-overflow' ? 0 : this.config.keepRecentTokens.get())
      if (plan === null) continue
      return this.run(agent, plan, header.tools, openTurnOf(session), signal)
    }
    return null
  }

  /** Configured method order; unknown entries and an empty order fall back to shake then soft. */
  private methods(): readonly CompactionMethod[] {
    const configured = this.config.methodOrder.get()
    const methods = configured.filter((method): method is CompactionMethod => method === 'shake' || method === 'soft')
    return methods.length > 0 ? methods : ['shake', 'soft']
  }

  /** Config thresholds with the active model's `modelThresholds` entry applied. */
  private thresholdConfigOf(session: Session): ThresholdConfig {
    const base: ThresholdConfig = {
      thresholdTokens: this.config.thresholdTokens.get(),
      thresholdPercent: this.config.thresholdPercent.get(),
      reserveTokens: this.config.reserveTokens.get(),
    }
    const context = session.requestContext()
    if (context === undefined) return base
    const entry = modelThresholdOf(matchModelThreshold(this.config.modelThresholds.get(), `${context.provider}/${context.model}`))
    if (entry === null) return base
    if (entry.kind === 'percent') return { ...base, thresholdTokens: -1, thresholdPercent: entry.percent }
    if (entry.kind === 'base') return { ...base, thresholdTokens: -1, baseWindowTokens: entry.tokens }
    return { ...base, thresholdPercent: -1, thresholdTokens: entry.tokens }
  }

  override async compactNow(
    agent: Agent,
    signal: AbortSignal,
    sourceCommandId?: Parameters<CompactionEngine['compactNow']>[2],
  ): Promise<CompactionResult | null> {
    return this.compactManual(agent, signal, '', sourceCommandId)
  }

  private async compactManual(
    agent: Agent,
    signal: AbortSignal,
    focus: string,
    sourceCommandId?: Parameters<CompactionEngine['compactNow']>[2],
  ): Promise<CompactionResult | null> {
    signal.throwIfAborted()
    try {
      return agent.runMaintenance(async (maintenanceSignal) => {
        const operationSignal = AbortSignal.any([maintenanceSignal, signal])
        try {
          operationSignal.throwIfAborted()
          const header = agent.session.requestHeader()
          const measurement = this.ctx.tokenMeter.measure(agent.session, header)
          const plan = this.plan(agent.session, measurement, this.config.keepRecentTokens.get())
          if (plan === null) return null
          return await this.run(agent, plan, header?.tools, null, operationSignal, sourceCommandId, { focus })
        } catch (error: unknown) {
          if (maintenanceSignal.aborted && operationSignal.reason === maintenanceSignal.reason) {
            throw new ManualCompactionError('cancelled', 'manual compaction was cancelled', { cause: error })
          }
          operationSignal.throwIfAborted()
          throw error
        }
      })
    } catch (error: unknown) {
      throw new ManualCompactionError('busy', 'manual compaction requires an idle agent with no waking queued work', { cause: error })
    }
  }

  /** A delay proven useful only when the agent settles idle above the configured budget. */
  private scheduleIdle(agent: Agent): void {
    if (!this.config.enabled.get() || !this.config.idleEnabled.get()) return
    const session = agent.session
    const header = session.requestHeader()
    if (header === undefined) return
    const measurement = this.ctx.tokenMeter.measure(session, header)
    if (this.branchTokens(session, measurement, header) <= this.config.idleThresholdTokens.get()) return
    const timer = setTimeout(() => {
      this.idleTimers.delete(agent)
      this.idleSessions.delete(session)
      void this.maintain(agent, 'idle', new AbortController().signal).catch((error: unknown) => {
        if (error instanceof ManualCompactionError && error.code === 'busy') return
        this.ctx.logger.warn(`omp-session-tree: idle compaction failed: ${String(error)}`)
      })
    }, Math.max(0, this.config.idleTimeoutSeconds.get() * 1000))
    timer.unref()
    this.idleTimers.set(agent, timer)
    this.idleSessions.set(session, agent)
  }

  private clearIdle(agent: Agent): void {
    const timer = this.idleTimers.get(agent)
    if (timer === undefined) return
    clearTimeout(timer)
    this.idleTimers.delete(agent)
    this.idleSessions.delete(agent.session)
  }

  /** The step `agent/pre-step` is preparing: one past the last opened step in this turn. */
  private nextStepOf(session: Session): number {
    for (let at = session.seq - 1; at >= 0; at -= 1) {
      const event = session.eventAt(at as SessionSeq)
      if (event === undefined) continue
      if (event.type === 'turn/start') return 1
      if (event.type === 'step/start') return event.data.step + 1
    }
    return 1
  }

  private instructionFor(focus: string, previousSummary: string | undefined): string {
    const base = previousSummary === undefined ? COMPACTION_INSTRUCTION : UPDATE_COMPACTION_INSTRUCTION
    const trimmed = focus.trim()
    return trimmed === '' ? base : `${base}\n\nAdditional focus: ${trimmed}`
  }

  /** OMP's summary budget: a fraction of the configured or default reserve, capped at 16384; a positive config replaces history only. */
  private summaryCap(fraction: number, configured: boolean): number {
    const requested = configured ? this.config.summaryMaxTokens.get() : -1
    if (requested > 0) return requested
    const reserve = this.config.reserveTokens.get()
    return Math.min(Math.floor((reserve > 0 ? reserve : DEFAULT_RESERVE_TOKENS) * fraction), SUMMARY_MAX_TOKENS)
  }

  private async summarizeWindowed(
    ctx: Context,
    agent: Agent,
    input: SummarizeInput,
    maxTokens: number,
    signal: AbortSignal,
    previousSummary?: string,
  ): Promise<SummaryCall> {
    const modelCap = agent.session.requestHeader()?.config.maxTokens ?? agent.options.maxTokens
    const cap = modelCap !== undefined && modelCap > 0 ? Math.min(maxTokens, modelCap) : maxTokens
    const contextWindow = agent.session.requestContext()?.contextWindow
    if (contextWindow === undefined) {
      return summarize(ctx, agent, windowInput(input, previousSummary), cap, signal)
    }
    const budget = Math.max(1, Math.floor(contextWindow * 0.8) - cap)
    const prices = input.messages.map(message => ctx.tokenMeter.estimateMessage(message))
    const total = prices.reduce((sum, price) => sum + price, 0)
    if (budget <= 0 || total <= budget) {
      return summarize(ctx, agent, windowInput(input, previousSummary), cap, signal)
    }
    const floor = Math.min(SUMMARY_MAX_TOKENS, Math.max(1024, Math.floor(contextWindow / 8)))
    let carried = previousSummary
    let last: SummaryCall | undefined
    let start = 0
    while (start < input.messages.length) {
      let windowBudget = budget
      let end = start
      let call: SummaryCall | undefined
      for (;;) {
        let packed = start
        let used = 0
        while (packed < input.messages.length && (packed === start || used + (prices[packed] ?? 0) <= windowBudget)) {
          used += prices[packed] ?? 0
          packed += 1
        }
        try {
          call = await summarize(ctx, agent, windowInput(input, carried, input.messages.slice(start, packed)), cap, signal)
          end = packed
          break
        } catch (error: unknown) {
          if (!(error instanceof LlmError) || error.code !== CONTEXT_WINDOW_EXCEEDED_CODE || windowBudget <= floor) throw error
          windowBudget = Math.max(floor, Math.floor(windowBudget / 2))
        }
      }
      if (call === undefined) throw new Error('omp-session-tree: no summarization window was sent')
      last = call
      carried = blocksText(call.summary)
      start = end
    }
    if (last === undefined) throw new Error('omp-session-tree: no summarization window was sent')
    return last
  }

  private treeStateOf(session: Session): TreeState | undefined {
    const service = this.ctx.get('ompSessionTree') as { stateOf(session: Session): TreeState } | undefined
    return service?.stateOf(session)
  }

  private elisionSavings(session: Session): number {
    const state = this.treeStateOf(session)
    return state === undefined ? 0 : elisionsOf(state).reduce((sum, elision) => sum + elision.tokens, 0)
  }

  private elisionMap(session: Session): ReadonlyMap<number, TreeElision> {
    const state = this.treeStateOf(session)
    const map = new Map<number, TreeElision>()
    if (state !== undefined) for (const elision of elisionsOf(state)) map.set(elision.node, elision)
    return map
  }

  /** Plan and write one shake pass; false when nothing met its savings gate. */
  private applyShake(agent: Agent, options: ShakeOptions): boolean {
    const state = this.treeStateOf(agent.session)
    if (state === undefined) return false
    try {
      const plan = planShake(this.ctx, agent.session, state, options)
      if (plan.elisions.length === 0) return false
      for (const elision of plan.elisions) appendPluginRecord(agent.session, 'plugin:omp-tree/elide', elision)
      return true
    } catch (error: unknown) {
      this.ctx.logger.warn(`omp-session-tree: shake failed: ${String(error)}`)
      return false
    }
  }

  /** Retire reads a newer read of the same file made stale; a warm cache only allows cheap suffixes. */
  private applySupersede(agent: Agent): void {
    if (!this.config.supersedeReads.get()) return
    const state = this.treeStateOf(agent.session)
    if (state === undefined) return
    const last = this.lastEventAt.get(agent.session)
    const cold = last !== undefined && Date.now() - last > SUPERSEDE_COLD_CACHE_MS
    try {
      const plan = planSupersede(this.ctx, agent.session, state, {
        suffixBudget: cold ? undefined : SUPERSEDE_CACHE_WARM_SUFFIX_TOKENS,
      })
      for (const elision of plan.elisions) appendPluginRecord(agent.session, 'plugin:omp-tree/elide', elision)
    } catch (error: unknown) {
      this.ctx.logger.warn(`omp-session-tree: supersede prune failed: ${String(error)}`)
    }
  }

  private handleShake(invocation: CommandInvocation): CommandResult {
    const mode = invocation.rawInput.trim()
    if (mode !== '' && mode !== 'elide') return { kind: 'error', text: '/shake supports elide only.' }
    const session = invocation.agent.session
    const state = this.treeStateOf(session)
    if (state === undefined) return { kind: 'error', text: 'session tree is not ready.' }
    try {
      const plan = planShake(this.ctx, session, state, MANUAL_SHAKE)
      if (plan.elisions.length === 0) return { kind: 'success', text: 'Nothing to shake.' }
      for (const elision of plan.elisions) appendPluginRecord(session, 'plugin:omp-tree/elide', elision)
      return { kind: 'success', text: `Shook ${plan.elisions.length} messages (~${plan.tokens} tokens).` }
    } catch (error: unknown) {
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
    }
  }

  private async handleCompact(invocation: CommandInvocation): Promise<CommandResult> {
    return this.compactCommand(invocation, invocation.rawInput.trim())
  }

  private async compactCommand(invocation: CommandInvocation, focus: string): Promise<CommandResult> {
    try {
      const result = await this.compactManual(invocation.agent, invocation.signal, focus, invocation.commandId)
      if (result === null) return { kind: 'success', text: 'No compactable history yet.' }
      return {
        kind: 'success',
        text: `Compacted ${result.shadowedSeqs.length} history items (~${result.shadowedTokenCount} tokens).`,
        sourceEventSeq: result.summarySeq,
      }
    } catch (error: unknown) {
      if (invocation.signal.aborted) return { kind: 'error', text: 'Compaction cancelled.' }
      return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
    }
  }

  override async compactRegion(
    start: SessionSeq,
    end: SessionSeq,
    agent: Agent,
    signal?: AbortSignal,
  ): Promise<CompactionResult> {
    const header = agent.session.requestHeader()
    const nodes = this.planNodes(agent.session, this.ctx.tokenMeter.measure(agent.session, header))
    const from = nodes.findIndex(node => node.seq === start)
    const to = nodes.findIndex(node => node.seq === end)
    if (from < 0 || to < from) throw new Error('omp-session-tree: compaction range is not a surface span')
    const span: Span = {
      start: from,
      end: to,
      cut: to + 1,
      prefixStart: null,
      shadowedTokens: nodes.slice(from, to + 1).reduce((total, node) => total + node.tokens, 0),
    }
    const events = new Map<number, SessionEvent>()
    for (const node of nodes) {
      const event = agent.session.eventAt(node.seq as SessionSeq)
      if (event !== undefined) events.set(node.seq, event)
    }
    return this.run(agent, {
      span, nodes, events,
      previousSummary: this.previousSummaryOf(agent.session, end + 1),
      elisions: this.elisionMap(agent.session),
    }, header?.tools, null, signal ?? new AbortController().signal)
  }

  private plan(session: Session, measurement: TokenMeasurement, retainTokens: number): SpanPlan | null {
    const nodes = this.planNodes(session, measurement)
    const contextWindow = session.requestContext()?.contextWindow
    const retain = contextWindow === undefined || retainTokens <= 0
      ? retainTokens
      : Math.min(retainTokens, this.tailBudgetOf(contextWindow, session))
    const span = selectSpan(nodes, retain)
    if (span === null) return null
    const events = new Map<number, SessionEvent>()
    for (const node of nodes.slice(span.start, span.cut)) {
      const event = session.eventAt(node.seq as SessionSeq)
      if (event !== undefined) events.set(node.seq, event)
    }
    return { span, nodes, events, previousSummary: this.previousSummaryOf(session), elisions: this.elisionMap(session) }
  }

  /** OMP keeps the retained tail inside the recovery band under the trigger; a small window shrinks the tail, not the trigger. */
  private tailBudgetOf(contextWindow: number, session: Session): number {
    const config = this.thresholdConfigOf(session)
    const threshold = resolveThresholdTokens(contextWindow, config)
    const band = Math.floor(threshold * COMPACTION_RECOVERY_BAND)
    const budgetReserve = contextWindow - promptBudgetTokens(contextWindow, config.reserveTokens)
    const reserveFloor = Math.min(budgetReserve, config.reserveTokens > 0 ? config.reserveTokens : DEFAULT_RESERVE_TOKENS)
    return Math.max(1, band > reserveFloor ? band - reserveFloor : Math.floor(band / 2))
  }

  /** OMP's latest compaction on the branch; its summary updates, never re-summarizes from scratch. */
  private previousSummaryOf(session: Session, beforeSeq: number = session.seq): string | undefined {
    const active = new Set<number>()
    for (const seq of session.surface.nodes) {
      const event = session.eventAt(seq)
      if (event?.type !== 'user/message') continue
      for (const source of event.sourceEventSeqs ?? []) {
        const sourceEvent = session.eventAt(source)
        if (sourceEvent?.type === 'compaction/summary') active.add(source)
      }
    }
    for (let at = beforeSeq - 1; at >= 0; at -= 1) {
      const event = session.eventAt(at as SessionSeq)
      if (event?.type !== 'compaction/summary' || !active.has(at)) continue
      const text = blocksText(event.data.summary)
      if (text !== '') return text
    }
    return undefined
  }

  /** Provider-accurate pressure on a linear surface; per-node repricing once the branch diverges. */
  private branchTokens(session: Session, measurement: TokenMeasurement, header: EpochHeader | undefined): number {
    const nodes = session.surface.nodes
    const savings = this.elisionSavings(session)
    const linear = nodes.length === measurement.nodes.length && nodes.every((seq, index) => seq === measurement.nodes[index]?.seq)
    if (linear) return Math.max(0, measurement.totalTokens - savings)
    const prices = new Map(measurement.nodes.map(node => [node.seq, node.tokens]))
    let total = estimateToolsTokens(header)
    for (const seq of nodes) total += this.priceOf(session, seq, prices)
    return Math.max(0, total - savings)
  }

  private priceOf(session: Session, seq: SessionSeq, prices: ReadonlyMap<number, number>): number {
    const priced = prices.get(seq)
    if (priced !== undefined) return priced
    const event = session.eventAt(seq)
    const message = event === undefined ? null : session.deriveEventMessage(event)
    return message === null ? 0 : this.ctx.tokenMeter.estimateMessage(message)
  }

  private planNodes(session: Session, measurement: TokenMeasurement): readonly SpanNode[] {
    const prices = new Map(measurement.nodes.map(node => [node.seq, node.tokens]))
    const nodes: SpanNode[] = []
    for (const seq of session.surface.nodes) {
      const event = session.eventAt(seq)
      if (event === undefined) continue
      const kind = spanKindOf(event)
      if (kind === null) continue
      const calls = factsOf(event).type === 'assistant/message'
        ? asMessage(event)?.content.filter(block => block.type === 'tool-call').length ?? 0
        : 0
      nodes.push({
        seq,
        tokens: this.priceOf(session, seq, prices),
        kind,
        turnStart: kind === 'user' && !injectedOf(event),
        opens: calls,
        closes: kind === 'tool' ? 1 : 0,
      })
    }
    return nodes
  }

  private async run(
    agent: Agent,
    plan: SpanPlan,
    tools: readonly ToolSchema[] | undefined,
    turn: number | null,
    signal: AbortSignal,
    sourceCommandId?: Parameters<CompactionEngine['compactNow']>[2],
    options: { focus?: string } = {},
  ): Promise<CompactionResult> {
    const session = agent.session
    const { span, events } = plan
    const spanNodes = plan.nodes.slice(span.start, span.cut)
    const shadowedSeqs = spanNodes.map(node => node.seq as SessionSeq)
    const compactionId = brandString<CompactionId>(randomUUID())
    const lifecycle = { compactionId, ...sourceCommandId === undefined ? {} : { sourceCommandId }, turn }
    const startEvent = session.append('compaction/start', lifecycle)
    try {
      const prefixStart = span.prefixStart === span.start ? null : span.prefixStart
      const opSignal = signal
      const headSeq = session.surface.nodes[0]
      const head = headSeq === undefined ? undefined : session.eventAt(headSeq)
      const system = head?.type === 'system/message' ? session.deriveEventMessage(head) : null
      const history = messagesOf(session, plan, span.start, prefixStart ?? span.cut, events)
      const historyMessages = system === null ? history : [system, ...history]
      const instruction = this.instructionFor(options.focus ?? '', plan.previousSummary)
      const call = await this.summarizeWindowed(this.ctx, agent, {
        messages: historyMessages,
        ...tools === undefined ? {} : { tools },
        instruction,
      }, this.summaryCap(0.8, true), opSignal, plan.previousSummary)
      let summary: readonly ContentBlock[] = call.summary
      if (prefixStart !== null) {
        const prefixMessages = messagesOf(session, plan, prefixStart, span.cut, events)
        const prefix = await this.summarizeWindowed(this.ctx, agent, {
          messages: prefixMessages,
          ...tools === undefined ? {} : { tools },
          instruction: TURN_PREFIX_INSTRUCTION,
        }, this.summaryCap(0.5, false), opSignal)
        summary = mergeSplit(call, prefix)
      }
      opSignal.throwIfAborted()
      const summaryText = blocksText(summary)
      const spanEvents = spanNodes.flatMap((node) => {
        const event = events.get(node.seq)
        return event === undefined ? [] : [event]
      })
      const files = filesBlock(mergeFiles(
        filesOf(spanEvents),
        mergeFiles(filesFromSummary(plan.previousSummary), filesFromEvents(spanEvents)),
      ))
      summary = withoutFilesBlock(summary)
      if (files !== '') summary = [...summary, { type: 'text', text: files }]
      const surface = session.surface.nodes.filter((seq) => {
        const event = session.eventAt(seq)
        return event !== undefined && spanKindOf(event) !== null
      })
      if (shadowedSeqs.some((seq, index) => surface[span.start + index] !== seq)) {
        throw new Error('omp-session-tree: branch changed during compaction')
      }
      const checkpoint = createUserMessage({
        content: frameSummary(summary),
        source: compactCheckpointSource(compactionId, sourceCommandId),
      })
      const framed = this.ctx.tokenMeter.estimateMessage(checkpoint)
      if (framed >= span.shadowedTokens) {
        throw new Error(`omp-session-tree: summary is not smaller than the shadowed content (${framed} >= ${span.shadowedTokens})`)
      }
      const summaryEvent = session.append('compaction/summary', {
        compactionId,
        ...sourceCommandId === undefined ? {} : { sourceCommandId },
        summary: [...summary],
        rawOutput: [...call.rawOutput],
        llmStreamCall: true,
        shadowedRange: { start: shadowedSeqs[0] as SessionSeq, end: shadowedSeqs[shadowedSeqs.length - 1] as SessionSeq },
        shadowedSeqs: [...shadowedSeqs],
        shadowedTokenCount: span.shadowedTokens,
        provider: call.provider,
        model: call.model,
        maxTokens: call.maxTokens,
        ...call.usage === undefined ? {} : { usage: call.usage },
      })
      const messageEvent = session.append('user/message', checkpoint, {
        surfaceOp: 'append',
        sourceEventSeqs: [startEvent.seq, summaryEvent.seq, ...shadowedSeqs],
      })
      appendPluginRecord(session, 'plugin:omp-tree/shadow', {
        kind: 'compaction',
        shadowed: [...shadowedSeqs],
        atSeq: messageEvent.seq,
        tokens: span.shadowedTokens,
      })
      const endEvent = session.append('compaction/end', lifecycle)
      if (this.config.shortSummary.get()) {
        try {
          const kept: Message[] = []
          for (const node of plan.nodes.slice(span.cut)) {
            const event = session.eventAt(node.seq as SessionSeq)
            if (event === undefined || isCompactionCheckpoint(event)) continue
            const message = session.deriveEventMessage(event)
            if (message !== null) {
              const elision = plan.elisions.get(node.seq)
              kept.push(elision === undefined ? message : elideMessage(message, elision))
            }
          }
          const short = await summarize(this.ctx, agent, windowInput({
            messages: kept,
            instruction: SHORT_SUMMARY_INSTRUCTION,
          }, summaryText === '' ? undefined : summaryText), SHORT_SUMMARY_MAX_TOKENS, signal)
          const text = blocksText(short.summary)
          if (text !== '') appendPluginRecord(session, 'plugin:omp-tree/short-summary', { summary: summaryEvent.seq, text })
        } catch (error: unknown) {
          if (!signal.aborted) this.ctx.logger.warn(`omp-session-tree: short summary failed: ${String(error)}`)
        }
      }
      return {
        ...lifecycle,
        startSeq: startEvent.seq,
        summarySeq: summaryEvent.seq,
        endSeq: endEvent.seq,
        summary: [...summary],
        shadowedRange: { start: shadowedSeqs[0] as SessionSeq, end: shadowedSeqs[shadowedSeqs.length - 1] as SessionSeq },
        shadowedSeqs: [...shadowedSeqs],
        shadowedTokenCount: span.shadowedTokens,
      }
    } catch (error: unknown) {
      try {
        session.append('compaction/end', { ...lifecycle, error: errorChain(error) })
      } catch {}
      throw error
    }
  }
}

/** A prior summary is passed as `<previous-summary>`, never replayed as a normal user message. */
function isCompactionCheckpoint(event: SessionEvent): boolean {
  if (event.type !== 'user/message') return false
  const data: unknown = event.data
  if (typeof data !== 'object' || data === null || !('source' in data)) return false
  const source: unknown = data.source
  if (typeof source !== 'object' || source === null || !('kind' in source)) return false
  return source.kind === 'compact-checkpoint'
}

/** Messages for one node range in surface order; events that project to nothing are dropped. */
function messagesOf(
  session: Session,
  plan: SpanPlan,
  from: number,
  to: number,
  events: ReadonlyMap<number, SessionEvent>,
): Message[] {
  const messages: Message[] = []
  for (const node of plan.nodes.slice(from, to)) {
    const event = events.get(node.seq)
    if (event === undefined || isCompactionCheckpoint(event)) continue
    const message = session.deriveEventMessage(event)
    if (message !== null) {
      const elision = plan.elisions.get(node.seq)
      messages.push(elision === undefined ? message : elideMessage(message, elision))
    }
  }
  return messages
}

function mergeSplit(history: SummaryCall, prefix: SummaryCall): readonly ContentBlock[] {
  const separator = '\n\n---\n\n**Turn Context (split turn):**\n\n'
  const head = history.summary.filter(block => block.type === 'text').map(block => block.text).join('')
  const tail = prefix.summary.filter(block => block.type === 'text').map(block => block.text).join('')
  return [{ type: 'text', text: `${head}${separator}${tail}` }]
}

function asMessage(event: SessionEvent): { content: readonly { type: string }[] } | undefined {
  const data: unknown = factsOf(event).data
  if (typeof data !== 'object' || data === null || !('message' in data)) return undefined
  const message: unknown = data.message
  if (typeof message !== 'object' || message === null || !('content' in message)) return undefined
  const content = message.content
  return Array.isArray(content) ? { content: content as readonly { type: string }[] } : undefined
}

/** The four kinds a compaction span may contain; bookkeeping and injected entries are not span nodes. */
function spanKindOf(event: SessionEvent): SpanKind | null {
  const kind = kindOf(event)
  return kind === 'user' || kind === 'assistant' || kind === 'tool' || kind === 'compaction' ? kind : null
}

function blocksText(blocks: readonly ContentBlock[]): string {
  return blocks
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('')
}

function withPreviousSummary(instruction: string, previousSummary: string | undefined): string {
  return previousSummary === undefined || previousSummary === ''
    ? instruction
    : `<previous-summary>\n${previousSummary}\n</previous-summary>\n\n${instruction}`
}

function windowInput(
  input: SummarizeInput,
  previousSummary: string | undefined,
  messages: readonly Message[] = input.messages,
): SummarizeInput {
  return {
    messages,
    ...input.tools === undefined ? {} : { tools: input.tools },
    instruction: withPreviousSummary(input.instruction, previousSummary),
  }
}

/** The turn number of the open turn, or null between turns. */
function openTurnOf(session: Session): number | null {
  for (let at = session.seq - 1; at >= 0; at -= 1) {
    const event = session.eventAt(at as SessionSeq)
    if (event === undefined) continue
    if (event.type === 'turn/end') return null
    if (event.type === 'turn/start') return event.data.turn
  }
  return null
}
