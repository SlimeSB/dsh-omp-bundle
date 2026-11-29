import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { BlockAssembler, LlmError } from '@deepseek-ai/dsh-llm'
import type {
  ContentBlock, FinishReason, GenerateOptions, Message, RequestMessage, TokenUsage, ToolSchema,
} from '@deepseek-ai/dsh-llm'
import { deepFreeze } from '@deepseek-ai/dsh-util-values'

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap {
    compaction: true
  }
}

export interface SummaryCall {
  readonly summary: readonly ContentBlock[]
  readonly rawOutput: readonly ContentBlock[]
  readonly provider: string
  readonly model: string
  readonly maxTokens: number
  readonly usage?: TokenUsage
}

export interface SummarizeInput {
  readonly messages: readonly Message[]
  readonly tools?: readonly ToolSchema[]
  readonly instruction: string
}

/** One one-shot summarization call whose prefix replays the conversation for cache reuse. */
export async function summarize(
  ctx: Context,
  agent: Agent,
  input: SummarizeInput,
  maxTokens: number,
  signal?: AbortSignal,
): Promise<SummaryCall> {
  const route = agent.session.requestHeader()?.config
  const provider = route?.provider ?? agent.options.provider
  const model = route?.model ?? agent.options.model
  if (provider === undefined || model === undefined) {
    throw new Error('omp-session-tree: no provider/model available for summarization')
  }

  const assembler = new BlockAssembler()
  const messages: RequestMessage[] = [
    ...input.messages,
    deepFreeze({ role: 'user', content: [{ type: 'text', text: input.instruction }] }),
  ]
  const options: GenerateOptions = {
    provider,
    model,
    messages,
    toolHistory: agent.session.toolHistory(),
    ...input.tools === undefined ? {} : { tools: [...input.tools] },
    maxTokens,
    sessionId: agent.session.id,
    purpose: 'compaction',
    ...signal === undefined ? {} : { signal },
  }
  for await (const chunk of ctx.llm.stream(options)) assembler.push(chunk)
  const failure = finishError(assembler.finish)
  if (failure !== undefined) throw failure

  const rawOutput = assembler.blocks()
  const summary = rawOutput.filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
  if (!summary.some(block => block.text.trim().length > 0)) {
    throw new Error('omp-session-tree: summarization produced no text summary content')
  }
  return {
    summary,
    rawOutput,
    provider,
    model,
    maxTokens,
    ...assembler.usage === undefined ? {} : { usage: assembler.usage },
  }
}

function finishError(finish: FinishReason): Error | undefined {
  switch (finish.kind) {
    case 'error':
    case 'aborted':
      return LlmError.fromFailure(finish.failure)
    case 'max-tokens': {
      const error = new Error('omp-session-tree: summarization truncated at the token cap') as Error & { code?: string }
      error.code = 'MAX_TOKENS'
      return error
    }
    default:
      return undefined
  }
}
