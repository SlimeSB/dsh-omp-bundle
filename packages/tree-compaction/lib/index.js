var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// packages/tree-compaction/src/engine.ts
import { randomUUID } from "node:crypto";
import { brandString } from "@deepseek-ai/dsh-brand";
import {
  CompactionEngine,
  ManualCompactionError,
  compactCheckpointSource
} from "@deepseek-ai/dsh-compaction";
import { CONTEXT_WINDOW_EXCEEDED_CODE, createUserMessage, errorChain } from "@deepseek-ai/dsh-llm";
import { appendPluginRecord } from "@deepseek-ai/dsh-session";
import { estimateToolsTokens } from "@deepseek-ai/dsh-token-meter/estimate";

// packages/tree-core/src/tree.ts
var OPEN_END = Number.MAX_SAFE_INTEGER;
function factsOf(event) {
  return event;
}
__name(factsOf, "factsOf");
function asRecord(value) {
  return typeof value === "object" && value !== null ? value : void 0;
}
__name(asRecord, "asRecord");
function kindOf(event) {
  switch (factsOf(event).type) {
    case "user/message":
      return "user";
    case "assistant/message":
      return "assistant";
    case "tool/result":
      return "tool";
    case "compaction/summary":
      return "compaction";
    default:
      return null;
  }
}
__name(kindOf, "kindOf");
var REAL_SOURCES = /* @__PURE__ */ new Set(["user", "retry", "command"]);
function sourceOf(event) {
  if (kindOf(event) !== "user") return null;
  const kind = asRecord(asRecord(factsOf(event).data)?.["source"])?.["kind"];
  return typeof kind === "string" && !REAL_SOURCES.has(kind) ? kind : null;
}
__name(sourceOf, "sourceOf");
function injectedOf(event) {
  return sourceOf(event) !== null;
}
__name(injectedOf, "injectedOf");

// packages/tree-core/src/select.ts
function selectSpan(nodes, retainTokens) {
  if (nodes.length === 0) return null;
  const total = nodes.reduce((sum, node) => sum + node.tokens, 0);
  if (total <= retainTokens) return null;
  const start = 0;
  const balanceBefore = [0];
  for (const node of nodes) {
    balanceBefore.push((balanceBefore[balanceBefore.length - 1] ?? 0) + node.opens - node.closes);
  }
  let cut = nodes.length;
  let accumulated = 0;
  for (let index = nodes.length - 1; index > start; index -= 1) {
    const node = nodes[index];
    if (node === void 0) continue;
    accumulated += node.tokens;
    cut = index;
    if (accumulated >= retainTokens) break;
  }
  while (cut > start) {
    const node = nodes[cut];
    if (node !== void 0 && node.kind !== "tool" && balanceBefore[cut] === 0) break;
    cut -= 1;
  }
  if (cut <= start) return null;
  const shadowedTokens = nodes.slice(start, cut).reduce((total2, node) => total2 + node.tokens, 0);
  return {
    start,
    end: cut - 1,
    cut,
    prefixStart: nodes[cut]?.turnStart === true ? null : lastTurnStart(nodes, start, cut),
    shadowedTokens
  };
}
__name(selectSpan, "selectSpan");
function lastTurnStart(nodes, start, cut) {
  for (let index = cut - 1; index >= start; index -= 1) {
    if (nodes[index]?.turnStart === true) return index;
  }
  return null;
}
__name(lastTurnStart, "lastTurnStart");

