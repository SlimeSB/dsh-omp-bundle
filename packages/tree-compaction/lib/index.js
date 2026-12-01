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
import {
  CONTEXT_WINDOW_EXCEEDED_CODE,
  LlmError as LlmError2,
  createUserMessage,
  errorChain
} from "@deepseek-ai/dsh-llm";
import { appendPluginRecord } from "@deepseek-ai/dsh-session";
import { estimateToolsTokens } from "@deepseek-ai/dsh-token-meter/estimate";
import z from "@deepseek-ai/schemastery";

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
      return sourceOf(event) === "omp-tree/branch-summary" ? "branch-summary" : "user";
    case "developer/message":
      return "developer";
    case "system/message":
      return "system";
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
  const facts = factsOf(event);
  if (facts.type !== "user/message") return null;
  const kind = asRecord(asRecord(facts.data)?.["source"])?.["kind"];
  return typeof kind === "string" && !REAL_SOURCES.has(kind) ? kind : null;
}
__name(sourceOf, "sourceOf");
function injectedOf(event) {
  return sourceOf(event) !== null;
}
__name(injectedOf, "injectedOf");
function segmentOf(jumps, node) {
  let opened;
  for (const jump of jumps) if (jump.seq < node) opened = jump;
  return opened;
}
__name(segmentOf, "segmentOf");
function keepRanges(state) {
  const last = state.jumps.at(-1);
  if (last === void 0) return [{ start: 0, end: OPEN_END }];
  const ranges = [{ start: last.seq + 1, end: OPEN_END }];
  const head = (state.nodes[0]?.seq ?? 0) - 1;
  if (state.nodes.length > 0 && head >= 0) ranges.push({ start: 0, end: head });
  const seen = /* @__PURE__ */ new Set();
  let node = last.target;
  while (node !== null && !seen.has(node)) {
    seen.add(node);
    const jump = segmentOf(state.jumps, node);
    ranges.push({ start: jump === void 0 ? 0 : jump.seq + 1, end: node });
    node = jump?.target ?? null;
  }
  return ranges.sort((left, right) => left.start - right.start);
}
__name(keepRanges, "keepRanges");
function onBranch(ranges, seq) {
  return ranges.some((range) => seq >= range.start && seq <= range.end);
}
__name(onBranch, "onBranch");
function elisionsOf(state) {
  const ranges = keepRanges(state);
  return state.elisions.filter((elision) => onBranch(ranges, elision.seq));
}
__name(elisionsOf, "elisionsOf");

// packages/tree-core/src/elide.ts
var PREVIEW_LIMIT = 160;
var OPENING_XML = /^<([a-z_-]+)(?:\s+[^>]*)?>$/u;
var CLOSING_XML = /^<\/([a-z_-]+)>$/u;
function mergeRanges(ranges) {
  if (ranges.length <= 1) return ranges;
  const sorted = [...ranges].sort((left, right) => left.start - right.start);
  const kept = [];
  let lastEnd = -1;
  for (const range of sorted) {
    if (range.start < lastEnd) continue;
    kept.push({ start: range.start, end: range.end });
    lastEnd = range.end;
  }
  return kept;
}
__name(mergeRanges, "mergeRanges");
function scanTextBlocks(text) {
  const ranges = [];
  let inFence = false;
  let fenceStart = -1;
  const tagStack = [];
  let xmlStart = -1;
  let lineStart = 0;
  for (let at = 0; at <= text.length; at += 1) {
    if (at !== text.length && text[at] !== "\n") continue;
    const line = text.slice(lineStart, at);
    const lineEnd = at;
    const trimmed = line.trimStart();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      if (!inFence) {
        inFence = true;
        fenceStart = lineStart;
      } else {
        inFence = false;
        ranges.push({ start: fenceStart, end: lineEnd });
        fenceStart = -1;
      }
      lineStart = at + 1;
      continue;
    }
    if (!inFence) {
      if (line.length === trimmed.length && OPENING_XML.test(trimmed)) {
        const tag = OPENING_XML.exec(trimmed)?.[1];
        if (tag !== void 0) {
          if (tagStack.length === 0) xmlStart = lineStart;
          tagStack.push(tag);
        }
      } else {
        const tag = CLOSING_XML.exec(trimmed)?.[1];
        if (tag !== void 0 && tagStack.length > 0 && tagStack[tagStack.length - 1] === tag) {
          tagStack.pop();
          if (tagStack.length === 0 && xmlStart >= 0) {
            ranges.push({ start: xmlStart, end: lineEnd });
            xmlStart = -1;
          }
        }
      }
    }
    lineStart = at + 1;
  }
  return mergeRanges(ranges);
}
__name(scanTextBlocks, "scanTextBlocks");
function elideToolResult(message, replacement) {
  const first = message.content.findIndex((block) => block.type === "text" && block.text.length > 0);
  if (first < 0) return message;
  const content = [];
  for (const [index, block] of message.content.entries()) {
    if (block.type !== "text") content.push(block);
    else if (index === first) content.push({ type: "text", text: replacement });
  }
  return { ...message, content };
}
__name(elideToolResult, "elideToolResult");
function elideText(message, regions) {
  const byBlock = /* @__PURE__ */ new Map();
  for (const region of regions) {
    const list = byBlock.get(region.block);
    if (list === void 0) byBlock.set(region.block, [region]);
    else list.push(region);
  }
  let changed = false;
  const content = message.content.map((block, index) => {
    if (block.type !== "text") return block;
    const list = byBlock.get(index);
    if (list === void 0) return block;
    let text = block.text;
    for (const region of [...list].sort((left, right) => right.start - left.start)) {
      if (region.start < 0 || region.end > text.length || region.start > region.end) continue;
      text = text.slice(0, region.start) + region.replacement + text.slice(region.end);
    }
    if (text === block.text) return block;
    changed = true;
    return { type: "text", text };
  });
  return changed ? { ...message, content } : message;
}
__name(elideText, "elideText");
function elideMessage(message, elision) {
  if (elision.kind === "tool-result") {
    return message.role === "tool" ? elideToolResult(message, elision.replacement) : message;
  }
  return elideText(message, elision.regions);
}
__name(elideMessage, "elideMessage");
function previewOfMessage(message) {
  const text = message.content.filter((block) => block.type === "text").map((block) => block.text).join("\n").replace(/\s+/gu, " ").trim().slice(0, PREVIEW_LIMIT);
  return text === "" ? "(no content)" : text;
}
__name(previewOfMessage, "previewOfMessage");

