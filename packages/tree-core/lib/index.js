var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// packages/tree-core/src/tree.ts
var EMPTY_TREE = { nodes: [], cursor: null, jumps: [], shadows: [], unshadows: [] };
var OPEN_END = Number.MAX_SAFE_INTEGER;
var PREVIEW_LIMIT = 160;
function factsOf(event) {
  return event;
}
__name(factsOf, "factsOf");
function asRecord(value) {
  return typeof value === "object" && value !== null ? value : void 0;
}
__name(asRecord, "asRecord");
function textOf(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textOf).join(" ");
  const record = asRecord(value);
  if (record === void 0) return "";
  if (record["type"] === "reasoning" || record["type"] === "thinking") return "";
  if (typeof record["text"] === "string") return record["text"];
  if (typeof record["name"] === "string") return record["name"];
  return "content" in record ? textOf(record["content"]) : "";
}
__name(textOf, "textOf");
function snippet(text) {
  return text.replace(/\s+/gu, " ").trim().slice(0, PREVIEW_LIMIT);
}
__name(snippet, "snippet");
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
function previewOf(event) {
  const facts = factsOf(event);
  if (facts.type === "compaction/summary") {
    const record = asRecord(facts.data);
    return record === void 0 || !("summary" in record) ? "" : snippet(textOf(record["summary"]));
  }
  if (facts.type === "user/message") {
    const text2 = snippet(textOf(asRecord(facts.data)?.["content"]));
    return text2 === "" ? "(no content)" : text2;
  }
  if (facts.type !== "assistant/message" && facts.type !== "tool/result") return "";
  const message = asRecord(asRecord(facts.data)?.["message"]);
  const text = snippet(textOf(message?.["content"]));
  if (text !== "") return text;
  if (facts.type === "tool/result") return message?.["isError"] === true ? "(failed)" : "(tool result)";
  return "(no content)";
}
__name(previewOf, "previewOf");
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
function labelOf(event) {
  const facts = factsOf(event);
  if (facts.type !== "plugin:omp-tree/label") return null;
  const record = asRecord(facts.data);
  const node = record?.["node"];
  const label = record?.["label"];
  if (typeof node !== "number" || typeof label !== "string") return null;
  return { node, label };
}
__name(labelOf, "labelOf");
function jumpOf(event) {
  const facts = factsOf(event);
  if (facts.type !== "plugin:omp-tree/jump") return null;
  const node = asRecord(facts.data)?.["node"];
  if (node === null) return { target: null };
  return typeof node === "number" && Number.isSafeInteger(node) ? { target: node } : null;
}
__name(jumpOf, "jumpOf");
function replacedStartOf(event) {
  const op = asRecord(factsOf(event).surfaceOp);
  if (op?.["op"] !== "replace") return null;
  const start = op["startSeq"];
  return typeof start === "number" ? start : null;
}
__name(replacedStartOf, "replacedStartOf");
function parentOf(state, event) {
  const start = replacedStartOf(event);
  if (start === null) return state.cursor;
  return state.nodes.find((node) => node.seq === start)?.parent ?? state.cursor;
}
__name(parentOf, "parentOf");
function applyEvent(state, event) {
  const facts = factsOf(event);
  const jump = jumpOf(event);
  if (jump !== null) {
    const { target } = jump;
    if (target === state.cursor) return state;
    if (target !== null && !state.nodes.some((node) => node.seq === target)) return state;
    return { ...state, cursor: target, jumps: [...state.jumps, { seq: facts.seq, target }] };
  }
  const label = labelOf(event);
  if (label !== null) {
    if (!state.nodes.some((node) => node.seq === label.node)) return state;
    const value = label.label === "" ? null : label.label;
    return { ...state, nodes: state.nodes.map((node) => node.seq === label.node ? { ...node, label: value } : node) };
  }
  if (facts.type === "plugin:omp-tree/shadow") {
    const data = asRecord(facts.data);
    const list = data?.["shadowed"];
    const atSeq = data?.["atSeq"];
    const tokens = data?.["tokens"];
    if (!Array.isArray(list) || typeof atSeq !== "number") return state;
    const added = list.filter((seq) => typeof seq === "number");
    return added.length === 0 ? state : {
      ...state,
      shadows: [...state.shadows, { seq: facts.seq, atSeq, shadowed: added, tokens: typeof tokens === "number" ? tokens : 0 }]
    };
  }
  if (facts.type === "plugin:omp-tree/unshadow") {
    const data = asRecord(facts.data);
    const shadow = data?.["shadow"];
    const target = data?.["target"];
    if (typeof shadow !== "number" || state.unshadows.includes(shadow)) return state;
    if (!state.shadows.some((record) => record.seq === shadow)) return state;
    if (target !== null && typeof target !== "number") return state;
    if (typeof target === "number" && !state.nodes.some((node) => node.seq === target)) return state;
    return { ...state, unshadows: [...state.unshadows, shadow], cursor: target ?? state.cursor };
  }
  const kind = kindOf(event);
  if (kind === null) return state;
  const source = sourceOf(event);
  return {
    nodes: [...state.nodes, { seq: facts.seq, parent: parentOf(state, event), kind, preview: previewOf(event), injected: source !== null, source, label: null }],
    cursor: facts.seq,
    jumps: state.jumps,
    shadows: state.shadows,
    unshadows: state.unshadows
  };
}
__name(applyEvent, "applyEvent");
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
function isBranchPoint(node) {
  return node.kind === "user" && !node.injected || node.kind === "compaction";
}
__name(isBranchPoint, "isBranchPoint");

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
export {
  COMPACTION_INSTRUCTION,
  EMPTY_TREE,
  OPEN_END,
  TURN_PREFIX_INSTRUCTION,
  applyEvent,
  factsOf,
  frameSummary,
  injectedOf,
  isBranchPoint,
  keepRanges,
  kindOf,
  onBranch,
  previewOf,
  selectSpan,
  sourceOf
};