// packages/tree-core/src/prompt.ts
var OPEN_TAG = "<compacted-summary>";
var CLOSE_TAG = "</compacted-summary>";
var COMPACTION_INSTRUCTION = [
  "You are now acting as a compaction engine for this AI coding assistant. Condense the conversation ABOVE into a structured checkpoint that lets another model resume the work with no loss of essential context.",
  "",
  'Output EXACTLY the Markdown structure below: keep every section, in order. Write "(none)" for an empty section \u2014 never drop a section.',
  "",
  "## Goal",
  "- [the user goals; list each distinct task]",
  "",
  "## Constraints & Preferences",
  "- [requirements, conventions, and corrections the user stated]",
  "",
  "## Progress",
  "### Done",
  "- [completed work]",
  "### In Progress",
  "- [work underway at this checkpoint]",
  "### Blocked",
  "- [what is blocked and why]",
  "",
  "## Key Decisions",
  "- [decision: rationale]",
  "",
  "## Next Steps",
  "1. [ordered next actions]",
  "",
  "## Critical Context",
  "- [paths, identifiers, error strings, numeric values, open questions]",
  "",
  "## Additional Notes",
  "- [anything else that must survive]",
  "",
  "Rules:",
  "- If the conversation ends with an unanswered question or a request awaiting the user, preserve that exact request.",
  "- Preserve exact file paths, commands, error strings, identifiers, and numbers.",
  "- Do NOT mention this summarization request.",
  `- If the conversation already contains a ${OPEN_TAG} block, treat it as a PRIOR checkpoint: keep still-true facts, drop stale ones, merge newer information into one summary.`,
  "- Output only the checkpoint text; call no tools."
].join("\n");
var TURN_PREFIX_INSTRUCTION = [
  "Condense ONLY the partial turn above into a few terse bullets so another model can continue it.",
  "Preserve exact file paths, commands, error strings, identifiers, and numbers. Output only the bullets."
].join("\n");
var CHECKPOINT_PREAMBLE = "This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.";
function frameSummary(summary) {
  return [
    { type: "text", text: `${CHECKPOINT_PREAMBLE}

${OPEN_TAG}` },
    ...summary,
    { type: "text", text: CLOSE_TAG }
  ];
}
__name(frameSummary, "frameSummary");

// packages/tree-core/src/summarize.ts
import { BlockAssembler, LlmError } from "@deepseek-ai/dsh-llm";
import { deepFreeze } from "@deepseek-ai/dsh-util-values";
async function summarize(ctx, agent, input, maxTokens, signal) {
  const route = agent.session.requestHeader()?.config;
  const provider = route?.provider ?? agent.options.provider;
  const model = route?.model ?? agent.options.model;
  if (provider === void 0 || model === void 0) {
    throw new Error("omp-session-tree: no provider/model available for summarization");
  }
  const assembler = new BlockAssembler();
  const messages = [
    ...input.messages,
    deepFreeze({ role: "user", content: [{ type: "text", text: input.instruction }] })
  ];
  const options = {
    provider,
    model,
    messages,
    toolHistory: agent.session.toolHistory(),
    ...input.tools === void 0 ? {} : { tools: [...input.tools] },
    maxTokens,
    sessionId: agent.session.id,
    purpose: "compaction",
    ...signal === void 0 ? {} : { signal }
  };
  for await (const chunk of ctx.llm.stream(options)) assembler.push(chunk);
  const failure = finishError(assembler.finish);
  if (failure !== void 0) throw failure;
  const rawOutput = assembler.blocks();
  const summary = rawOutput.filter((block) => block.type === "text");
  if (!summary.some((block) => block.text.trim().length > 0)) {
    throw new Error("omp-session-tree: summarization produced no text summary content");
  }
  return {
    summary,
    rawOutput,
    provider,
    model,
    maxTokens,
    ...assembler.usage === void 0 ? {} : { usage: assembler.usage }
  };
}
__name(summarize, "summarize");
function finishError(finish) {
  switch (finish.kind) {
    case "error":
    case "aborted":
      return LlmError.fromFailure(finish.failure);
    case "max-tokens": {
      const error = new Error("omp-session-tree: summarization truncated at the token cap");
      error.code = "MAX_TOKENS";
      return error;
    }
    default:
      return void 0;
  }
}
__name(finishError, "finishError");