// packages/tree-core/src/files.ts
function filesOf(events) {
  const read = /* @__PURE__ */ new Set();
  const modified = /* @__PURE__ */ new Set();
  const collect = /* @__PURE__ */ __name((name, raw) => {
    if (typeof name !== "string" || typeof raw !== "string") return;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    const args = typeof parsed === "object" && parsed !== null ? parsed : void 0;
    if (name === "apply_patch") {
      const input = args?.["input"];
      if (typeof input === "string") {
        for (const match of input.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gmu)) {
          const path2 = match[1]?.trim() ?? "";
          if (path2 !== "" && !path2.includes("://")) modified.add(path2);
        }
      }
      return;
    }
    const path = args?.["file_path"] ?? args?.["path"];
    if (typeof path !== "string" || path === "" || path.includes("://")) return;
    if (name === "read") read.add(path);
    else if (name === "write" || name === "edit") modified.add(path);
  }, "collect");
  for (const event of events) {
    const facts = factsOf(event);
    if (facts.type === "tool/call") {
      const data = facts.data;
      collect(data?.["name"], data?.["arguments"]);
      continue;
    }
    if (facts.type !== "assistant/message") continue;
    const message = facts.data?.message;
    for (const block of message?.content ?? []) {
      const call = block;
      if (call.type !== "tool-call") continue;
      collect(call.name, call.arguments);
    }
  }
  return { read: [...read].sort(), modified: [...modified].sort() };
}
__name(filesOf, "filesOf");
var FILE_LIST_LIMIT = 20;
function filesBlock(files) {
  const read = new Set(files.read);
  const modified = new Set(files.modified);
  const all = [...read, ...modified].filter((path, index, list) => list.indexOf(path) === index).sort();
  const shown = all.slice(0, FILE_LIST_LIMIT);
  const reads = shown.filter((path) => read.has(path) && !modified.has(path));
  const writes = shown.filter((path) => modified.has(path) && !read.has(path));
  const both = shown.filter((path) => read.has(path) && modified.has(path));
  const lines = [];
  if (reads.length > 0) lines.push(`Read: ${reads.join(", ")}`);
  if (writes.length > 0) lines.push(`Write: ${writes.join(", ")}`);
  if (both.length > 0) lines.push(`RW: ${both.join(", ")}`);
  if (all.length > FILE_LIST_LIMIT) lines.push(`[\u2026${all.length - FILE_LIST_LIMIT} files elided\u2026]`);
  return lines.length === 0 ? "" : `<files>
${lines.join("\n")}
</files>`;
}
__name(filesBlock, "filesBlock");
function mergeFiles(left, right) {
  const read = /* @__PURE__ */ new Set([...left.read, ...right.read]);
  const modified = /* @__PURE__ */ new Set([...left.modified, ...right.modified]);
  return { read: [...read].sort(), modified: [...modified].sort() };
}
__name(mergeFiles, "mergeFiles");
var FILES_BLOCK = /<files>[\s\S]*?<\/files>\s*/g;
function withoutFilesBlock(blocks) {
  return blocks.map((block) => block.type === "text" ? { ...block, text: block.text.replace(FILES_BLOCK, "") } : block);
}
__name(withoutFilesBlock, "withoutFilesBlock");
function filesFromEvents(events) {
  const texts = [];
  for (const event of events) {
    const facts = factsOf(event);
    if (facts.type !== "user/message") continue;
    const data = facts.data;
    if (data?.source?.kind !== "compact-checkpoint" || !Array.isArray(data.content)) continue;
    for (const block of data.content) {
      const entry = block;
      if (entry.type === "text" && typeof entry.text === "string") texts.push(entry.text);
    }
  }
  return filesFromSummary(texts.join("\n"));
}
__name(filesFromEvents, "filesFromEvents");
function filesFromSummary(summary) {
  const read = /* @__PURE__ */ new Set();
  const modified = /* @__PURE__ */ new Set();
  for (const match of (summary ?? "").matchAll(FILES_BLOCK)) {
    for (const line of match[0].split("\n")) {
      const colon = line.indexOf(": ");
      if (colon < 0) continue;
      const label = line.slice(0, colon);
      for (const path of line.slice(colon + 2).split(", ").filter((entry) => entry !== "")) {
        if (label === "Read") read.add(path);
        else if (label === "Write") modified.add(path);
        else if (label === "RW") {
          read.add(path);
          modified.add(path);
        }
      }
    }
  }
  return { read: [...read].sort(), modified: [...modified].sort() };
}
__name(filesFromSummary, "filesFromSummary");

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
  "Turn prefix too large; recent-work suffix retained.",
  "",
  "MUST summarize prefix for retained suffix:",
  "",
  "## Original Request",
  "",
  "[What did the user ask for in this turn?]",
  "",
  "## Early Progress",
  "- [Key decisions and work done in the prefix]",
  "",
  "## Context for Suffix",
  "- [Information needed to understand the retained recent work]",
  "",
  "MUST output only the structured summary; NEVER extra text.",
  "",
  "MUST concise. MUST preserve exact file paths, function names, error messages, relevant tool outputs, and command results if present. MUST focus on information needed to understand the retained suffix."
].join("\n");
var UPDATE_COMPACTION_INSTRUCTION = [
  "Update existing handoff summary in <previous-summary> tags from new messages above for another LLM to resume.",
  "",
  "MUST:",
  "- preserve all previous-summary information; add new progress, decisions, context.",
  '- Progress: move completed "In Progress" items to "Done".',
  '- update "Next Steps" for completed work.',
  "- preserve exact file paths, function names, error messages.",
  "- MAY remove irrelevant content.",
  "- If new messages end with an unanswered user question/request: add it to Critical Context; replace any previous pending question if answered.",
  "- output only the structured summary; NEVER extra text.",
  "- keep sections concise.",
  "- preserve relevant tool outputs/command results.",
  "- include mentioned repository state changes (branch, uncommitted changes).",
  "",
  "Format (omit inapplicable sections):",
  "",
  "## Goal",
  "[Preserve existing goals; add new ones if task expanded]",
  "",
  "## Constraints & Preferences",
  "- [Preserve existing; add new ones discovered]",
  "",
  "## Progress",
  "",
  "### Done",
  "- [x] [Include previously done and newly completed items]",
  "",
  "### In Progress",
  "- [ ] [Current work\u2014update based on progress]",
  "",
  "### Blocked",
  "- [Current blockers\u2014remove if resolved]",
  "",
  "## Key Decisions",
  "- **[Decision]**: [Brief rationale] (preserve all previous, add new)",
  "",
  "## Next Steps",
  "1. [Update based on current state]",
  "",
  "## Critical Context",
  "- [Preserve important context; add new if needed]",
  "",
  "## Additional Notes",
  "[Other important info not fitting above]"
].join("\n");
var SHORT_SUMMARY_INSTRUCTION = [
  "Summarize conversation changes as a pull request description.",
  "MUST 2\u20133 sentences; first person (`I added\u2026`, `I fixed\u2026`); describe changes, not process.",
  "NEVER mention tests, builds, or other validation steps; explain user request; ask questions."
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

// packages/tree-compaction/src/shake.ts
var AUTO_SHAKE = { protectTokens: 16e3, minSavings: 4e3 };
var MANUAL_SHAKE = { protectTokens: 4e3, minSavings: 0 };
var RESCUE_SHAKE = { protectTokens: 0, minSavings: 0 };
var BLOCK_MIN_TOKENS = 400;
var PROBE = "[shaken]";
function toolCallsOf(session) {
  const calls = /* @__PURE__ */ new Map();
  for (let at = 0; at < session.seq; at += 1) {
    const event = session.eventAt(at);
    if (event?.type === "tool/call") calls.set(event.data.callId, event.data.name);
  }
  return calls;
}
__name(toolCallsOf, "toolCallsOf");
function protectedCall(name) {
  return name === "skill";
}
__name(protectedCall, "protectedCall");
function planShake(ctx, session, state, options) {
  const meter = ctx.tokenMeter;
  const calls = toolCallsOf(session);
  const active = /* @__PURE__ */ new Map();
  for (const elision of elisionsOf(state)) active.set(elision.node, elision);
  const effective = /* @__PURE__ */ __name((seq) => {
    const event = session.eventAt(seq);
    if (event === void 0) return null;
    const message = session.deriveEventMessage(event);
    if (message === null) return null;
    const elision = active.get(seq);
    return elision === void 0 ? message : elideMessage(message, elision);
  }, "effective");
  const prices = /* @__PURE__ */ new Map();
  const price = /* @__PURE__ */ __name((seq) => {
    const cached = prices.get(seq);
    if (cached !== void 0) return cached;
    const message = effective(seq);
    const tokens = message === null ? 0 : meter.estimateMessage(message);
    prices.set(seq, tokens);
    return tokens;
  }, "price");
  const nodes = session.surface.nodes;
  const protect = /* @__PURE__ */ new Set();
  let later = 0;
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const seq = nodes[index];
    if (seq === void 0) continue;
    if (later < options.protectTokens) protect.add(seq);
    later += price(seq);
  }
  const elisions = [];
  let total = 0;
  for (const seq of nodes) {
    if (protect.has(seq) || active.has(seq)) continue;
    const event = session.eventAt(seq);
    if (event === void 0 || event.type === "user/message" && event.data.source.kind === "compact-checkpoint") continue;
    const message = effective(seq);
    if (message === null) continue;
    const before = price(seq);
    if (message.role === "tool") {
      if (protectedCall(calls.get(message.toolCallId))) continue;
      if (!message.content.some((block) => block.type === "text" && block.text.length > 0)) continue;
      const probe = elideMessage(message, { seq: 0, node: seq, kind: "tool-result", replacement: PROBE, tokens: 0, preview: "" });
      const removed = Math.max(0, before - meter.estimateMessage(probe));
      if (removed === 0) continue;
      const replacement = `[shaken ~${removed} tokens]`;
      const final2 = elideMessage(message, { seq: 0, node: seq, kind: "tool-result", replacement, tokens: 0, preview: "" });
      const tokens2 = Math.max(0, before - meter.estimateMessage(final2));
      if (tokens2 === 0) continue;
      elisions.push({ node: seq, kind: "tool-result", replacement, tokens: tokens2, preview: replacement });
      total += tokens2;
      continue;
    }
    if (message.role !== "assistant" && message.role !== "user" && message.role !== "developer") continue;
    const regions = [];
    for (const [block, content] of message.content.entries()) {
      if (content.type !== "text" || content.text.length === 0) continue;
      for (const range of scanTextBlocks(content.text)) {
        if (range.end <= range.start) continue;
        const probe = elideMessage(message, {
          seq: 0,
          node: seq,
          kind: "text",
          tokens: 0,
          preview: "",
          regions: [{ block, start: range.start, end: range.end, replacement: PROBE }]
        });
        const removed = Math.max(0, before - meter.estimateMessage(probe));
        if (removed < BLOCK_MIN_TOKENS) continue;
        regions.push({ block, start: range.start, end: range.end, replacement: `[shaken ~${removed} tokens]` });
      }
    }
    if (regions.length === 0) continue;
    const final = elideMessage(message, { seq: 0, node: seq, kind: "text", tokens: 0, preview: "", regions });
    const tokens = Math.max(0, before - meter.estimateMessage(final));
    if (tokens === 0) continue;
    elisions.push({ node: seq, kind: "text", regions, tokens, preview: previewOfMessage(final) });
    total += tokens;
  }
  if (total < options.minSavings) return { elisions: [], tokens: 0 };
  return { elisions, tokens: total };
}
__name(planShake, "planShake");

