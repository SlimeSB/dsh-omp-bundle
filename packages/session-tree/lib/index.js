var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __knownSymbol = (name, symbol) => (symbol = Symbol[name]) ? symbol : Symbol.for("Symbol." + name);
var __typeError = (msg) => {
  throw TypeError(msg);
};
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });
var __decoratorStart = (base) => [, , , __create(base?.[__knownSymbol("metadata")] ?? null)];
var __decoratorStrings = ["class", "method", "getter", "setter", "accessor", "field", "value", "get", "set"];
var __expectFn = (fn) => fn !== void 0 && typeof fn !== "function" ? __typeError("Function expected") : fn;
var __decoratorContext = (kind, name, done, metadata, fns) => ({ kind: __decoratorStrings[kind], name, metadata, addInitializer: (fn) => done._ ? __typeError("Already initialized") : fns.push(__expectFn(fn || null)) });
var __decoratorMetadata = (array, target) => __defNormalProp(target, __knownSymbol("metadata"), array[3]);
var __runInitializers = (array, flags, self, value) => {
  for (var i = 0, fns = array[flags >> 1], n = fns && fns.length; i < n; i++) flags & 1 ? fns[i].call(self) : value = fns[i].call(self, value);
  return value;
};
var __decorateElement = (array, flags, name, decorators, target, extra) => {
  var fn, it, done, ctx, access, k = flags & 7, s = !!(flags & 8), p = !!(flags & 16);
  var j = k > 3 ? array.length + 1 : k ? s ? 1 : 2 : 0, key = __decoratorStrings[k + 5];
  var initializers = k > 3 && (array[j - 1] = []), extraInitializers = array[j] || (array[j] = []);
  var desc = k && (!p && !s && (target = target.prototype), k < 5 && (k > 3 || !p) && __getOwnPropDesc(k < 4 ? target : { get [name]() {
    return __privateGet(this, extra);
  }, set [name](x) {
    return __privateSet(this, extra, x);
  } }, name));
  k ? p && k < 4 && __name(extra, (k > 2 ? "set " : k > 1 ? "get " : "") + name) : __name(target, name);
  for (var i = decorators.length - 1; i >= 0; i--) {
    ctx = __decoratorContext(k, name, done = {}, array[3], extraInitializers);
    if (k) {
      ctx.static = s, ctx.private = p, access = ctx.access = { has: p ? (x) => __privateIn(target, x) : (x) => name in x };
      if (k ^ 3) access.get = p ? (x) => (k ^ 1 ? __privateGet : __privateMethod)(x, target, k ^ 4 ? extra : desc.get) : (x) => x[name];
      if (k > 2) access.set = p ? (x, y) => __privateSet(x, target, y, k ^ 4 ? extra : desc.set) : (x, y) => x[name] = y;
    }
    it = (0, decorators[i])(k ? k < 4 ? p ? extra : desc[key] : k > 4 ? void 0 : { get: desc.get, set: desc.set } : target, ctx), done._ = 1;
    if (k ^ 4 || it === void 0) __expectFn(it) && (k > 4 ? initializers.unshift(it) : k ? p ? extra = it : desc[key] = it : target = it);
    else if (typeof it !== "object" || it === null) __typeError("Object expected");
    else __expectFn(fn = it.get) && (desc.get = fn), __expectFn(fn = it.set) && (desc.set = fn), __expectFn(fn = it.init) && initializers.unshift(fn);
  }
  return k || __decoratorMetadata(array, target), desc && __defProp(target, name, desc), p ? k ^ 4 ? extra : desc : target;
};
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
var __accessCheck = (obj, member, msg) => member.has(obj) || __typeError("Cannot " + msg);
var __privateIn = (member, obj) => Object(obj) !== obj ? __typeError('Cannot use the "in" operator on this value') : member.has(obj);
var __privateGet = (obj, member, getter) => (__accessCheck(obj, member, "read from private field"), getter ? getter.call(obj) : member.get(obj));
var __privateSet = (obj, member, value, setter) => (__accessCheck(obj, member, "write to private field"), setter ? setter.call(obj, value) : member.set(obj, value), value);
var __privateMethod = (obj, member, method) => (__accessCheck(obj, member, "access private method"), method);

// packages/session-tree/src/index.ts
import { Service } from "@deepseek-ai/cordis";
import { appendPluginRecord as appendPluginRecord2 } from "@deepseek-ai/dsh-session";
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import z from "@deepseek-ai/schemastery";
import { z as zod } from "zod";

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

// packages/tree-core/src/elide.ts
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

// packages/tree-core/src/prompt.ts
var OPEN_TAG = "<compacted-summary>";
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

// packages/session-tree/src/index.ts
import { createUserMessage as createUserMessage2 } from "@deepseek-ai/dsh-llm";

