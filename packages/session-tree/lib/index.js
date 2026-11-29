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
import { appendPluginRecord } from "@deepseek-ai/dsh-session";
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { z as zod } from "zod";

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
  "Condense ONLY the partial turn above into a few terse bullets so another model can continue it.",
  "Preserve exact file paths, commands, error strings, identifiers, and numbers. Output only the bullets."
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
import { createUserMessage } from "@deepseek-ai/dsh-llm";

// packages/session-tree/src/view.ts
import { Session, foldRequestHeader } from "@deepseek-ai/dsh-session";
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
function buildView(session, events, skip) {
  const nodes = [];
  const counters = foldNodes(events, nodes, skip);
  const bySeq = /* @__PURE__ */ new Map();
  for (const event of events) bySeq.set(event.seq, event);
  const messages = [];
  const systemNodes = [];
  for (const seq of nodes) {
    const event = bySeq.get(seq);
    if (event === void 0) continue;
    const message = session.deriveEventMessage(event);
    if (message !== null) messages.push(message);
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
    messages,
    header: foldRequestHeader(events),
    context: lastContext?.type === "request/context" ? lastContext.data : void 0,
    toolHistory: history.snapshot()
  };
}
__name(buildView, "buildView");
function viewOf(session) {
  const state = treeOf(session);
  if (state.jumps.length === 0 && state.shadows.length === 0) return void 0;
  const key = `${session.seq}:${state.cursor}:${state.unshadows.join(",")}`;
  const cached = viewCaches.get(session);
  if (cached?.key === key) return cached.view;
  const cancelled = new Set(state.unshadows);
  const ranges = keepRanges(state);
  const replay = new Set(state.shadows.filter((shadow) => !cancelled.has(shadow.seq) && onBranch(ranges, shadow.atSeq)).map((shadow) => shadow.seq));
  const skip = new Set(state.shadows.filter((shadow) => cancelled.has(shadow.seq)).map((shadow) => shadow.atSeq));
  const events = [];
  for (let at = 0; at < session.seq; at += 1) {
    if (!onBranch(ranges, at) && !replay.has(at)) continue;
    const event = session.eventAt(at);
    if (event !== void 0) events.push(event);
  }
  const view = buildView(session, events, skip);
  viewCaches.set(session, { key, view });
  return view;
}
__name(viewOf, "viewOf");
var ownKeys = ["surface", "deriveMessages", "requestHeader", "requestContext", "toolHistory"];
function patchSession(session) {
  Object.defineProperty(session, "surface", {
    configurable: true,
    get() {
      return viewOf(this)?.surface ?? realSurfaceOf(this);
    }
  });
  Object.defineProperty(session, "deriveMessages", {
    configurable: true,
    writable: true,
    value() {
      const view = viewOf(this);
      return view === void 0 ? prototypeDeriveMessages.call(this) : [...view.messages];
    }
  });
  Object.defineProperty(session, "requestHeader", {
    configurable: true,
    writable: true,
    value() {
      const view = viewOf(this);
      return view?.header ?? prototypeRequestHeader.call(this);
    }
  });
  Object.defineProperty(session, "requestContext", {
    configurable: true,
    writable: true,
    value() {
      const view = viewOf(this);
      return view === void 0 ? prototypeRequestContext.call(this) : view.context;
    }
  });
  Object.defineProperty(session, "toolHistory", {
    configurable: true,
    writable: true,
    value() {
      const view = viewOf(this);
      return view === void 0 ? prototypeToolHistory.call(this) : view.toolHistory;
    }
  });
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
    for (const key of ownKeys) Reflect.deleteProperty(session, key);
  }, "unpatch");
  for (const session of ctx.sessions.list()) patch(session);
  const offCreated = ctx.on("session/created", patch);
  const offDisposed = ctx.on("session/disposed", unpatch);
  const prepare = ctx.sessions.prepare.bind(ctx.sessions);
  ctx.sessions.prepare = ((...args) => {
    const session = prepare(...args);
    patchSession(session);
    return session;
  });
  return () => {
    ctx.sessions.prepare = prepare;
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

// packages/session-tree/src/index.ts
var BRANCH_SUMMARY_INSTRUCTION = "Summarize the abandoned branch for the next turn: what was attempted, what was decided, which files changed, and what remains open. Plain text only.";
var SUMMARY_MAX_TOKENS = 2048;
function userTextOf(session, seq) {
  const event = session.eventAt(seq);
  if (event === void 0 || event.type !== "user/message") return null;
  const text = event.data.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n");
  return text === "" ? null : text;
}
__name(userTextOf, "userTextOf");
function abandonedMessages(session, state, leaf) {
  const ranges = keepRanges({ ...state, jumps: [...state.jumps, { seq: session.seq, target: leaf }] });
  const messages = [];
  for (const seq of session.surface.nodes) {
    if (onBranch(ranges, seq)) continue;
    const event = session.eventAt(seq);
    const message = event === void 0 ? null : session.deriveEventMessage(event);
    if (message !== null) messages.push(message);
  }
  return messages;
}
__name(abandonedMessages, "abandonedMessages");
function imagesOf(session, seq) {
  const event = session.eventAt(seq);
  if (event === void 0 || event.type !== "user/message") return [];
  return event.data.content.filter((block) => block.type === "image");
}
__name(imagesOf, "imagesOf");
function jumpable(session, node) {
  if (isBranchPoint(node)) return true;
  if (node.kind !== "assistant") return false;
  const event = session.eventAt(node.seq);
  return event !== void 0 && event.type === "assistant/message" && !event.data.message.content.some((block) => block.type === "tool-call");
}
__name(jumpable, "jumpable");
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
    kind: zod.enum(["user", "assistant", "tool", "compaction"]),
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
  unshadows: zod.array(zod.number().int().nonnegative())
}).strict();
var treeProjection = {
  key: "ompTree",
  stateVersion: 8,
  stateSchema: treeSchema,
  init: /* @__PURE__ */ __name(() => EMPTY_TREE, "init"),
  apply: applyEvent,
  wire: { viewSchema: treeSchema, view: /* @__PURE__ */ __name((state) => state, "view"), summary: false }
};
var _move_dec, _cancelCompaction_dec, _label_dec, _a, _init, _b;
var _SessionTreeService = class _SessionTreeService extends (_b = TypertRemoteService) {
  constructor(ctx) {
    super(ctx, "ompSessionTree");
    __runInitializers(_init, 5, this);
  }
  async [(_a = Service.init, _label_dec = [Remote], _cancelCompaction_dec = [Remote], _move_dec = [Remote], _a)]() {
    this.ctx.effect(() => installBranchView(this.ctx), "omp-session-tree: branch view");
    await this.ctx.sessionProjections.register(treeProjection);
  }
  async label(agent, node, label) {
    const state = treeOf(agent.session);
    if (!state.nodes.some((candidate) => candidate.seq === node)) throw new Error(`omp-session-tree: ${node} is not a tree node`);
    appendPluginRecord(agent.session, "plugin:omp-tree/label", { node, label });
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
    appendPluginRecord(session, "plugin:omp-tree/unshadow", { shadow: shadow.seq, target: cursor });
    return null;
  }
  async move(agent, node, branchSummary) {
    try {
      return await agent.runMaintenance(async (signal) => {
        const session = agent.session;
        const state = treeOf(session);
        const target = state.nodes.find((candidate) => candidate.seq === node);
        if (target === void 0) throw new Error(`omp-session-tree: ${node} is not a tree node`);
        if (!jumpable(session, target)) throw new Error(`omp-session-tree: ${node} is not a safe jump target; pick a user request, a compaction, or an assistant message without tool calls`);
        const checkpoint = target.kind === "compaction" ? checkpointOf(session, node) : null;
        if (target.kind === "compaction" && checkpoint === null) throw new Error(`omp-session-tree: compaction ${node} has no checkpoint message`);
        const rewind = target.kind === "user" && !target.injected;
        const leaf = checkpoint ?? (rewind ? target.parent : node);
        let summaryText = null;
        if (branchSummary) {
          const messages = abandonedMessages(session, state, leaf);
          if (messages.length > 0) {
            const call = await summarize(this.ctx, agent, { messages, instruction: BRANCH_SUMMARY_INSTRUCTION }, SUMMARY_MAX_TOKENS, signal);
            summaryText = call.summary.filter((block) => block.type === "text").map((block) => block.text).join("\n").trim();
          }
        }
        if (treeOf(session).cursor !== state.cursor) throw new Error("omp-session-tree: the branch moved before the jump could be committed");
        if (leaf !== state.cursor) appendPluginRecord(session, "plugin:omp-tree/jump", { node: leaf });
        if (summaryText !== null && summaryText !== "") {
          session.append("user/message", createUserMessage({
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
};
_init = __decoratorStart(_b);
__decorateElement(_init, 1, "label", _label_dec, _SessionTreeService);
__decorateElement(_init, 1, "cancelCompaction", _cancelCompaction_dec, _SessionTreeService);
__decorateElement(_init, 1, "move", _move_dec, _SessionTreeService);
__decoratorMetadata(_init, _SessionTreeService);
__name(_SessionTreeService, "SessionTreeService");
__publicField(_SessionTreeService, "inject", ["sessionProjections", "llm", "sessions"]);
var SessionTreeService = _SessionTreeService;
export {
  SessionTreeService as default,
  installBranchView,
  treeProjection
};