// packages/tree-compaction/src/thresholds.ts
var DEFAULT_RESERVE_TOKENS = 16384;
var THRESHOLD_CEILING_TOKENS = 69e4;
function effectiveReserveTokens(contextWindow, reserveTokens) {
  return Math.max(Math.floor(contextWindow * 0.15), reserveTokens > 0 ? reserveTokens : DEFAULT_RESERVE_TOKENS);
}
__name(effectiveReserveTokens, "effectiveReserveTokens");
function promptBudgetTokens(contextWindow, reserveTokens) {
  const proportional = Math.max(1, Math.floor(contextWindow * 0.15));
  const reserve = effectiveReserveTokens(contextWindow, reserveTokens);
  const headroom = reserveTokens <= 0 && reserve >= contextWindow - proportional || reserve >= contextWindow ? proportional : reserve;
  return Math.max(0, Math.min(contextWindow - 1, contextWindow - headroom));
}
__name(promptBudgetTokens, "promptBudgetTokens");
function modelThresholdOf(entry) {
  if (typeof entry === "number") {
    return Number.isSafeInteger(entry) && entry > 0 ? { kind: "base", tokens: entry } : null;
  }
  if (typeof entry !== "string") return null;
  const text = entry.trim();
  const fixed = /^f(\d+)$/iu.exec(text);
  if (fixed !== null) {
    const tokens = Number(fixed[1]);
    return Number.isSafeInteger(tokens) && tokens > 0 ? { kind: "fixed", tokens } : null;
  }
  const percent = /^(\d+(?:\.\d+)?)%$/u.exec(text);
  const value = percent === null ? Number.NaN : Number(percent[1]);
  return value > 0 && value <= 100 ? { kind: "percent", percent: value } : null;
}
__name(modelThresholdOf, "modelThresholdOf");
function matchModelThreshold(table, selector) {
  if (Object.hasOwn(table, selector)) return table[selector];
  let best;
  for (const key of Object.keys(table)) {
    if (!key.endsWith("*") || !selector.startsWith(key.slice(0, -1))) continue;
    if (best === void 0 || key.length > best.length) best = key;
  }
  return best === void 0 ? void 0 : table[best];
}
__name(matchModelThreshold, "matchModelThreshold");
function resolveThresholdTokens(contextWindow, config) {
  if (config.thresholdTokens > 0) {
    return config.thresholdTokens >= contextWindow ? promptBudgetTokens(contextWindow, config.reserveTokens) : Math.max(1, Math.min(contextWindow - 1, config.thresholdTokens));
  }
  const base = config.baseWindowTokens !== void 0 && Number.isFinite(config.baseWindowTokens) && config.baseWindowTokens > 0 ? Math.min(contextWindow, config.baseWindowTokens) : void 0;
  const window = base ?? contextWindow;
  if (config.thresholdPercent > 0) {
    const percent = Math.min(99, Math.max(1, config.thresholdPercent));
    return Math.max(1, Math.floor(window * percent / 100));
  }
  const budget = promptBudgetTokens(window, config.reserveTokens);
  return Math.max(1, base !== void 0 ? budget : Math.min(budget, THRESHOLD_CEILING_TOKENS));
}
__name(resolveThresholdTokens, "resolveThresholdTokens");