// packages/session-tree/src/view.ts
import { Session, foldRequestHeader } from "@deepseek-ai/dsh-session";
import { freezeMessage } from "@deepseek-ai/dsh-llm";
import { deepFreeze as deepFreeze2 } from "@deepseek-ai/dsh-util-values";
var treeCaches = /* @__PURE__ */ new WeakMap();
var viewCaches = /* @__PURE__ */ new WeakMap();
var surfaceDescriptor = Object.getOwnPropertyDescriptor(Session.prototype, "surface");
var prototypeDeriveMessages = Session.prototype.deriveMessages;
var prototypeRequestHeader = Session.prototype.requestHeader;
var prototypeRequestContext = Session.prototype.requestContext;
var prototypeToolHistory = Session.prototype.toolHistory;
function realSurfaceOf(session) {
  const read = surfaceDescriptor?.get?.call(session);
  if (read === null || typeof read !== "object") throw new Error("omp-session-tree: Session.surface is not an accessor");
  return read;
}
__name(realSurfaceOf, "realSurfaceOf");
function treeOf(session) {
  const end = session.seq;
  const cached = treeCaches.get(session);
  let state = cached?.state ?? EMPTY_TREE;
  let at = cached?.seq ?? 0;
  for (; at < end; at += 1) {
    const event = session.eventAt(at);
    if (event !== void 0) state = applyEvent(state, event);
  }
  treeCaches.set(session, { seq: end, state });
  return state;
}
__name(treeOf, "treeOf");
function shadowOf(event) {
  const facts = factsOf(event);
  if (facts.type !== "plugin:omp-tree/shadow") return void 0;
  const data = facts.data;
  if (typeof data !== "object" || data === null || !("atSeq" in data) || !("shadowed" in data)) return void 0;
  const atSeq = data.atSeq;
  const shadowed = data.shadowed;
  if (typeof atSeq !== "number" || !Array.isArray(shadowed)) return void 0;
  return {
    atSeq,
    shadowed: shadowed.filter((seq) => typeof seq === "number")
  };
}
__name(shadowOf, "shadowOf");
function replaceOpOf(op) {
  if (typeof op !== "object" || op === null || !("op" in op) || op.op !== "replace") return void 0;
  if (!("startSeq" in op) || !("endSeq" in op)) return void 0;
  const start = op.startSeq;
  const end = op.endSeq;
  if (typeof start !== "number" || typeof end !== "number") return void 0;
  return { start, end };
}
__name(replaceOpOf, "replaceOpOf");
function foldNodes(events, into, skip) {
  let replaceGeneration = 0;
  let contentGeneration = 0;
  const reindex = /* @__PURE__ */ __name(() => new Map(into.map((seq, index) => [seq, index])), "reindex");
  let positions = reindex();
  for (const event of events) {
    const shadow = shadowOf(event);
    if (shadow !== void 0) {
      if (skip.has(shadow.atSeq)) continue;
      const shadowed = new Set(shadow.shadowed);
      const found = shadow.shadowed.map((seq) => positions.get(seq)).filter((index) => index !== void 0);
      if (found.length > 0) {
        const first = Math.min(...found);
        const kept = into.filter((seq) => seq !== shadow.atSeq && !shadowed.has(seq));
        kept.splice(first, 0, shadow.atSeq);
        into.length = 0;
        into.push(...kept);
        positions = reindex();
      }
      replaceGeneration += 1;
      contentGeneration += 1;
      continue;
    }
    const op = replaceOpOf(factsOf(event).surfaceOp);
    if (op === void 0) {
      if (factsOf(event).surfaceOp === "append" && !skip.has(event.seq)) {
        into.push(event.seq);
        positions.set(event.seq, into.length - 1);
      }
      continue;
    }
    const start = positions.get(op.start);
    const end = positions.get(op.end);
    if (start === void 0 || end === void 0 || end < start) continue;
    into.splice(start, end - start + 1, event.seq);
    positions = reindex();
    replaceGeneration += 1;
    contentGeneration += 1;
  }
  return { replaceGeneration, contentGeneration };
}
__name(foldNodes, "foldNodes");
function stripUnpairedToolCalls(messages) {
  const answered = /* @__PURE__ */ new Set();
  for (const message of messages) if (message.role === "tool") answered.add(message.toolCallId);
  const out = [];
  for (const message of messages) {
    if (message.role !== "assistant") {
      out.push(message);
      continue;
    }
    const content = message.content.filter((block) => block.type !== "tool-call" || answered.has(block.id));
    if (content.length === message.content.length) {
      out.push(message);
      continue;
    }
    if (content.length === 0) continue;
    out.push(freezeMessage({ ...message, content }));
  }
  return out;
}
__name(stripUnpairedToolCalls, "stripUnpairedToolCalls");
function buildView(session, events, skip, elisions) {
  const nodes = [];
  const counters = foldNodes(events, nodes, skip);
  const bySeq = /* @__PURE__ */ new Map();
  for (const event of events) bySeq.set(event.seq, event);
  const elided = /* @__PURE__ */ new Map();
  for (const elision of elisions) elided.set(elision.node, elision);
  const messages = [];
  const systemNodes = [];
  for (const seq of nodes) {
    const event = bySeq.get(seq);
    if (event === void 0) continue;
    const message = session.deriveEventMessage(event);
    if (message !== null) {
      const elision = elided.get(seq);
      messages.push(elision === void 0 ? message : freezeMessage(elideMessage(message, elision)));
    }
    if (event.type === "system/message") systemNodes.push({ seq, isEmpty: event.data.message.content.length === 0 });
  }
  const history = new BranchToolHistory();
  for (const event of events) history.apply(event);
  const real = realSurfaceOf(session);
  const surface = {
    nodes,
    systemNodes,
    replaceGeneration: real.replaceGeneration + counters.replaceGeneration,
    contentGeneration: real.contentGeneration + counters.contentGeneration
  };
  const lastContext = events.filter((event) => event.type === "request/context").at(-1);
  return {
    surface,
    messages: stripUnpairedToolCalls(messages),
    header: foldRequestHeader(events),
    context: lastContext?.type === "request/context" ? lastContext.data : void 0,
    toolHistory: history.snapshot()
  };
}
__name(buildView, "buildView");
function viewOf(session) {
  const state = treeOf(session);
  if (state.jumps.length === 0 && state.shadows.length === 0 && state.elisions.length === 0) return void 0;
  const key = `${session.seq}:${state.cursor}:${state.unshadows.join(",")}`;
  const cached = viewCaches.get(session);
  if (cached?.key === key) return cached.view;
  const visibility = branchVisibility(state);
  const replay = new Set(visibility.shadows.map((shadow) => shadow.seq));
  const skip = new Set(state.shadows.filter((shadow) => visibility.cancelled.has(shadow.seq)).map((shadow) => shadow.atSeq));
  const events = [];
  for (let at = 0; at < session.seq; at += 1) {
    if (!onBranch(visibility.ranges, at) && !replay.has(at)) continue;
    const event = session.eventAt(at);
    if (event !== void 0) events.push(event);
  }
  const view = buildView(session, events, skip, elisionsOf(state));
  viewCaches.set(session, { key, view });
  return view;
}
__name(viewOf, "viewOf");
var installed = /* @__PURE__ */ new WeakMap();
function patchSession(session) {
  const descriptors = /* @__PURE__ */ new Map();
  const install = /* @__PURE__ */ __name((key, descriptor) => {
    Object.defineProperty(session, key, descriptor);
    descriptors.set(key, descriptor);
  }, "install");
  install("surface", {
    configurable: true,
    get() {
      return viewOf(this)?.surface ?? realSurfaceOf(this);
    }
  });
  install("deriveMessages", {
    configurable: true,
    writable: true,
    value() {
      const view = viewOf(this);
      return view === void 0 ? prototypeDeriveMessages.call(this) : [...view.messages];
    }
  });
  install("requestHeader", {
    configurable: true,
    writable: true,
    value() {
      const view = viewOf(this);
      return view?.header ?? prototypeRequestHeader.call(this);
    }
  });
  install("requestContext", {
    configurable: true,
    writable: true,
    value() {
      const view = viewOf(this);
      return view === void 0 ? prototypeRequestContext.call(this) : view.context;
    }
  });
  install("toolHistory", {
    configurable: true,
    writable: true,
    value() {
      const view = viewOf(this);
      return view === void 0 ? prototypeToolHistory.call(this) : view.toolHistory;
    }
  });
  installed.set(session, descriptors);
}
__name(patchSession, "patchSession");
function installBranchView(ctx) {
  const patched = /* @__PURE__ */ new Set();
  const patch = /* @__PURE__ */ __name((session) => {
    if (patched.has(session)) return;
    patched.add(session);
    patchSession(session);
  }, "patch");
  const unpatch = /* @__PURE__ */ __name((session) => {
    if (!patched.delete(session)) return;
    const descriptors = installed.get(session);
    if (descriptors === void 0) return;
    for (const [key, ours] of descriptors) {
      const current = Object.getOwnPropertyDescriptor(session, key);
      if (current === void 0) continue;
      if (current.get !== ours.get || current.set !== ours.set || current.value !== ours.value) continue;
      Reflect.deleteProperty(session, key);
    }
    installed.delete(session);
  }, "unpatch");
  for (const session of ctx.sessions.list()) patch(session);
  const offCreated = ctx.on("session/created", patch);
  const offDisposed = ctx.on("session/disposed", unpatch);
  const hadOwnPrepare = Object.hasOwn(ctx.sessions, "prepare");
  const prepare = ctx.sessions.prepare;
  const prepareBound = prepare.bind(ctx.sessions);
  let live = true;
  const wrapper = /* @__PURE__ */ __name(((...args) => {
    const session = prepareBound(...args);
    if (live) patch(session);
    return session;
  }), "wrapper");
  ctx.sessions.prepare = wrapper;
  return () => {
    live = false;
    if (ctx.sessions.prepare === wrapper) {
      if (hadOwnPrepare) ctx.sessions.prepare = prepare;
      else Reflect.deleteProperty(ctx.sessions, "prepare");
    }
    offCreated();
    offDisposed();
    for (const session of [...patched]) unpatch(session);
  };
}
__name(installBranchView, "installBranchView");
var BranchToolHistory = class {
  static {
    __name(this, "BranchToolHistory");
  }
  headers = /* @__PURE__ */ new Map();
  declared = /* @__PURE__ */ new Map();
  active = [];
  available = /* @__PURE__ */ new Set();
  baselineSeq;
  history = deepFreeze2({ tools: [], updates: [] });
  apply(event) {
    if (event.type === "request/header") {
      const tools = event.data.header.tools ?? [];
      this.headers.set(event.seq, tools);
      const redeclared = tools.some((tool) => {
        const before = this.declared.get(tool.name);
        return before !== void 0 && JSON.stringify(before) !== JSON.stringify(tool);
      });
      if (this.baselineSeq === void 0 || event.data.reason === "series" || event.data.startsSeries || redeclared) {
        this.baselineSeq = event.seq;
        this.declared = new Map(tools.map((tool) => [tool.name, tool]));
        this.history = deepFreeze2({ tools, updates: [] });
        this.available = new Set(tools.map((tool) => tool.name));
      }
      this.active = tools;
      return;
    }
    if (event.type !== "developer/message") return;
    const { message, headerSeq } = event.data;
    const definitions = headerSeq === void 0 ? [] : this.headers.get(headerSeq);
    const additions = message.content.flatMap((block) => {
      if (block.type !== "tool-addition") return [];
      const tool = definitions?.find((candidate) => candidate.name === block.toolName);
      if (tool === void 0) throw new Error(`tool history: missing definition for ${block.toolName}`);
      return [tool];
    });
    for (const tool of additions) this.declared.set(tool.name, tool);
    for (const block of message.content) {
      if (block.type === "tool-addition") this.available.add(block.toolName);
      else if (block.type === "tool-removal") this.available.delete(block.toolName);
    }
    this.history = deepFreeze2({
      tools: this.history.tools,
      updates: [...this.history.updates, { messageId: message.id, additions }]
    });
  }
  snapshot() {
    if (this.active.length !== this.available.size || this.active.some((tool) => !this.available.has(tool.name))) {
      return deepFreeze2({ tools: this.active, updates: [] });
    }
    return this.history;
  }
};

