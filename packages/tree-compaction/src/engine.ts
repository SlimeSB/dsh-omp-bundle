import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  CompactionEngine, ManualCompactionError, compactCheckpointSource,
} from '@deepseek-ai/dsh-compaction'
import type { CompactionId, CompactionResult, CompactionTrigger } from '@deepseek-ai/dsh-compaction'
import { CONTEXT_WINDOW_EXCEEDED_CODE, createUserMessage, errorChain } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, Message, ToolSchema } from '@deepseek-ai/dsh-llm'
import { appendPluginRecord } from '@deepseek-ai/dsh-session'
import type { EpochHeader, Session, SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-token-meter'
import type { TokenMeasurement } from '@deepseek-ai/dsh-token-meter'
import { estimateToolsTokens } from '@deepseek-ai/dsh-token-meter/estimate'
import { COMPACTION_INSTRUCTION, TURN_PREFIX_INSTRUCTION, frameSummary } from '@dsh-omp/tree-core'
import { summarize } from '@dsh-omp/tree-core/host'
import type { SummaryCall } from '@dsh-omp/tree-core/host'
import { factsOf, injectedOf, kindOf, selectSpan } from '@dsh-omp/tree-core'
import type { Span, SpanNode } from '@dsh-omp/tree-core'

const RETAIN_TOKENS = 20_000
const THRESHOLD_RATIO = 0.8
const SUMMARY_MAX_TOKENS = 16_384
const MAX_OVERFLOW_RETRIES = 1

interface SpanPlan {
  readonly span: Span
  readonly nodes: readonly SpanNode[]
  readonly events: ReadonlyMap<number, SessionEvent>
}

/** Pressure and overflow compaction over the branch view, writing summaries as shadow records. */
export class TreeCompactionEngine extends CompactionEngine {
  static inject = ['tokenMeter', 'ompSessionTree', 'llm']

  private readonly overflowRetries = new WeakMap<Agent, number>()
  private readonly overflowAgents = new WeakMap<Session, Agent>()

  constructor(ctx: Context) {
    super(ctx)
    ctx.on('agent/status', ({ agent, status }) => {
      if (status === 'idle') this.overflowRetries.delete(agent)
    })
    ctx.on('session/event', (session, event) => {
      if (event.type !== 'assistant/message') return
      const agent = this.overflowAgents.get(session)
      if (agent !== undefined) this.overflowRetries.delete(agent)
    })
    ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
      if (signal.aborted) return next()
      try {
        await this.compactIfNeeded(agent, 'pressure', signal)
      } catch (error: unknown) {
        this.ctx.logger.warn(`omp-session-tree: step compaction failed: ${String(error)}`)
      }
      return next()
    })
    ctx.on('agent/request-error', async ({ agent, failure, signal }, next) => {
      if (failure.code !== CONTEXT_WINDOW_EXCEEDED_CODE || signal.aborted) return next()
      this.overflowAgents.set(agent.session, agent)
      const retries = this.overflowRetries.get(agent) ?? 0
      if (retries >= MAX_OVERFLOW_RETRIES) return next()
      try {
        const result = await this.compactIfNeeded(agent, 'context-overflow', signal)
        if (!signal.aborted && result !== null) {
          this.overflowRetries.set(agent, retries + 1)
          return { kind: 'retry' }
        }
      } catch (error: unknown) {
        this.ctx.logger.warn(`omp-session-tree: overflow compaction failed: ${String(error)}`)
      }
      return next()
    })
  }

  override async compactIfNeeded(
    agent: Agent,
    trigger: CompactionTrigger,
    signal: AbortSignal,
  ): Promise<CompactionResult | null> {
    const header = agent.session.requestHeader()
    if (header === undefined) return null
    const measurement = this.ctx.tokenMeter.measure(agent.session, header)
    if (trigger === 'pressure') {
      const contextWindow = agent.session.requestContext()?.contextWindow
      if (contextWindow === undefined) return null
      if (this.branchTokens(agent.session, measurement, header) < contextWindow * THRESHOLD_RATIO) return null
    }
    const plan = this.plan(agent.session, measurement, trigger === 'context-overflow' ? 0 : RETAIN_TOKENS)
    if (plan === null) return null
    return this.run(agent, plan, header.tools, openTurnOf(agent.session), signal)
  }

  override async compactNow(
    agent: Agent,
    signal: AbortSignal,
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
          const plan = this.plan(agent.session, measurement, RETAIN_TOKENS)
          if (plan === null) return null
          return await this.run(agent, plan, header?.tools, null, operationSignal, sourceCommandId)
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
    return this.run(agent, { span, nodes, events }, header?.tools, null, signal ?? new AbortController().signal)
  }

  private plan(session: Session, measurement: TokenMeasurement, retainTokens: number): SpanPlan | null {
    const nodes = this.planNodes(session, measurement)
    const span = selectSpan(nodes, retainTokens)
    if (span === null) return null
    const events = new Map<number, SessionEvent>()
    for (const node of nodes.slice(span.start, span.cut)) {
      const event = session.eventAt(node.seq as SessionSeq)
      if (event !== undefined) events.set(node.seq, event)
    }
    return { span, nodes, events }
  }

  /** Provider-accurate pressure on a linear surface; per-node repricing once the branch diverges. */
  private branchTokens(session: Session, measurement: TokenMeasurement, header: EpochHeader | undefined): number {
    const nodes = session.surface.nodes
    const linear = nodes.length === measurement.nodes.length && nodes.every((seq, index) => seq === measurement.nodes[index]?.seq)
    if (linear) return measurement.totalTokens
    const prices = new Map(measurement.nodes.map(node => [node.seq, node.tokens]))
    let total = estimateToolsTokens(header)
    for (const seq of nodes) total += this.priceOf(session, seq, prices)
    return total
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
      if (factsOf(event).type === 'system/message') continue
      const kind = kindOf(event)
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
  ): Promise<CompactionResult> {
    const session = agent.session
    const { span, events } = plan
    const shadowedSeqs = plan.nodes.slice(span.start, span.cut).map(node => node.seq as SessionSeq)
    const compactionId = brandString<CompactionId>(randomUUID())
    const lifecycle = { compactionId, ...sourceCommandId === undefined ? {} : { sourceCommandId }, turn }
    const startEvent = session.append('compaction/start', lifecycle)
    try {
      const prefixStart = span.prefixStart === span.start ? null : span.prefixStart
      const headSeq = session.surface.nodes[0]
      const head = headSeq === undefined ? undefined : session.eventAt(headSeq)
      const system = head?.type === 'system/message' ? session.deriveEventMessage(head) : null
      const history = messagesOf(session, plan, span.start, prefixStart ?? span.cut, events)
      const call = await summarize(this.ctx, agent, {
        messages: system === null ? history : [system, ...history],
        ...tools === undefined ? {} : { tools },
        instruction: COMPACTION_INSTRUCTION,
      }, SUMMARY_MAX_TOKENS, signal)
      let summary: readonly ContentBlock[] = call.summary
      if (prefixStart !== null) {
        const prefixMessages = messagesOf(session, plan, prefixStart, span.cut, events)
        const prefix = await summarize(this.ctx, agent, {
          messages: prefixMessages,
          ...tools === undefined ? {} : { tools },
          instruction: TURN_PREFIX_INSTRUCTION,
        }, SUMMARY_MAX_TOKENS, signal)
        summary = mergeSplit(call, prefix)
      }
      signal.throwIfAborted()
      const surface = session.surface.nodes.filter((seq) => {
        const event = session.eventAt(seq)
        return event !== undefined && kindOf(event) !== null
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
    if (event === undefined) continue
    const message = session.deriveEventMessage(event)
    if (message !== null) messages.push(message)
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