// packages/tree-compaction/src/supersede.ts
var SUPERSEDED_NOTICE = "[Superseded by a newer read of this file]";
function recordOf(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
}
__name(recordOf, "recordOf");
function readCallOf(call, message, meta) {
  const details = recordOf(meta);
  const lines = details?.["lines"];
  const last = Array.isArray(lines) && lines.length > 0 ? recordOf(lines[lines.length - 1])?.["number"] : void 0;
  const complete = call.args?.["offset"] === void 0 && call.args?.["limit"] === void 0 && typeof details?.["totalLines"] === "number" && details["offset"] === 1 && last === details["totalLines"] && message.content.some((block) => block.type === "text" && block.text.length > 0);
  return { path: call.path, selector: call.selector, complete };
}
__name(readCallOf, "readCallOf");
function planSupersede(ctx, session, state, options) {
  const meter = ctx.tokenMeter;
  const active = /* @__PURE__ */ new Map();
  for (const elision of elisionsOf(state)) active.set(elision.node, elision);
  const calls = /* @__PURE__ */ new Map();
  for (let at = 0; at < session.seq; at += 1) {
    const event = session.eventAt(at);
    if (event?.type !== "tool/call" || event.data.name !== "read") continue;
    let args;
    try {
      args = recordOf(JSON.parse(event.data.arguments));
    } catch {
      args = void 0;
    }
    const raw = args?.["file_path"] ?? args?.["path"];
    if (typeof raw !== "string" || raw === "" || raw.includes("://")) continue;
    calls.set(event.data.callId, {
      args,
      path: raw,
      selector: `${String(args?.["offset"] ?? 1)}:${String(args?.["limit"] ?? "")}`
    });
  }
  const nodes = session.surface.nodes;
  const messages = /* @__PURE__ */ new Map();
  const readOf = /* @__PURE__ */ __name((seq) => {
    const cached = messages.get(seq);
    if (cached !== void 0) return { message: cached, result: null };
    const event = session.eventAt(seq);
    const message = event === void 0 ? null : session.deriveEventMessage(event);
    messages.set(seq, message);
    if (event?.type !== "tool/result" || message === null || message.role !== "tool" || message.isError === true) {
      return { message, result: null };
    }
    const call = calls.get(message.toolCallId);
    if (call === void 0) return { message, result: null };
    const read = readCallOf(call, message, event.data.meta);
    return {
      message,
      result: { seq, path: read.path, key: `${read.path}\0${read.selector}`, complete: read.complete }
    };
  }, "readOf");
  const reads = [];
  const newestComplete = /* @__PURE__ */ new Map();
  for (const seq of nodes) {
    const read = readOf(seq).result;
    if (read === null) continue;
    reads.push(read);
    if (read.complete) newestComplete.set(read.path, seq);
  }
  const newestByKey = /* @__PURE__ */ new Map();
  for (const read of reads) newestByKey.set(read.key, read.seq);
  const prices = /* @__PURE__ */ new Map();
  const price = /* @__PURE__ */ __name((seq) => {
    const cached = prices.get(seq);
    if (cached !== void 0) return cached;
    let message = readOf(seq).message;
    const elision = active.get(seq);
    if (message !== null && elision !== void 0) message = elideMessage(message, elision);
    const tokens = message === null ? 0 : meter.estimateMessage(message);
    prices.set(seq, tokens);
    return tokens;
  }, "price");
  const suffix = /* @__PURE__ */ new Map();
  let after = 0;
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const seq = nodes[index];
    if (seq === void 0) continue;
    suffix.set(seq, after);
    after += price(seq);
  }
  const elisions = [];
  let total = 0;
  for (const read of reads) {
    if (active.has(read.seq)) continue;
    const complete = newestComplete.get(read.path);
    if ((complete === void 0 || read.seq >= complete) && (newestByKey.get(read.key) ?? 0) <= read.seq) continue;
    const budget = options.suffixBudget;
    if (budget !== void 0 && (suffix.get(read.seq) ?? 0) > budget) continue;
    const message = readOf(read.seq).message;
    if (message === null) continue;
    const before = price(read.seq);
    const final = elideMessage(message, { seq: 0, node: read.seq, kind: "tool-result", replacement: SUPERSEDED_NOTICE, tokens: 0, preview: SUPERSEDED_NOTICE });
    const tokens = Math.max(0, before - meter.estimateMessage(final));
    if (tokens === 0) continue;
    elisions.push({ node: read.seq, kind: "tool-result", replacement: SUPERSEDED_NOTICE, tokens, preview: previewOfMessage(final) });
    total += tokens;
  }
  return { elisions, tokens: total };
}
__name(planSupersede, "planSupersede");