// packages/session-tree/src/tools.ts
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import { appendPluginRecord } from "@deepseek-ai/dsh-session";
import { defineTool } from "@deepseek-ai/dsh-tools";
var CHECKPOINT_REMINDER = "You are in an active checkpoint. You MUST call rewind with your investigation findings before yielding.";
var REWIND_PREAMBLE = "Checkpoint called and rewound. Report retained below. Need explore again \u2192 new `checkpoint`.";
function recordOf(value) {
  return typeof value === "object" && value !== null ? value : void 0;
}
__name(recordOf, "recordOf");
function checkpointStateOf(session) {
  let active = null;
  let pending = null;
  let completed = false;
  const ranges = keepRanges(treeOf(session));
  for (let at = 0; at < session.seq; at += 1) {
    const event = session.eventAt(at);
    if (event === void 0) continue;
    const facts = factsOf(event);
    if (!onBranch(ranges, facts.seq)) continue;
    if (facts.type === "plugin:omp-tree/checkpoint") {
      const data = recordOf(facts.data);
      const node = data?.["node"];
      const call = data?.["call"];
      const goal = data?.["goal"];
      const startedAt = data?.["startedAt"];
      if ((node === null || typeof node === "number") && typeof call === "string" && typeof goal === "string" && typeof startedAt === "string") {
        active = { seq: facts.seq, node, call, goal, startedAt };
        pending = null;
        completed = false;
      }
      continue;
    }
    const checkpoint = recordOf(facts.data)?.["checkpoint"];
    if (active === null || checkpoint !== active.seq) continue;
    if (facts.type === "plugin:omp-tree/rewind") {
      const report = recordOf(facts.data)?.["report"];
      if (typeof report === "string") pending = report;
    } else if (facts.type === "plugin:omp-tree/rewind-done") {
      active = null;
      pending = null;
      completed = true;
    }
  }
  return { active, pending, completed };
}
__name(checkpointStateOf, "checkpointStateOf");
function resultNodeOf(session, call) {
  for (const seq of session.surface.nodes) {
    const event = session.eventAt(seq);
    if (event?.type !== "tool/result") continue;
    if (String(event.data.message.toolCallId) === call) return seq;
  }
  return null;
}
__name(resultNodeOf, "resultNodeOf");
function applyRewind(ctx, agent, state) {
  const checkpoint = state.active;
  if (checkpoint === null || state.pending === null) return;
  const session = agent.session;
  const target = resultNodeOf(session, checkpoint.call) ?? checkpoint.node;
  if (target !== treeOf(session).cursor) appendPluginRecord(session, "plugin:omp-tree/jump", { node: target });
  session.append("user/message", createUserMessage({
    content: [{ type: "text", text: `<branch-summary>
${REWIND_PREAMBLE}

Report:
${state.pending}
</branch-summary>` }],
    source: { kind: "omp-tree/branch-summary" }
  }), { surfaceOp: "append" });
  appendPluginRecord(session, "plugin:omp-tree/rewind-done", { checkpoint: checkpoint.seq });
  ctx.logger.info(`omp-session-tree: rewound session ${session.id} to checkpoint ${checkpoint.seq}`);
}
__name(applyRewind, "applyRewind");
function registerTreeTools(ctx, enabled) {
  if (!enabled) return;
  const reminded = /* @__PURE__ */ new WeakMap();
  ctx.effect(() => ctx.tools.register(defineTool({
    name: "checkpoint",
    description: "Context checkpoint before exploratory work; a later rewind keeps only the report. MUST rewind before yielding after starting a checkpoint. NEVER start one while another is active.",
    parameters: {
      goal: { type: "string", required: true, description: "investigation goal" }
    },
    output: {
      schema: {
        type: "object",
        properties: {
          goal: { type: "string", required: true },
          startedAt: { type: "string", required: true }
        },
        additionalProperties: false
      },
      render: /* @__PURE__ */ __name((_args, value) => [{ type: "text", text: `Checkpoint: ${value.goal}
Finish exploration and formulate findings.` }], "render")
    },
    async execute(args, exec) {
      const agent = exec.agent;
      if (agent === void 0) throw new Error("checkpoint requires an agent");
      const session = agent.session;
      if (checkpointStateOf(session).active !== null) throw new Error("Checkpoint already active.");
      const startedAt = (/* @__PURE__ */ new Date()).toISOString();
      appendPluginRecord(session, "plugin:omp-tree/checkpoint", {
        goal: args.goal,
        call: String(exec.callId),
        node: treeOf(session).cursor,
        startedAt
      });
      return { goal: args.goal, startedAt };
    }
  })), "omp-session-tree: checkpoint tool");
  ctx.effect(() => ctx.tools.register(defineTool({
    name: "rewind",
    description: "End the active checkpoint: rewind the branch to it, replacing the intermediate exploration with your report.",
    parameters: {
      report: { type: "string", required: true, description: "what the investigation found" }
    },
    output: {
      schema: {
        type: "object",
        properties: {
          report: { type: "string", required: true },
          rewound: { type: "boolean", required: true }
        },
        additionalProperties: false
      },
      render: /* @__PURE__ */ __name(() => [{ type: "text", text: "Rewind requested.\nReport captured for context replacement." }], "render")
    },
    async execute(args, exec) {
      const agent = exec.agent;
      if (agent === void 0) throw new Error("rewind requires an agent");
      const session = agent.session;
      const state = checkpointStateOf(session);
      if (state.active === null) {
        throw new Error(state.completed ? "Checkpoint already completed; continue from the retained rewind report instead of calling rewind again." : "No active checkpoint. Create a checkpoint before calling rewind.");
      }
      if (state.pending !== null) throw new Error("Rewind already requested; it applies before the next step.");
      if (args.report.trim() === "") throw new Error("Report cannot be empty.");
      appendPluginRecord(session, "plugin:omp-tree/rewind", { checkpoint: state.active.seq, report: args.report });
      return { report: args.report, rewound: true };
    }
  })), "omp-session-tree: rewind tool");
  ctx.on("agent/pre-step", async ({ agent, signal }, next) => {
    if (!signal.aborted) {
      try {
        applyRewind(ctx, agent, checkpointStateOf(agent.session));
      } catch (error) {
        ctx.logger.warn(`omp-session-tree: rewind failed: ${String(error)}`);
      }
    }
    return next();
  });
  ctx.on("agent/turn-stopping", ({ agent }) => {
    let state = checkpointStateOf(agent.session);
    if (state.pending !== null) {
      try {
        applyRewind(ctx, agent, state);
        state = checkpointStateOf(agent.session);
      } catch (error) {
        ctx.logger.warn(`omp-session-tree: rewind failed: ${String(error)}`);
      }
    }
    const active = state.active;
    if (active === null || state.pending !== null) {
      reminded.delete(agent.session);
      return;
    }
    if (reminded.get(agent.session) === active.seq) return;
    reminded.set(agent.session, active.seq);
    try {
      agent.steer(createUserMessage({
        content: [{ type: "text", text: CHECKPOINT_REMINDER }],
        source: { kind: "omp-tree/checkpoint-reminder" }
      }));
    } catch (error) {
      ctx.logger.warn(`omp-session-tree: checkpoint reminder failed: ${String(error)}`);
    }
  });
}
__name(registerTreeTools, "registerTreeTools");

