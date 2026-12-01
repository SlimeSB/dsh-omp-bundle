var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// packages/tree-core/src/tree.ts
var EMPTY_TREE = {
  nodes: [],
  cursor: null,
  jumps: [],
  shadows: [],
  unshadows: [],
  calls: {},
  model: null,
  replacements: [],
  elisions: []
};
var OPEN_END = Number.MAX_SAFE_INTEGER;
var PREVIEW_LIMIT = 160;
var CALL_PREVIEW_LIMIT = 40;
var BASH_PREVIEW_LIMIT = 50;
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
function collapsed(text, limit) {
  return text.replace(/\s+/gu, " ").trim().slice(0, limit);
}
__name(collapsed, "collapsed");
function stringOf(value) {
  return typeof value === "string" ? value : void 0;
}
__name(stringOf, "stringOf");
function pathOfArgs(args) {
  return stringOf(args["file_path"]) ?? stringOf(args["path"]);
}
__name(pathOfArgs, "pathOfArgs");
function formatToolCall(name, argsJson) {
  const fallback = `[${name}: ${collapsed(argsJson, CALL_PREVIEW_LIMIT)}]`;
  let parsed;
  try {
    parsed = JSON.parse(argsJson);
  } catch {
    return fallback;
  }
  const args = asRecord(parsed);
  if (args === void 0) return fallback;
  switch (name) {
    case "read": {
      const path = pathOfArgs(args);
      if (path === void 0) return fallback;
      const offset = args["offset"];
      const limit = args["limit"];
      const start = typeof offset === "number" ? offset : 1;
      if (typeof limit !== "number") return typeof offset === "number" ? `[read: ${path}:${start}-]` : `[read: ${path}]`;
      return `[read: ${path}:${start}-${start + limit - 1}]`;
    }
    case "write": {
      const path = pathOfArgs(args);
      return path === void 0 ? fallback : `[write: ${path}]`;
    }
    case "edit": {
      const path = pathOfArgs(args);
      return path === void 0 ? fallback : `[edit: ${path}]`;
    }
    case "bash": {
      const command = stringOf(args["command"]);
      return command === void 0 ? fallback : `[bash: ${collapsed(command, BASH_PREVIEW_LIMIT)}]`;
    }
    case "grep": {
      const pattern = stringOf(args["pattern"]);
      return pattern === void 0 ? fallback : `[grep: /${pattern}/ in ${pathOfArgs(args) ?? "."}]`;
    }
    case "glob": {
      const pattern = stringOf(args["pattern"]);
      return pattern === void 0 ? fallback : `[glob: ${pattern}]`;
    }
    case "ls":
      return `[ls: ${pathOfArgs(args) ?? "."}]`;
    default:
      return fallback;
  }
}
__name(formatToolCall, "formatToolCall");
function stripBranchSummary(text) {
  return text.replace(/^\s*<branch-summary>\s*/u, "").replace(/\s*<\/branch-summary>\s*$/u, "");
}
__name(stripBranchSummary, "stripBranchSummary");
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
function previewOf(event, calls = {}) {
  const facts = factsOf(event);
  if (facts.type === "compaction/summary") {
    const record = asRecord(facts.data);
    return record === void 0 || !("summary" in record) ? "" : snippet(textOf(record["summary"]));
  }
  if (facts.type === "user/message") {
    const raw = textOf(asRecord(facts.data)?.["content"]);
    const text = snippet(sourceOf(event) === "omp-tree/branch-summary" ? stripBranchSummary(raw) : raw);
    return text === "" ? "(no content)" : text;
  }
  if (facts.type === "developer/message" || facts.type === "system/message") {
    const message = asRecord(asRecord(facts.data)?.["message"]);
    const text = snippet(textOf(message?.["content"]));
    return text === "" ? "(no content)" : text;
  }
  if (facts.type === "tool/result") {
    const message = asRecord(asRecord(facts.data)?.["message"]);
    const callId = message?.["toolCallId"];
    if (typeof callId === "string") {
      const label = calls[callId];
      if (label !== void 0) return label;
    }
    const text = snippet(textOf(message?.["content"]));
    if (text !== "") return text;
    return message?.["isError"] === true ? "(failed)" : "(tool result)";
  }
  if (facts.type === "assistant/message") {
    const message = asRecord(asRecord(facts.data)?.["message"]);
    const text = snippet(textOf(message?.["content"]));
    return text === "" ? "(no content)" : text;
  }
  return "";
}
__name(previewOf, "previewOf");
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
function elisionOf(event) {
  const facts = factsOf(event);
  if (facts.type !== "plugin:omp-tree/elide") return null;
  const data = asRecord(facts.data);
  const node = data?.["node"];
  const tokens = data?.["tokens"];
  const preview = data?.["preview"];
  if (typeof node !== "number" || typeof tokens !== "number" || typeof preview !== "string") return null;
  if (data?.["kind"] === "tool-result") {
    const replacement = data["replacement"];
    if (typeof replacement !== "string") return null;
    return { node, kind: "tool-result", replacement, tokens, preview };
  }
  if (data?.["kind"] !== "text") return null;
  const raw = data["regions"];
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const regions = [];
  for (const item of raw) {
    const region = asRecord(item);
    const block = region?.["block"];
    const start = region?.["start"];
    const end = region?.["end"];
    const replacement = region?.["replacement"];
    if (typeof block !== "number" || typeof start !== "number" || typeof end !== "number" || typeof replacement !== "string") return null;
    if (start > end) return null;
    regions.push({ block, start, end, replacement });
  }
  return { node, kind: "text", regions, tokens, preview };
}
__name(elisionOf, "elisionOf");
function jumpOf(event) {
  const facts = factsOf(event);
  if (facts.type !== "plugin:omp-tree/jump") return null;
  const node = asRecord(facts.data)?.["node"];
  if (node === null) return { target: null };
  return typeof node === "number" && Number.isSafeInteger(node) ? { target: node } : null;
}
__name(jumpOf, "jumpOf");
function replacedRangeOf(event) {
  const op = asRecord(factsOf(event).surfaceOp);
  if (op?.["op"] !== "replace") return null;
  const start = op["startSeq"];
  const end = op["endSeq"];
  if (typeof start !== "number" || typeof end !== "number" || end < start) return null;
  return { start, end };
}
__name(replacedRangeOf, "replacedRangeOf");
function parentOf(state, event) {
  const range = replacedRangeOf(event);
  if (range === null) return state.cursor;
  return state.nodes.find((node) => node.seq === range.start)?.parent ?? state.cursor;
}
__name(parentOf, "parentOf");
function withoutCall(calls, callId) {
  if (typeof callId !== "string" || !Object.hasOwn(calls, callId)) return calls;
  const next = {};
  for (const [id, label] of Object.entries(calls)) if (id !== callId) next[id] = label;
  return next;
}
__name(withoutCall, "withoutCall");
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
    const target = state.nodes.find((node) => node.seq === label.node);
    if (target === void 0) return state;
    const value = label.label === "" ? null : label.label;
    if (target.label === value) return state;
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
  const elision = elisionOf(event);
  if (elision !== null) {
    if (!state.nodes.some((node) => node.seq === elision.node)) return state;
    return {
      ...state,
      nodes: state.nodes.map((node) => node.seq === elision.node ? { ...node, preview: elision.preview } : node),
      elisions: [...state.elisions, { seq: facts.seq, ...elision }]
    };
  }
  if (facts.type === "plugin:omp-tree/short-summary") {
    const data = asRecord(facts.data);
    const summary = data?.["summary"];
    const text = data?.["text"];
    if (typeof summary !== "number" || typeof text !== "string") return state;
    if (!state.nodes.some((node) => node.seq === summary && node.kind === "compaction")) return state;
    return { ...state, nodes: state.nodes.map((node) => node.seq === summary ? { ...node, preview: snippet(text) } : node) };
  }
  if (facts.type === "request/header") {
    const header = asRecord(asRecord(facts.data)?.["header"]);
    const config = asRecord(header?.["config"]);
    const provider = config?.["provider"];
    const model = config?.["model"];
    if (typeof provider !== "string" || typeof model !== "string") return state;
    const key = `${provider}/${model}`;
    if (key === state.model) return state;
    return {
      ...state,
      nodes: [...state.nodes, { seq: facts.seq, parent: state.cursor, kind: "model", preview: `[model: ${key}]`, injected: false, source: null, label: null }],
      cursor: facts.seq,
      model: key
    };
  }
  if (facts.type === "tool/call") {
    const data = asRecord(facts.data);
    const callId = data?.["callId"];
    const name = data?.["name"];
    const args = data?.["arguments"];
    if (typeof callId !== "string" || typeof name !== "string" || typeof args !== "string") return state;
    return { ...state, calls: { ...state.calls, [callId]: formatToolCall(name, args) } };
  }
  const range = replacedRangeOf(event);
  const replacements = range === null ? state.replacements : [...state.replacements, { seq: facts.seq, ...range }];
  const kind = kindOf(event);
  if (kind === null) {
    return replacements === state.replacements ? state : { ...state, replacements };
  }
  const source = sourceOf(event);
  const preview = previewOf(event, state.calls);
  const calls = kind === "tool" ? withoutCall(state.calls, asRecord(asRecord(facts.data)?.["message"])?.["toolCallId"]) : state.calls;
  const replacedBeforeLeaf = range !== null && state.nodes.some((node) => node.parent !== null && node.parent >= range.start && node.parent <= range.end);
  return {
    ...state,
    nodes: [...state.nodes, { seq: facts.seq, parent: parentOf(state, event), kind, preview, injected: source !== null, source, label: null }],
    cursor: replacedBeforeLeaf ? state.cursor : facts.seq,
    calls,
    replacements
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
function branchVisibility(state) {
  const ranges = keepRanges(state);
  const cancelled = new Set(state.unshadows);
  const shadows = state.shadows.filter((shadow) => !cancelled.has(shadow.seq) && onBranch(ranges, shadow.atSeq));
  const hidden = /* @__PURE__ */ new Set();
  for (const shadow of shadows) for (const seq of shadow.shadowed) hidden.add(seq);
  return { ranges, cancelled, replaced: replacedSetOf(state, ranges), hidden, shadows };
}
__name(branchVisibility, "branchVisibility");
function replacedSetOf(state, ranges) {
  const hidden = /* @__PURE__ */ new Set();
  for (const replacement of state.replacements) {
    if (!onBranch(ranges, replacement.seq)) continue;
    for (let seq = replacement.start; seq <= replacement.end; seq += 1) hidden.add(seq);
  }
  return hidden;
}
__name(replacedSetOf, "replacedSetOf");
function elisionsOf(state) {
  const ranges = keepRanges(state);
  return state.elisions.filter((elision) => onBranch(ranges, elision.seq));
}
__name(elisionsOf, "elisionsOf");
function replacedOf(state) {
  return [...replacedSetOf(state, keepRanges(state))].sort((left, right) => left - right);
}
__name(replacedOf, "replacedOf");
function parentsOf(state) {
  const ranges = keepRanges(state);
  const hidden = replacedSetOf(state, ranges);
  const replacements = state.replacements.filter((replacement) => onBranch(ranges, replacement.seq));
  const rawParent = new Map(state.nodes.map((node) => [node.seq, node.parent]));
  const replacementOf = /* @__PURE__ */ __name((seq) => {
    for (let at = replacements.length - 1; at >= 0; at -= 1) {
      const replacement = replacements[at];
      if (replacement !== void 0 && seq >= replacement.start && seq <= replacement.end) return replacement.seq;
    }
    return void 0;
  }, "replacementOf");
  const descendsFrom = /* @__PURE__ */ __name((start, target) => {
    let current = start;
    const seen = /* @__PURE__ */ new Set();
    while (current !== null && !seen.has(current)) {
      if (current === target) return true;
      seen.add(current);
      current = rawParent.get(current) ?? null;
    }
    return false;
  }, "descendsFrom");
  const resolve = /* @__PURE__ */ __name((parent, child) => {
    let current = parent;
    const seen = /* @__PURE__ */ new Set();
    while (current !== null) {
      const replacement = replacementOf(current);
      if (replacement === void 0 || seen.has(current)) return current;
      if (descendsFrom(replacement, child)) return rawParent.get(current) ?? null;
      seen.add(current);
      current = replacement;
    }
    return null;
  }, "resolve");
  const parents = /* @__PURE__ */ new Map();
  for (const node of state.nodes) {
    if (hidden.has(node.seq)) continue;
    parents.set(node.seq, resolve(node.parent, node.seq));
  }
  return parents;
}
__name(parentsOf, "parentsOf");

// packages/tree-core/src/elide.ts
var PREVIEW_LIMIT2 = 160;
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
  const text = message.content.filter((block) => block.type === "text").map((block) => block.text).join("\n").replace(/\s+/gu, " ").trim().slice(0, PREVIEW_LIMIT2);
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
export {
  COMPACTION_INSTRUCTION,
  EMPTY_TREE,
  OPEN_END,
  SHORT_SUMMARY_INSTRUCTION,
  TURN_PREFIX_INSTRUCTION,
  UPDATE_COMPACTION_INSTRUCTION,
  applyEvent,
  branchVisibility,
  elideMessage,
  elisionsOf,
  factsOf,
  filesBlock,
  filesFromEvents,
  filesFromSummary,
  filesOf,
  formatToolCall,
  frameSummary,
  injectedOf,
  keepRanges,
  kindOf,
  mergeFiles,
  onBranch,
  parentsOf,
  previewOf,
  previewOfMessage,
  replacedOf,
  scanTextBlocks,
  selectSpan,
  sourceOf,
  withoutFilesBlock
};