// packages/tree-compaction/src/engine.ts
var SUMMARY_MAX_TOKENS = 16384;
var MAX_OVERFLOW_RETRIES = 1;
var SHORT_SUMMARY_MAX_TOKENS = 512;
var COMPACTION_RECOVERY_BAND = 0.8;
var SUPERSEDE_CACHE_WARM_SUFFIX_TOKENS = 8e3;
var SUPERSEDE_COLD_CACHE_MS = 90 * 6e4;
function isSettings(config) {
  const fields = Object.values(config);
  return fields.length > 0 && fields.every((field) => typeof field === "object" && field !== null && "get" in field && typeof field.get === "function");
}
__name(isSettings, "isSettings");
var TreeCompactionEngine = class _TreeCompactionEngine extends CompactionEngine {
  static {
    __name(this, "TreeCompactionEngine");
  }
  static inject = ["tokenMeter", "ompSessionTree", "llm", "commands"];
  static Config = z.object({
    enabled: z.boolean().default(true).volatile(),
    thresholdPercent: z.number().default(-1).volatile(),
    thresholdTokens: z.number().default(-1).volatile(),
    reserveTokens: z.number().default(-1).volatile(),
    keepRecentTokens: z.number().default(2e4).volatile(),
    idleEnabled: z.boolean().default(false).volatile(),
    idleThresholdTokens: z.number().default(2e5).volatile(),
    idleTimeoutSeconds: z.number().default(300).volatile(),
    midTurnEnabled: z.boolean().default(true).volatile(),
    summaryMaxTokens: z.number().default(-1).volatile(),
    shortSummary: z.boolean().default(true).volatile(),
    methodOrder: z.array(z.union(["shake", "soft"])).default(["shake", "soft"]).volatile(),
    modelThresholds: z.dict(z.union([z.number(), z.string()])).default({}).volatile(),
    supersedeReads: z.boolean().default(true).volatile()
  });
  config;
  overflowRetries = /* @__PURE__ */ new WeakMap();
  overflowAgents = /* @__PURE__ */ new WeakMap();
  idleTimers = /* @__PURE__ */ new Map();
  idleSessions = /* @__PURE__ */ new WeakMap();
  lastEventAt = /* @__PURE__ */ new WeakMap();
  constructor(ctx, config = {}) {
    super(ctx);
    this.config = isSettings(config) ? config : _TreeCompactionEngine.Config(config);
    ctx.on("agent/status", ({ agent, status }) => {
      if (status === "idle") this.overflowRetries.delete(agent);
      this.clearIdle(agent);
      if (status !== "idle") return;
      try {
        this.scheduleIdle(agent);
      } catch (error) {
        this.ctx.logger.warn(`omp-session-tree: idle scheduling failed: ${String(error)}`);
      }
    });
    ctx.on("agent/created", ({ agent }) => {
      this.clearIdle(agent);
      return void 0;
    });
    ctx.on("agent/disposed", ({ agent }) => {
      this.clearIdle(agent);
      this.overflowRetries.delete(agent);
    });
    ctx.on("session/event", (session, event) => {
      if (event.type === "user/message") {
        const agent2 = this.idleSessions.get(session);
        if (agent2 !== void 0) this.clearIdle(agent2);
        return;
      }
      if (event.type !== "assistant/message") return;
      this.lastEventAt.set(session, Date.now());
      const agent = this.overflowAgents.get(session);
      if (agent !== void 0) this.overflowRetries.delete(agent);
    });
    ctx.on("agent/pre-step", async ({ agent, signal }, next) => {
      if (signal.aborted) return next();
      this.applySupersede(agent);
      if (this.config.midTurnEnabled.get() || this.nextStepOf(agent.session) <= 1) {
        try {
          await this.compactIfNeeded(agent, "pressure", signal);
        } catch (error) {
          this.ctx.logger.warn(`omp-session-tree: step compaction failed: ${String(error)}`);
        }
      }
      return next();
    });
    ctx.on("agent/request-error", async ({ agent, failure, signal }, next) => {
      if (failure.code !== CONTEXT_WINDOW_EXCEEDED_CODE || signal.aborted) return next();
      this.overflowAgents.set(agent.session, agent);
      const retries = this.overflowRetries.get(agent) ?? 0;
      if (retries >= MAX_OVERFLOW_RETRIES) return next();
      try {
        const before = this.elisionSavings(agent.session);
        const result = await this.compactIfNeeded(agent, "context-overflow", signal);
        const elided = this.elisionSavings(agent.session);
        if (!signal.aborted && (result !== null || elided > before)) {
          this.overflowRetries.set(agent, retries + 1);
          return { kind: "retry" };
        }
      } catch (error) {
        this.ctx.logger.warn(`omp-session-tree: overflow compaction failed: ${String(error)}`);
      }
      return next();
    });
    const engine = this;
    ctx.effect(function* () {
      yield ctx.commands.register({
        definitionId: brandString("@dsh-omp/command-compact"),
        name: "compact",
        description: "Compact context [focus]",
        input: { hint: "[focus]" },
        handler: /* @__PURE__ */ __name((invocation) => engine.handleCompact(invocation), "handler")
      });
      yield ctx.commands.register({
        definitionId: brandString("@dsh-omp/command-shake"),
        name: "shake",
        description: "Elide heavy context in place",
        input: { hint: "[elide]" },
        handler: /* @__PURE__ */ __name((invocation) => engine.handleShake(invocation), "handler")
      });
    }, "omp-tree-compaction commands");
  }
  async compactIfNeeded(agent, trigger, signal) {
    return this.maintain(agent, trigger, signal);
  }
  /** Automatic maintenance: run `methodOrder` until one method resolves the trigger. */
  async maintain(agent, trigger, signal) {
    if (!this.config.enabled.get()) return null;
    const session = agent.session;
    const header = session.requestHeader();
    if (header === void 0) return null;
    const contextWindow = session.requestContext()?.contextWindow;
    const threshold = contextWindow === void 0 ? null : resolveThresholdTokens(contextWindow, this.thresholdConfigOf(session));
    if (trigger === "pressure") {
      if (threshold === null) return null;
      const measured = this.ctx.tokenMeter.measure(session, header);
      if (this.branchTokens(session, measured, header) < threshold) return null;
    }
    for (const method of this.methods()) {
      if (method === "shake") {
        if (!this.applyShake(agent, trigger === "context-overflow" ? RESCUE_SHAKE : AUTO_SHAKE)) continue;
        if (trigger === "idle") return null;
        const residual = this.branchTokens(session, this.ctx.tokenMeter.measure(session, header), header);
        if (trigger === "pressure" && threshold !== null && residual < threshold) return null;
        if (trigger === "context-overflow" && (contextWindow === void 0 || residual <= contextWindow)) return null;
        continue;
      }
      const measurement = this.ctx.tokenMeter.measure(session, header);
      const plan = this.plan(session, measurement, trigger === "context-overflow" ? 0 : this.config.keepRecentTokens.get());
      if (plan === null) continue;
      return this.run(agent, plan, header.tools, openTurnOf(session), signal);
    }
    return null;
  }
  /** Configured method order; unknown entries and an empty order fall back to shake then soft. */
  methods() {
    const configured = this.config.methodOrder.get();
    const methods = configured.filter((method) => method === "shake" || method === "soft");
    return methods.length > 0 ? methods : ["shake", "soft"];
  }
  /** Config thresholds with the active model's `modelThresholds` entry applied. */
  thresholdConfigOf(session) {
    const base = {
      thresholdTokens: this.config.thresholdTokens.get(),
      thresholdPercent: this.config.thresholdPercent.get(),
      reserveTokens: this.config.reserveTokens.get()
    };
    const context = session.requestContext();
    if (context === void 0) return base;
    const entry = modelThresholdOf(matchModelThreshold(this.config.modelThresholds.get(), `${context.provider}/${context.model}`));
    if (entry === null) return base;
    if (entry.kind === "percent") return { ...base, thresholdTokens: -1, thresholdPercent: entry.percent };
    if (entry.kind === "base") return { ...base, thresholdTokens: -1, baseWindowTokens: entry.tokens };
    return { ...base, thresholdPercent: -1, thresholdTokens: entry.tokens };
  }
  async compactNow(agent, signal, sourceCommandId) {
    return this.compactManual(agent, signal, "", sourceCommandId);
  }
  async compactManual(agent, signal, focus, sourceCommandId) {
    signal.throwIfAborted();
    try {
      return agent.runMaintenance(async (maintenanceSignal) => {
        const operationSignal = AbortSignal.any([maintenanceSignal, signal]);
        try {
          operationSignal.throwIfAborted();
          const header = agent.session.requestHeader();
          const measurement = this.ctx.tokenMeter.measure(agent.session, header);
          const plan = this.plan(agent.session, measurement, this.config.keepRecentTokens.get());
          if (plan === null) return null;
          return await this.run(agent, plan, header?.tools, null, operationSignal, sourceCommandId, { focus });
        } catch (error) {
          if (maintenanceSignal.aborted && operationSignal.reason === maintenanceSignal.reason) {
            throw new ManualCompactionError("cancelled", "manual compaction was cancelled", { cause: error });
          }
          operationSignal.throwIfAborted();
          throw error;
        }
      });
    } catch (error) {
      if (error instanceof ManualCompactionError) throw error;
      if (error instanceof Error && error.message.includes("already has active work")) {
        throw new ManualCompactionError("busy", "manual compaction requires an idle agent with no waking queued work", { cause: error });
      }
      throw error;
    }
  }
  /** A delay proven useful only when the agent settles idle above the configured budget. */
  scheduleIdle(agent) {
    if (!this.config.enabled.get() || !this.config.idleEnabled.get()) return;
    const session = agent.session;
    const header = session.requestHeader();
    if (header === void 0) return;
    const measurement = this.ctx.tokenMeter.measure(session, header);
    if (this.branchTokens(session, measurement, header) <= this.config.idleThresholdTokens.get()) return;
    const timer = setTimeout(() => {
      this.idleTimers.delete(agent);
      this.idleSessions.delete(session);
      void this.maintain(agent, "idle", new AbortController().signal).catch((error) => {
        if (error instanceof ManualCompactionError && error.code === "busy") return;
        this.ctx.logger.warn(`omp-session-tree: idle compaction failed: ${String(error)}`);
      });
    }, Math.max(0, this.config.idleTimeoutSeconds.get() * 1e3));
    timer.unref();
    this.idleTimers.set(agent, timer);
    this.idleSessions.set(session, agent);
  }
  clearIdle(agent) {
    const timer = this.idleTimers.get(agent);
    if (timer === void 0) return;
    clearTimeout(timer);
    this.idleTimers.delete(agent);
    this.idleSessions.delete(agent.session);
  }
  /** The step `agent/pre-step` is preparing: one past the last opened step in this turn. */
  nextStepOf(session) {
    for (let at = session.seq - 1; at >= 0; at -= 1) {
      const event = session.eventAt(at);
      if (event === void 0) continue;
      if (event.type === "turn/start") return 1;
      if (event.type === "step/start") return event.data.step + 1;
    }
    return 1;
  }
  instructionFor(focus, previousSummary) {
    const base = previousSummary === void 0 ? COMPACTION_INSTRUCTION : UPDATE_COMPACTION_INSTRUCTION;
    const trimmed = focus.trim();
    return trimmed === "" ? base : `${base}

Additional focus: ${trimmed}`;
  }
  /** OMP's summary budget: a fraction of the configured or default reserve, capped at 16384; a positive config replaces history only. */
  summaryCap(fraction, configured) {
    const requested = configured ? this.config.summaryMaxTokens.get() : -1;
    if (requested > 0) return requested;
    const reserve = this.config.reserveTokens.get();
    return Math.min(Math.floor((reserve > 0 ? reserve : DEFAULT_RESERVE_TOKENS) * fraction), SUMMARY_MAX_TOKENS);
  }
  async summarizeWindowed(ctx, agent, input, maxTokens, signal, previousSummary) {
    const modelCap = agent.session.requestHeader()?.config.maxTokens ?? agent.options.maxTokens;
    const cap = modelCap !== void 0 && modelCap > 0 ? Math.min(maxTokens, modelCap) : maxTokens;
    const contextWindow = agent.session.requestContext()?.contextWindow;
    if (contextWindow === void 0) {
      return summarize(ctx, agent, windowInput(input, previousSummary), cap, signal);
    }
    const budget = Math.max(1, Math.floor(contextWindow * 0.8) - cap);
    const prices = input.messages.map((message) => ctx.tokenMeter.estimateMessage(message));
    const total = prices.reduce((sum, price) => sum + price, 0);
    if (budget <= 0 || total <= budget) {
      return summarize(ctx, agent, windowInput(input, previousSummary), cap, signal);
    }
    const floor = Math.min(SUMMARY_MAX_TOKENS, Math.max(1024, Math.floor(contextWindow / 8)));
    let carried = previousSummary;
    let last;
    let start = 0;
    while (start < input.messages.length) {
      let windowBudget = budget;
      let end = start;
      let call;
      for (; ; ) {
        let packed = start;
        let used = 0;
        while (packed < input.messages.length && (packed === start || used + (prices[packed] ?? 0) <= windowBudget)) {
          used += prices[packed] ?? 0;
          packed += 1;
        }
        try {
          call = await summarize(ctx, agent, windowInput(input, carried, input.messages.slice(start, packed)), cap, signal);
          end = packed;
          break;
        } catch (error) {
          if (!(error instanceof LlmError2) || error.code !== CONTEXT_WINDOW_EXCEEDED_CODE || windowBudget <= floor) throw error;
          windowBudget = Math.max(floor, Math.floor(windowBudget / 2));
        }
      }
      if (call === void 0) throw new Error("omp-session-tree: no summarization window was sent");
      last = call;
      carried = blocksText(call.summary);
      start = end;
    }
    if (last === void 0) throw new Error("omp-session-tree: no summarization window was sent");
    return last;
  }
  treeStateOf(session) {
    const service = this.ctx.get("ompSessionTree");
    return service?.stateOf(session);
  }
  elisionSavings(session) {
    const state = this.treeStateOf(session);
    return state === void 0 ? 0 : elisionsOf(state).reduce((sum, elision) => sum + elision.tokens, 0);
  }
  elisionMap(session) {
    const state = this.treeStateOf(session);
    const map = /* @__PURE__ */ new Map();
    if (state !== void 0) for (const elision of elisionsOf(state)) map.set(elision.node, elision);
    return map;
  }
  /** Plan and write one shake pass; false when nothing met its savings gate. */
  applyShake(agent, options) {
    const state = this.treeStateOf(agent.session);
    if (state === void 0) return false;
    try {
      const plan = planShake(this.ctx, agent.session, state, options);
      if (plan.elisions.length === 0) return false;
      for (const elision of plan.elisions) appendPluginRecord(agent.session, "plugin:omp-tree/elide", elision);
      return true;
    } catch (error) {
      this.ctx.logger.warn(`omp-session-tree: shake failed: ${String(error)}`);
      return false;
    }
  }
  /** Retire reads a newer read of the same file made stale; a warm cache only allows cheap suffixes. */
  applySupersede(agent) {
    if (!this.config.supersedeReads.get()) return;
    const state = this.treeStateOf(agent.session);
    if (state === void 0) return;
    const last = this.lastEventAt.get(agent.session);
    const cold = last !== void 0 && Date.now() - last > SUPERSEDE_COLD_CACHE_MS;
    try {
      const plan = planSupersede(this.ctx, agent.session, state, {
        suffixBudget: cold ? void 0 : SUPERSEDE_CACHE_WARM_SUFFIX_TOKENS
      });
      for (const elision of plan.elisions) appendPluginRecord(agent.session, "plugin:omp-tree/elide", elision);
    } catch (error) {
      this.ctx.logger.warn(`omp-session-tree: supersede prune failed: ${String(error)}`);
    }
  }
  handleShake(invocation) {
    const mode = invocation.rawInput.trim();
    if (mode !== "" && mode !== "elide") return { kind: "error", text: "/shake supports elide only." };
    const session = invocation.agent.session;
    const state = this.treeStateOf(session);
    if (state === void 0) return { kind: "error", text: "session tree is not ready." };
    try {
      const plan = planShake(this.ctx, session, state, MANUAL_SHAKE);
      if (plan.elisions.length === 0) return { kind: "success", text: "Nothing to shake." };
      for (const elision of plan.elisions) appendPluginRecord(session, "plugin:omp-tree/elide", elision);
      return { kind: "success", text: `Shook ${plan.elisions.length} messages (~${plan.tokens} tokens).` };
    } catch (error) {
      return { kind: "error", text: error instanceof Error ? error.message : String(error) };
    }
  }
  async handleCompact(invocation) {
    return this.compactCommand(invocation, invocation.rawInput.trim());
  }
  async compactCommand(invocation, focus) {
    try {
      const result = await this.compactManual(invocation.agent, invocation.signal, focus, invocation.commandId);
      if (result === null) return { kind: "success", text: "No compactable history yet." };
      return {
        kind: "success",
        text: `Compacted ${result.shadowedSeqs.length} history items (~${result.shadowedTokenCount} tokens).`,
        sourceEventSeq: result.summarySeq
      };
    } catch (error) {
      if (invocation.signal.aborted) return { kind: "error", text: "Compaction cancelled." };
      return { kind: "error", text: error instanceof Error ? error.message : String(error) };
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
    return this.run(agent, {
      span,
      nodes,
      events,
      previousSummary: this.previousSummaryOf(agent.session, end + 1),
      elisions: this.elisionMap(agent.session)
    }, header?.tools, null, signal ?? new AbortController().signal);
  }
  plan(session, measurement, retainTokens) {
    const nodes = this.planNodes(session, measurement);
    const contextWindow = session.requestContext()?.contextWindow;
    const retain = contextWindow === void 0 || retainTokens <= 0 ? retainTokens : Math.min(retainTokens, this.tailBudgetOf(contextWindow, session));
    const span = selectSpan(nodes, retain);
    if (span === null) return null;
    const events = /* @__PURE__ */ new Map();
    for (const node of nodes.slice(span.start, span.cut)) {
      const event = session.eventAt(node.seq);
      if (event !== void 0) events.set(node.seq, event);
    }
    return { span, nodes, events, previousSummary: this.previousSummaryOf(session), elisions: this.elisionMap(session) };
  }
  /** OMP keeps the retained tail inside the recovery band under the trigger; a small window shrinks the tail, not the trigger. */
  tailBudgetOf(contextWindow, session) {
    const config = this.thresholdConfigOf(session);
    const threshold = resolveThresholdTokens(contextWindow, config);
    const band = Math.floor(threshold * COMPACTION_RECOVERY_BAND);
    const budgetReserve = contextWindow - promptBudgetTokens(contextWindow, config.reserveTokens);
    const reserveFloor = Math.min(budgetReserve, config.reserveTokens > 0 ? config.reserveTokens : DEFAULT_RESERVE_TOKENS);
    return Math.max(1, band > reserveFloor ? band - reserveFloor : Math.floor(band / 2));
  }
  /** OMP's latest compaction on the branch; its summary updates, never re-summarizes from scratch. */
  previousSummaryOf(session, beforeSeq = session.seq) {
    const active = /* @__PURE__ */ new Set();
    for (const seq of session.surface.nodes) {
      const event = session.eventAt(seq);
      if (event?.type !== "user/message") continue;
      for (const source of event.sourceEventSeqs ?? []) {
        const sourceEvent = session.eventAt(source);
        if (sourceEvent?.type === "compaction/summary") active.add(source);
      }
    }
    for (let at = beforeSeq - 1; at >= 0; at -= 1) {
      const event = session.eventAt(at);
      if (event?.type !== "compaction/summary" || !active.has(at)) continue;
      const text = blocksText(event.data.summary);
      if (text !== "") return text;
    }
    return void 0;
  }
  /** Provider-accurate pressure on a linear surface; per-node repricing once the branch diverges. */
  branchTokens(session, measurement, header) {
    const nodes = session.surface.nodes;
    const savings = this.elisionSavings(session);
    const linear = nodes.length === measurement.nodes.length && nodes.every((seq, index) => seq === measurement.nodes[index]?.seq);
    if (linear) return Math.max(0, measurement.totalTokens - savings);
    const prices = new Map(measurement.nodes.map((node) => [node.seq, node.tokens]));
    let total = estimateToolsTokens(header);
    for (const seq of nodes) total += this.priceOf(session, seq, prices);
    return Math.max(0, total - savings);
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
      const kind = spanKindOf(event);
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
  async run(agent, plan, tools, turn, signal, sourceCommandId, options = {}) {
    const session = agent.session;
    const { span, events } = plan;
    const spanNodes = plan.nodes.slice(span.start, span.cut);
    const shadowedSeqs = spanNodes.map((node) => node.seq);
    const compactionId = brandString(randomUUID());
    const lifecycle = { compactionId, ...sourceCommandId === void 0 ? {} : { sourceCommandId }, turn };
    const startEvent = session.append("compaction/start", lifecycle);
    try {
      const prefixStart = span.prefixStart === span.start ? null : span.prefixStart;
      const opSignal = signal;
      const headSeq = session.surface.nodes[0];
      const head = headSeq === void 0 ? void 0 : session.eventAt(headSeq);
      const system = head?.type === "system/message" ? session.deriveEventMessage(head) : null;
      const history = messagesOf(session, plan, span.start, prefixStart ?? span.cut, events);
      const historyMessages = system === null ? history : [system, ...history];
      const instruction = this.instructionFor(options.focus ?? "", plan.previousSummary);
      const call = await this.summarizeWindowed(this.ctx, agent, {
        messages: historyMessages,
        ...tools === void 0 ? {} : { tools },
        instruction
      }, this.summaryCap(0.8, true), opSignal, plan.previousSummary);
      let summary = call.summary;
      if (prefixStart !== null) {
        const prefixMessages = messagesOf(session, plan, prefixStart, span.cut, events);
        const prefix = await this.summarizeWindowed(this.ctx, agent, {
          messages: prefixMessages,
          ...tools === void 0 ? {} : { tools },
          instruction: TURN_PREFIX_INSTRUCTION
        }, this.summaryCap(0.5, false), opSignal);
        summary = mergeSplit(call, prefix);
      }
      opSignal.throwIfAborted();
      const summaryText = blocksText(summary);
      const spanEvents = spanNodes.flatMap((node) => {
        const event = events.get(node.seq);
        return event === void 0 ? [] : [event];
      });
      const files = filesBlock(mergeFiles(
        filesOf(spanEvents),
        mergeFiles(filesFromSummary(plan.previousSummary), filesFromEvents(spanEvents))
      ));
      summary = withoutFilesBlock(summary);
      if (files !== "") summary = [...summary, { type: "text", text: files }];
      const surface = session.surface.nodes.filter((seq) => {
        const event = session.eventAt(seq);
        return event !== void 0 && spanKindOf(event) !== null;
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
      if (this.config.shortSummary.get()) {
        try {
          const kept = [];
          for (const node of plan.nodes.slice(span.cut)) {
            const event = session.eventAt(node.seq);
            if (event === void 0 || isCompactionCheckpoint(event)) continue;
            const message = session.deriveEventMessage(event);
            if (message !== null) {
              const elision = plan.elisions.get(node.seq);
              kept.push(elision === void 0 ? message : elideMessage(message, elision));
            }
          }
          const short = await summarize(this.ctx, agent, windowInput({
            messages: kept,
            instruction: SHORT_SUMMARY_INSTRUCTION
          }, summaryText === "" ? void 0 : summaryText), SHORT_SUMMARY_MAX_TOKENS, signal);
          const text = blocksText(short.summary);
          if (text !== "") appendPluginRecord(session, "plugin:omp-tree/short-summary", { summary: summaryEvent.seq, text });
        } catch (error) {
          if (!signal.aborted) this.ctx.logger.warn(`omp-session-tree: short summary failed: ${String(error)}`);
        }
      }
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
function isCompactionCheckpoint(event) {
  if (event.type !== "user/message") return false;
  const data = event.data;
  if (typeof data !== "object" || data === null || !("source" in data)) return false;
  const source = data.source;
  if (typeof source !== "object" || source === null || !("kind" in source)) return false;
  return source.kind === "compact-checkpoint";
}
__name(isCompactionCheckpoint, "isCompactionCheckpoint");
function messagesOf(session, plan, from, to, events) {
  const messages = [];
  for (const node of plan.nodes.slice(from, to)) {
    const event = events.get(node.seq);
    if (event === void 0 || isCompactionCheckpoint(event)) continue;
    const message = session.deriveEventMessage(event);
    if (message !== null) {
      const elision = plan.elisions.get(node.seq);
      messages.push(elision === void 0 ? message : elideMessage(message, elision));
    }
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
function spanKindOf(event) {
  const kind = kindOf(event);
  return kind === "user" || kind === "assistant" || kind === "tool" || kind === "compaction" ? kind : null;
}
__name(spanKindOf, "spanKindOf");
function blocksText(blocks) {
  return blocks.filter((block) => block.type === "text").map((block) => block.text).join("");
}
__name(blocksText, "blocksText");
function withPreviousSummary(instruction, previousSummary) {
  return previousSummary === void 0 || previousSummary === "" ? instruction : `<previous-summary>
${previousSummary}
</previous-summary>

${instruction}`;
}
__name(withPreviousSummary, "withPreviousSummary");
function windowInput(input, previousSummary, messages = input.messages) {
  return {
    messages,
    ...input.tools === void 0 ? {} : { tools: input.tools },
    instruction: withPreviousSummary(input.instruction, previousSummary)
  };
}
__name(windowInput, "windowInput");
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
  AUTO_SHAKE,
  MANUAL_SHAKE,
  RESCUE_SHAKE,
  SUPERSEDED_NOTICE,
  TreeCompactionEngine,
  TreeCompactionEngine as default,
  planShake,
  planSupersede
};