// packages/session-tree/src/index.ts
var BRANCH_SUMMARY_INSTRUCTION = "Summarize the abandoned branch for the next turn: what was attempted, what was decided, which files changed, and what remains open. Plain text only.";
var BRANCH_SUMMARY_PREAMBLE = "User explored another conversation branch, then returned here.\nExploration summary:";
var SUMMARY_MAX_TOKENS = 2048;
var PREVIEW_MAX_CHARS = 16e3;
var controllers = /* @__PURE__ */ new WeakMap();
function textOfBlocks(blocks) {
  if (!Array.isArray(blocks)) return "";
  return blocks.flatMap((block) => {
    if (typeof block !== "object" || block === null || !("type" in block) || block.type !== "text") return [];
    if (!("text" in block) || typeof block.text !== "string") return [];
    return [block.text];
  }).join("\n");
}
__name(textOfBlocks, "textOfBlocks");
function userTextOf(session, seq) {
  const event = session.eventAt(seq);
  if (event === void 0 || event.type !== "user/message") return null;
  const text = event.data.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n");
  return text === "" ? null : text;
}
__name(userTextOf, "userTextOf");
function abandonedEvents(session, state, leaf) {
  const next = keepRanges({ ...state, jumps: [...state.jumps, { seq: session.seq, target: leaf }] });
  const current = keepRanges(state);
  const events = [];
  for (let at = 0; at < session.seq; at += 1) {
    if (!onBranch(current, at) || onBranch(next, at)) continue;
    const event = session.eventAt(at);
    if (event !== void 0) events.push(event);
  }
  return events;
}
__name(abandonedEvents, "abandonedEvents");
function fitToWindow(ctx, agent, messages, reserveTokens) {
  const meter = ctx.get("tokenMeter");
  const contextWindow = agent.session.requestContext()?.contextWindow;
  if (meter === void 0 || contextWindow === void 0) return messages;
  const budget = contextWindow - reserveTokens;
  const kept = [];
  let total = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message === void 0) continue;
    const tokens = meter.estimateMessage(message);
    if (kept.length > 0 && total + tokens > budget) break;
    total += tokens;
    kept.unshift(message);
  }
  return kept;
}
__name(fitToWindow, "fitToWindow");
function imagesOf(session, seq) {
  const event = session.eventAt(seq);
  if (event === void 0 || event.type !== "user/message") return [];
  return event.data.content.filter((block) => block.type === "image");
}
__name(imagesOf, "imagesOf");
function checkpointOf(session, summary) {
  for (let at = summary + 1; at < session.seq; at += 1) {
    const event = session.eventAt(at);
    if (event === void 0 || event.type !== "user/message") continue;
    if (event.sourceEventSeqs?.includes(summary) === true) return at;
  }
  return null;
}
__name(checkpointOf, "checkpointOf");
var treeSchema = zod.object({
  nodes: zod.array(zod.object({
    seq: zod.number().int().nonnegative(),
    parent: zod.number().int().nonnegative().nullable(),
    kind: zod.enum(["user", "assistant", "tool", "compaction", "branch-summary", "developer", "system", "model"]),
    preview: zod.string(),
    injected: zod.boolean(),
    source: zod.string().nullable(),
    label: zod.string().nullable()
  }).strict()),
  cursor: zod.number().int().nonnegative().nullable(),
  jumps: zod.array(zod.object({
    seq: zod.number().int().nonnegative(),
    target: zod.number().int().nonnegative().nullable()
  }).strict()),
  shadows: zod.array(zod.object({
    seq: zod.number().int().nonnegative(),
    atSeq: zod.number().int().nonnegative(),
    shadowed: zod.array(zod.number().int().nonnegative()),
    tokens: zod.number().int().nonnegative()
  }).strict()),
  unshadows: zod.array(zod.number().int().nonnegative()),
  elisions: zod.array(zod.union([
    zod.object({
      seq: zod.number().int().nonnegative(),
      node: zod.number().int().nonnegative(),
      kind: zod.literal("tool-result"),
      replacement: zod.string(),
      tokens: zod.number().int().nonnegative(),
      preview: zod.string()
    }).strict(),
    zod.object({
      seq: zod.number().int().nonnegative(),
      node: zod.number().int().nonnegative(),
      kind: zod.literal("text"),
      regions: zod.array(zod.object({
        block: zod.number().int().nonnegative(),
        start: zod.number().int().nonnegative(),
        end: zod.number().int().nonnegative(),
        replacement: zod.string()
      }).strict()).min(1),
      tokens: zod.number().int().nonnegative(),
      preview: zod.string()
    }).strict()
  ])),
  calls: zod.record(zod.string(), zod.string()),
  model: zod.string().nullable(),
  replacements: zod.array(zod.object({
    seq: zod.number().int().nonnegative(),
    start: zod.number().int().nonnegative(),
    end: zod.number().int().nonnegative()
  }).strict())
}).strict();
var treeProjection = {
  key: "ompTree",
  stateVersion: 13,
  stateSchema: treeSchema,
  init: /* @__PURE__ */ __name(() => EMPTY_TREE, "init"),
  apply: applyEvent,
  wire: { viewSchema: treeSchema, view: /* @__PURE__ */ __name((state) => state, "view"), summary: false }
};
var _preview_dec, _draft_dec, _features_dec, _images_dec, _cancelMove_dec, _move_dec, _cancelCompaction_dec, _label_dec, _a, _init, _b;
var _SessionTreeService = class _SessionTreeService extends (_b = TypertRemoteService) {
  constructor(ctx, config = {}) {
    super(ctx, "ompSessionTree");
    __runInitializers(_init, 5, this);
    __publicField(this, "checkpointEnabled");
    __publicField(this, "branchSummaryEnabled");
    __publicField(this, "branchSummaryReserveTokens");
    this.checkpointEnabled = config.checkpointEnabled ?? false;
    this.branchSummaryEnabled = config.branchSummaryEnabled ?? false;
    this.branchSummaryReserveTokens = config.branchSummaryReserveTokens ?? 16384;
  }
  async [(_a = Service.init, _label_dec = [Remote], _cancelCompaction_dec = [Remote], _move_dec = [Remote], _cancelMove_dec = [Remote], _images_dec = [Remote], _features_dec = [Remote], _draft_dec = [Remote], _preview_dec = [Remote], _a)]() {
    this.ctx.effect(() => installBranchView(this.ctx), "omp-session-tree: branch view");
    await this.ctx.sessionProjections.register(treeProjection);
    registerTreeTools(this.ctx, this.checkpointEnabled);
  }
  /** Folded tree for the branch; the compaction engine prices elisions through it. */
  stateOf(session) {
    return treeOf(session);
  }
  async label(agent, node, label) {
    const state = treeOf(agent.session);
    if (!state.nodes.some((candidate) => candidate.seq === node)) throw new Error(`omp-session-tree: ${node} is not a tree node`);
    appendPluginRecord2(agent.session, "plugin:omp-tree/label", { node, label });
    return null;
  }
  async cancelCompaction(agent, node) {
    const session = agent.session;
    const state = treeOf(session);
    const target = state.nodes.find((candidate) => candidate.seq === node);
    if (target === void 0 || target.kind !== "compaction") throw new Error(`omp-session-tree: ${node} is not a compaction node`);
    const checkpoint = checkpointOf(session, node);
    if (checkpoint === null) throw new Error(`omp-session-tree: compaction ${node} has no checkpoint message`);
    const shadow = state.shadows.find((candidate) => candidate.atSeq === checkpoint && !state.unshadows.includes(candidate.seq));
    if (shadow === void 0) throw new Error(`omp-session-tree: compaction ${node} has no shadow record to cancel`);
    const nodes = session.surface.nodes;
    const at = nodes.indexOf(checkpoint);
    const tail = at >= 0 ? nodes.slice(at + 1) : [];
    const cursor = state.cursor !== checkpoint ? state.cursor : tail.at(-1) ?? shadow.shadowed.at(-1) ?? null;
    appendPluginRecord2(session, "plugin:omp-tree/unshadow", { shadow: shadow.seq, target: cursor });
    return null;
  }
  async move(agent, node, branchSummary, customInstructions) {
    try {
      return await agent.runMaintenance(async (signal) => {
        const session = agent.session;
        const state = treeOf(session);
        const target = state.nodes.find((candidate) => candidate.seq === node);
        if (target === void 0) throw new Error(`omp-session-tree: ${node} is not a tree node`);
        if (replacedOf(state).includes(node)) throw new Error(`omp-session-tree: ${node} was replaced by newer content`);
        const checkpoint = target.kind === "compaction" ? checkpointOf(session, node) : null;
        const rewind = target.kind === "user" && !target.injected;
        const leaf = target.kind === "compaction" ? checkpoint ?? node : rewind ? target.parent : node;
        let summaryText = null;
        if (branchSummary && this.branchSummaryEnabled) {
          const events = abandonedEvents(session, state, leaf);
          const messages = events.flatMap((event) => {
            const message = session.deriveEventMessage(event);
            return message === null ? [] : [message];
          });
          if (messages.length > 0) {
            const controller = new AbortController();
            controllers.set(agent, controller);
            try {
              const operationSignal = AbortSignal.any([signal, controller.signal]);
              const call = await summarize(this.ctx, agent, {
                messages: fitToWindow(this.ctx, agent, messages, this.branchSummaryReserveTokens),
                instruction: customInstructions?.trim() || BRANCH_SUMMARY_INSTRUCTION
              }, SUMMARY_MAX_TOKENS, operationSignal);
              const text = textOfBlocks(call.summary).trim();
              const files = filesBlock(filesOf(events));
              if (text !== "") summaryText = `${BRANCH_SUMMARY_PREAMBLE}
${text}${files === "" ? "" : `
${files}`}`;
            } finally {
              if (controllers.get(agent) === controller) controllers.delete(agent);
            }
          }
        }
        if (treeOf(session).cursor !== state.cursor) throw new Error("omp-session-tree: the branch moved before the jump could be committed");
        if (leaf !== state.cursor) appendPluginRecord2(session, "plugin:omp-tree/jump", { node: leaf });
        if (summaryText !== null && summaryText !== "") {
          session.append("user/message", createUserMessage2({
            content: [{ type: "text", text: `<branch-summary>
${summaryText}
</branch-summary>` }],
            source: { kind: "omp-tree/branch-summary" }
          }), { surfaceOp: "append" });
        }
        return { draft: rewind ? userTextOf(session, node) : null, images: rewind ? imagesOf(session, node) : [] };
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes("already has active work")) throw new Error("omp-session-tree: wait for the running turn to settle");
      throw error;
    }
  }
  async cancelMove(agent) {
    controllers.get(agent)?.abort();
    return null;
  }
  async images(agent, node) {
    const session = agent.session;
    const target = treeOf(session).nodes.find((candidate) => candidate.seq === node);
    if (target === void 0) throw new Error(`omp-session-tree: ${node} is not a tree node`);
    return imagesOf(session, node);
  }
  async features(agent) {
    void agent;
    return { branchSummary: this.branchSummaryEnabled };
  }
  async draft(agent, node) {
    const session = agent.session;
    const target = treeOf(session).nodes.find((candidate) => candidate.seq === node);
    if (target === void 0) throw new Error(`omp-session-tree: ${node} is not a tree node`);
    return userTextOf(session, node);
  }
  async preview(agent, node) {
    const session = agent.session;
    const target = treeOf(session).nodes.find((candidate) => candidate.seq === node);
    if (target === void 0) throw new Error(`omp-session-tree: ${node} is not a tree node`);
    const event = session.eventAt(node);
    let text = target.preview;
    if (event !== void 0) {
      const facts = factsOf(event);
      if (facts.type === "compaction/summary") {
        const data = facts.data;
        const full = typeof data === "object" && data !== null && "summary" in data ? textOfBlocks(data.summary) : "";
        if (full !== "") text = full;
      } else {
        const message = session.deriveEventMessage(event);
        const full = message === null ? "" : textOfBlocks(message.content);
        if (full !== "") text = full;
      }
    }
    return { text: text.slice(0, PREVIEW_MAX_CHARS), kind: target.kind };
  }
};
_init = __decoratorStart(_b);
__decorateElement(_init, 1, "label", _label_dec, _SessionTreeService);
__decorateElement(_init, 1, "cancelCompaction", _cancelCompaction_dec, _SessionTreeService);
__decorateElement(_init, 1, "move", _move_dec, _SessionTreeService);
__decorateElement(_init, 1, "cancelMove", _cancelMove_dec, _SessionTreeService);
__decorateElement(_init, 1, "images", _images_dec, _SessionTreeService);
__decorateElement(_init, 1, "features", _features_dec, _SessionTreeService);
__decorateElement(_init, 1, "draft", _draft_dec, _SessionTreeService);
__decorateElement(_init, 1, "preview", _preview_dec, _SessionTreeService);
__decoratorMetadata(_init, _SessionTreeService);
__name(_SessionTreeService, "SessionTreeService");
__publicField(_SessionTreeService, "inject", ["sessionProjections", "llm", "sessions", "tools"]);
/** OMP's `checkpoint.enabled` and `branchSummary` settings: tools and summarization stay off until config enables them. */
__publicField(_SessionTreeService, "Config", z.object({
  checkpointEnabled: z.boolean().default(false),
  branchSummaryEnabled: z.boolean().default(false),
  branchSummaryReserveTokens: z.number().default(16384)
}));
var SessionTreeService = _SessionTreeService;
export {
  BranchToolHistory,
  SessionTreeService as default,
  installBranchView,
  treeOf,
  treeProjection
};