// packages/tree-compaction/src/engine.ts
var RETAIN_TOKENS = 2e4;
var THRESHOLD_RATIO = 0.8;
var SUMMARY_MAX_TOKENS = 16384;
var MAX_OVERFLOW_RETRIES = 1;
var TreeCompactionEngine = class extends CompactionEngine {
  static {
    __name(this, "TreeCompactionEngine");
  }
  static inject = ["tokenMeter", "ompSessionTree", "llm"];
  overflowRetries = /* @__PURE__ */ new WeakMap();
  overflowAgents = /* @__PURE__ */ new WeakMap();
  constructor(ctx) {
    super(ctx);
    ctx.on("agent/status", ({ agent, status }) => {
      if (status === "idle") this.overflowRetries.delete(agent);
    });
    ctx.on("session/event", (session, event) => {
      if (event.type !== "assistant/message") return;
      const agent = this.overflowAgents.get(session);
      if (agent !== void 0) this.overflowRetries.delete(agent);
    });
    ctx.on("agent/pre-step", async ({ agent, signal }, next) => {
      if (signal.aborted) return next();
      try {
        await this.compactIfNeeded(agent, "pressure", signal);
      } catch (error) {
        this.ctx.logger.warn(`omp-session-tree: step compaction failed: ${String(error)}`);
      }
      return next();
    });
    ctx.on("agent/request-error", async ({ agent, failure, signal }, next) => {
      if (failure.code !== CONTEXT_WINDOW_EXCEEDED_CODE || signal.aborted) return next();
      this.overflowAgents.set(agent.session, agent);
      const retries = this.overflowRetries.get(agent) ?? 0;
      if (retries >= MAX_OVERFLOW_RETRIES) return next();
      try {
        const result = await this.compactIfNeeded(agent, "context-overflow", signal);
        if (!signal.aborted && result !== null) {
          this.overflowRetries.set(agent, retries + 1);
          return { kind: "retry" };
        }
      } catch (error) {
        this.ctx.logger.warn(`omp-session-tree: overflow compaction failed: ${String(error)}`);
      }
      return next();
    });
  }
  async compactIfNeeded(agent, trigger, signal) {
    const header = agent.session.requestHeader();
    if (header === void 0) return null;
    const measurement = this.ctx.tokenMeter.measure(agent.session, header);
    if (trigger === "pressure") {
      const contextWindow = agent.session.requestContext()?.contextWindow;
      if (contextWindow === void 0) return null;
      if (this.branchTokens(agent.session, measurement, header) < contextWindow * THRESHOLD_RATIO) return null;
    }
    const plan = this.plan(agent.session, measurement, trigger === "context-overflow" ? 0 : RETAIN_TOKENS);
    if (plan === null) return null;
    return this.run(agent, plan, header.tools, openTurnOf(agent.session), signal);
  }
  async compactNow(agent, signal, sourceCommandId) {
    signal.throwIfAborted();
    try {
      return agent.runMaintenance(async (maintenanceSignal) => {
        const operationSignal = AbortSignal.any([maintenanceSignal, signal]);
        try {
          operationSignal.throwIfAborted();
          const header = agent.session.requestHeader();
          const measurement = this.ctx.tokenMeter.measure(agent.session, header);
          const plan = this.plan(agent.session, measurement, RETAIN_TOKENS);
          if (plan === null) return null;
          return await this.run(agent, plan, header?.tools, null, operationSignal, sourceCommandId);
        } catch (error) {
          if (maintenanceSignal.aborted && operationSignal.reason === maintenanceSignal.reason) {
            throw new ManualCompactionError("cancelled", "manual compaction was cancelled", { cause: error });
          }
          operationSignal.throwIfAborted();
          throw error;
        }
      });
    } catch (error) {
      throw new ManualCompactionError("busy", "manual compaction requires an idle agent with no waking queued work", { cause: error });
    }
  }
  async compactRegion(start, end, agent, signal) {
    const header = agent.session.requestHeader();
    const nodes = this.planNodes(agent.session, this.ctx.tokenMeter.measure(agent.session, header));
    const from = nodes.findIndex((node) => node.seq === start);
    const to = nodes.findIndex((node) => node.seq === end);
    if (from < 0 || to < from) throw new Error("omp-session-tree: compaction range is not a surface span");
    const span = {
      start: from,
      end: to,
      cut: to + 1,
      prefixStart: null,
      shadowedTokens: nodes.slice(from, to + 1).reduce((total, node) => total + node.tokens, 0)
    };
    const events = /* @__PURE__ */ new Map();
    for (const node of nodes) {
      const event = agent.session.eventAt(node.seq);
      if (event !== void 0) events.set(node.seq, event);
    }
    return this.run(agent, { span, nodes, events }, header?.tools, null, signal ?? new AbortController().signal);
  }
  plan(session, measurement, retainTokens) {
    const nodes = this.planNodes(session, measurement);
    const span = selectSpan(nodes, retainTokens);
    if (span === null) return null;
    const events = /* @__PURE__ */ new Map();
    for (const node of nodes.slice(span.start, span.cut)) {
      const event = session.eventAt(node.seq);
      if (event !== void 0) events.set(node.seq, event);
    }
    return { span, nodes, events };
  }
  /** Provider-accurate pressure on a linear surface; per-node repricing once the branch diverges. */
  branchTokens(session, measurement, header) {
    const nodes = session.surface.nodes;
    const linear = nodes.length === measurement.nodes.length && nodes.every((seq, index) => seq === measurement.nodes[index]?.seq);
    if (linear) return measurement.totalTokens;
    const prices = new Map(measurement.nodes.map((node) => [node.seq, node.tokens]));
    let total = estimateToolsTokens(header);
    for (const seq of nodes) total += this.priceOf(session, seq, prices);
    return total;
  }
  priceOf(session, seq, prices) {
    const priced = prices.get(seq);
    if (priced !== void 0) return priced;
    const event = session.eventAt(seq);
    const message = event === void 0 ? null : session.deriveEventMessage(event);
    return message === null ? 0 : this.ctx.tokenMeter.estimateMessage(message);
  }
  planNodes(session, measurement) {
    const prices = new Map(measurement.nodes.map((node) => [node.seq, node.tokens]));
    const nodes = [];
    for (const seq of session.surface.nodes) {
      const event = session.eventAt(seq);
      if (event === void 0) continue;
      if (factsOf(event).type === "system/message") continue;
      const kind = kindOf(event);
      if (kind === null) continue;
      const calls = factsOf(event).type === "assistant/message" ? asMessage(event)?.content.filter((block) => block.type === "tool-call").length ?? 0 : 0;
      nodes.push({
        seq,
        tokens: this.priceOf(session, seq, prices),
        kind,
        turnStart: kind === "user" && !injectedOf(event),
        opens: calls,
        closes: kind === "tool" ? 1 : 0
      });
    }
    return nodes;
  }
  async run(agent, plan, tools, turn, signal, sourceCommandId) {
    const session = agent.session;
    const { span, events } = plan;
    const shadowedSeqs = plan.nodes.slice(span.start, span.cut).map((node) => node.seq);
    const compactionId = brandString(randomUUID());
    const lifecycle = { compactionId, ...sourceCommandId === void 0 ? {} : { sourceCommandId }, turn };
    const startEvent = session.append("compaction/start", lifecycle);
    try {
      const prefixStart = span.prefixStart === span.start ? null : span.prefixStart;
      const headSeq = session.surface.nodes[0];
      const head = headSeq === void 0 ? void 0 : session.eventAt(headSeq);
      const system = head?.type === "system/message" ? session.deriveEventMessage(head) : null;
      const history = messagesOf(session, plan, span.start, prefixStart ?? span.cut, events);
      const call = await summarize(this.ctx, agent, {
        messages: system === null ? history : [system, ...history],
        ...tools === void 0 ? {} : { tools },
        instruction: COMPACTION_INSTRUCTION
      }, SUMMARY_MAX_TOKENS, signal);
      let summary = call.summary;
      if (prefixStart !== null) {
        const prefixMessages = messagesOf(session, plan, prefixStart, span.cut, events);
        const prefix = await summarize(this.ctx, agent, {
          messages: prefixMessages,
          ...tools === void 0 ? {} : { tools },
          instruction: TURN_PREFIX_INSTRUCTION
        }, SUMMARY_MAX_TOKENS, signal);
        summary = mergeSplit(call, prefix);
      }
      signal.throwIfAborted();
      const surface = session.surface.nodes.filter((seq) => {
        const event = session.eventAt(seq);
        return event !== void 0 && kindOf(event) !== null;
      });
      if (shadowedSeqs.some((seq, index) => surface[span.start + index] !== seq)) {
        throw new Error("omp-session-tree: branch changed during compaction");
      }
      const checkpoint = createUserMessage({
        content: frameSummary(summary),
        source: compactCheckpointSource(compactionId, sourceCommandId)
      });
      const framed = this.ctx.tokenMeter.estimateMessage(checkpoint);
      if (framed >= span.shadowedTokens) {
        throw new Error(`omp-session-tree: summary is not smaller than the shadowed content (${framed} >= ${span.shadowedTokens})`);
      }
      const summaryEvent = session.append("compaction/summary", {
        compactionId,
        ...sourceCommandId === void 0 ? {} : { sourceCommandId },
        summary: [...summary],
        rawOutput: [...call.rawOutput],
        llmStreamCall: true,
        shadowedRange: { start: shadowedSeqs[0], end: shadowedSeqs[shadowedSeqs.length - 1] },
        shadowedSeqs: [...shadowedSeqs],
        shadowedTokenCount: span.shadowedTokens,
        provider: call.provider,
        model: call.model,
        maxTokens: call.maxTokens,
        ...call.usage === void 0 ? {} : { usage: call.usage }
      });
      const messageEvent = session.append("user/message", checkpoint, {
        surfaceOp: "append",
        sourceEventSeqs: [startEvent.seq, summaryEvent.seq, ...shadowedSeqs]
      });
      appendPluginRecord(session, "plugin:omp-tree/shadow", {
        kind: "compaction",
        shadowed: [...shadowedSeqs],
        atSeq: messageEvent.seq,
        tokens: span.shadowedTokens
      });
      const endEvent = session.append("compaction/end", lifecycle);
      return {
        ...lifecycle,
        startSeq: startEvent.seq,
        summarySeq: summaryEvent.seq,
        endSeq: endEvent.seq,
        summary: [...summary],
        shadowedRange: { start: shadowedSeqs[0], end: shadowedSeqs[shadowedSeqs.length - 1] },
        shadowedSeqs: [...shadowedSeqs],
        shadowedTokenCount: span.shadowedTokens
      };
    } catch (error) {
      try {
        session.append("compaction/end", { ...lifecycle, error: errorChain(error) });
      } catch {
      }
      throw error;
    }
  }
};
function messagesOf(session, plan, from, to, events) {
  const messages = [];
  for (const node of plan.nodes.slice(from, to)) {
    const event = events.get(node.seq);
    if (event === void 0) continue;
    const message = session.deriveEventMessage(event);
    if (message !== null) messages.push(message);
  }
  return messages;
}
__name(messagesOf, "messagesOf");
function mergeSplit(history, prefix) {
  const separator = "\n\n---\n\n**Turn Context (split turn):**\n\n";
  const head = history.summary.filter((block) => block.type === "text").map((block) => block.text).join("");
  const tail = prefix.summary.filter((block) => block.type === "text").map((block) => block.text).join("");
  return [{ type: "text", text: `${head}${separator}${tail}` }];
}
__name(mergeSplit, "mergeSplit");
function asMessage(event) {
  const data = factsOf(event).data;
  if (typeof data !== "object" || data === null || !("message" in data)) return void 0;
  const message = data.message;
  if (typeof message !== "object" || message === null || !("content" in message)) return void 0;
  const content = message.content;
  return Array.isArray(content) ? { content } : void 0;
}
__name(asMessage, "asMessage");
function openTurnOf(session) {
  for (let at = session.seq - 1; at >= 0; at -= 1) {
    const event = session.eventAt(at);
    if (event === void 0) continue;
    if (event.type === "turn/end") return null;
    if (event.type === "turn/start") return event.data.turn;
  }
  return null;
}
__name(openTurnOf, "openTurnOf");
export {
  TreeCompactionEngine,
  TreeCompactionEngine as default
};
