import type { Context } from '@deepseek-ai/cordis'
import { Session as SessionImpl, canonicalHeader } from '@deepseek-ai/dsh-session-store'
import type {
  EpochHeader, RequestContext, Session, SessionEvent, SessionSeq, SessionSurface, SystemSurfaceNode,
} from '@deepseek-ai/dsh-session'
import { freezeMessage } from '@deepseek-ai/dsh-llm'
import type { Message, ToolHistory, ToolSchema } from '@deepseek-ai/dsh-llm'
import { deepFreeze } from '@deepseek-ai/dsh-util-values'
import { applyEvent, branchVisibility, elideMessage, elisionsOf, EMPTY_TREE, factsOf, onBranch } from '@dsh-omp/tree-core'
import type { TreeElision, TreeState } from '@dsh-omp/tree-core'

interface BranchView {
  readonly surface: SessionSurface
  readonly messages: readonly Message[]
  readonly header: EpochHeader | undefined
  readonly context: RequestContext | undefined
  readonly toolHistory: ToolHistory
}

const treeCaches = new WeakMap<Session, { seq: number, state: TreeState }>()
const viewCaches = new WeakMap<Session, { key: string, view: BranchView }>()

const surfaceDescriptor = Object.getOwnPropertyDescriptor(SessionImpl.prototype, 'surface')
const prototypeDeriveMessages = SessionImpl.prototype.deriveMessages
const prototypeRequestHeader = SessionImpl.prototype.requestHeader
const prototypeRequestContext = SessionImpl.prototype.requestContext
const prototypeToolHistory = SessionImpl.prototype.toolHistory

/** The unpatched surface: the real fold, used only for generation counters. */
function realSurfaceOf(session: Session): SessionSurface {
  const read: unknown = surfaceDescriptor?.get?.call(session)
  if (read === null || typeof read !== 'object') throw new Error('omp-session-tree: Session.surface is not an accessor')
  return read as SessionSurface
}

/** Fold every committed event into the tree, extending the cached state by new events only. */
export function treeOf(session: Session): TreeState {
  const end = session.seq
  const cached = treeCaches.get(session)
  let state = cached?.state ?? EMPTY_TREE
  let at = cached?.seq ?? 0
  for (; at < end; at += 1) {
    const event = session.eventAt(at as SessionSeq)
    if (event !== undefined) state = applyEvent(state, event)
  }
  treeCaches.set(session, { seq: end, state })
  return state
}

function shadowOf(event: SessionEvent): { atSeq: SessionSeq, shadowed: readonly SessionSeq[] } | undefined {
  const facts = factsOf(event)
  if (facts.type !== 'plugin:omp-tree/shadow') return undefined
  const data: unknown = facts.data
  if (typeof data !== 'object' || data === null || !('atSeq' in data) || !('shadowed' in data)) return undefined
  const atSeq: unknown = data.atSeq
  const shadowed: unknown = data.shadowed
  if (typeof atSeq !== 'number' || !Array.isArray(shadowed)) return undefined
  // Parsed sequence numbers are branded only for typed reads.
  return {
    atSeq: atSeq as SessionSeq,
    shadowed: shadowed.filter((seq): seq is SessionSeq => typeof seq === 'number'),
  }
}

function replaceOpOf(op: unknown): { start: SessionSeq, end: SessionSeq } | undefined {
  if (typeof op !== 'object' || op === null || !('op' in op) || op.op !== 'replace') return undefined
  if (!('startSeq' in op) || !('endSeq' in op)) return undefined
  const start: unknown = op.startSeq
  const end: unknown = op.endSeq
  if (typeof start !== 'number' || typeof end !== 'number') return undefined
  // Parsed sequence numbers are branded only for typed reads.
  return { start: start as SessionSeq, end: end as SessionSeq }
}

/** Replay one branch's surface: appends grow it, replacements and shadows rewrite it. */
function foldNodes(events: readonly SessionEvent[], into: SessionSeq[], skip: ReadonlySet<number>): { replaceGeneration: number, contentGeneration: number } {
  let replaceGeneration = 0
  let contentGeneration = 0
  const reindex = (): Map<SessionSeq, number> => new Map(into.map((seq, index) => [seq, index]))
  let positions = reindex()
  for (const event of events) {
    const shadow = shadowOf(event)
    if (shadow !== undefined) {
      if (skip.has(shadow.atSeq)) continue
      const shadowed = new Set(shadow.shadowed)
      const found = shadow.shadowed
        .map(seq => positions.get(seq))
        .filter((index): index is number => index !== undefined)
      if (found.length > 0) {
        const first = Math.min(...found)
        const kept = into.filter(seq => seq !== shadow.atSeq && !shadowed.has(seq))
        kept.splice(first, 0, shadow.atSeq)
        into.length = 0
        into.push(...kept)
        positions = reindex()
      }
      replaceGeneration += 1
      contentGeneration += 1
      continue
    }
    const op = replaceOpOf(factsOf(event).surfaceOp)
    if (op === undefined) {
      if (factsOf(event).surfaceOp === 'append' && !skip.has(event.seq)) {
        into.push(event.seq)
        positions.set(event.seq, into.length - 1)
      }
      continue
    }
    const start = positions.get(op.start)
    const end = positions.get(op.end)
    if (start === undefined || end === undefined || end < start) continue
    into.splice(start, end - start + 1, event.seq)
    positions = reindex()
    replaceGeneration += 1
    contentGeneration += 1
  }
  return { replaceGeneration, contentGeneration }
}

/** Drop the assistant tool calls whose result the kept branch no longer contains. */
function stripUnpairedToolCalls(messages: readonly Message[]): Message[] {
  const answered = new Set<string>()
  for (const message of messages) if (message.role === 'tool') answered.add(message.toolCallId)
  const out: Message[] = []
  for (const message of messages) {
    if (message.role !== 'assistant') {
      out.push(message)
      continue
    }
    const content = message.content.filter(block => block.type !== 'tool-call' || answered.has(block.id))
    if (content.length === message.content.length) {
      out.push(message)
      continue
    }
    if (content.length === 0) continue
    out.push(freezeMessage({ ...message, content }))
  }
  return out
}

/** The header in force after the branch's last snapshot; the host keeps only the incremental fold. */
function foldRequestHeader(events: readonly SessionEvent[]): EpochHeader | undefined {
  let header: EpochHeader | undefined
  // shortcut: mirrors the host's deleted offline fold; swap back once dsh-session-store exports one.
  for (const event of events) if (event.type === 'request/header') header = canonicalHeader(event.data.header)
  return header
}

function buildView(session: Session, events: readonly SessionEvent[], skip: ReadonlySet<number>, elisions: readonly TreeElision[]): BranchView {
  const nodes: SessionSeq[] = []
  const counters = foldNodes(events, nodes, skip)
  const bySeq = new Map<SessionSeq, SessionEvent>()
  for (const event of events) bySeq.set(event.seq, event)
  const elided = new Map<number, TreeElision>()
  for (const elision of elisions) elided.set(elision.node, elision)
  const messages: Message[] = []
  const systemNodes: SystemSurfaceNode[] = []
  for (const seq of nodes) {
    const event = bySeq.get(seq)
    if (event === undefined) continue
    const message = session.deriveEventMessage(event)
    if (message !== null) {
      const elision = elided.get(seq)
      messages.push(elision === undefined ? message : freezeMessage(elideMessage(message, elision)))
    }
    if (event.type === 'system/message') systemNodes.push({ seq, isEmpty: event.data.message.content.length === 0 })
  }
  const history = new BranchToolHistory()
  for (const event of events) history.apply(event)
  const real = realSurfaceOf(session)
  const surface: SessionSurface = {
    nodes,
    systemNodes,
    replaceGeneration: real.replaceGeneration + counters.replaceGeneration,
    contentGeneration: real.contentGeneration + counters.contentGeneration,
  }
  const lastContext = events.filter(event => event.type === 'request/context').at(-1)
  return {
    surface,
    messages: stripUnpairedToolCalls(messages),
    header: foldRequestHeader(events),
    context: lastContext?.type === 'request/context' ? lastContext.data : undefined,
    toolHistory: history.snapshot(),
  }
}

/** The branch view for a session with a moved leaf; undefined keeps dsh's linear behaviour. */
function viewOf(session: Session): BranchView | undefined {
  const state = treeOf(session)
  if (state.jumps.length === 0 && state.shadows.length === 0 && state.elisions.length === 0) return undefined
  const key = `${session.seq}:${state.cursor}:${state.unshadows.join(',')}`
  const cached = viewCaches.get(session)
  if (cached?.key === key) return cached.view
  const visibility = branchVisibility(state)
  const replay = new Set(visibility.shadows.map(shadow => shadow.seq))
  const skip = new Set(state.shadows.filter(shadow => visibility.cancelled.has(shadow.seq)).map(shadow => shadow.atSeq))
  const events: SessionEvent[] = []
  for (let at = 0; at < session.seq; at += 1) {
    if (!onBranch(visibility.ranges, at) && !replay.has(at)) continue
    const event = session.eventAt(at as SessionSeq)
    if (event !== undefined) events.push(event)
  }
  const view = buildView(session, events, skip, elisionsOf(state))
  viewCaches.set(session, { key, view })
  return view
}

const installed = new WeakMap<Session, ReadonlyMap<string, PropertyDescriptor>>()

/** Own-property patches leave the prototype native, so other plugins' sessions keep their behaviour. */
function patchSession(session: Session): void {
  const descriptors = new Map<string, PropertyDescriptor>()
  const install = (key: string, descriptor: PropertyDescriptor): void => {
    Object.defineProperty(session, key, descriptor)
    descriptors.set(key, descriptor)
  }
  install('surface', {
    configurable: true,
    get(this: Session) {
      return viewOf(this)?.surface ?? realSurfaceOf(this)
    },
  })
  install('deriveMessages', {
    configurable: true,
    writable: true,
    value(this: Session) {
      const view = viewOf(this)
      return view === undefined ? prototypeDeriveMessages.call(this) : [...view.messages]
    },
  })
  install('requestHeader', {
    configurable: true,
    writable: true,
    value(this: Session) {
      const view = viewOf(this)
      return view?.header ?? prototypeRequestHeader.call(this)
    },
  })
  install('requestContext', {
    configurable: true,
    writable: true,
    value(this: Session) {
      const view = viewOf(this)
      return view === undefined ? prototypeRequestContext.call(this) : view.context
    },
  })
  install('toolHistory', {
    configurable: true,
    writable: true,
    value(this: Session) {
      const view = viewOf(this)
      return view === undefined ? prototypeToolHistory.call(this) : view.toolHistory
    },
  })
  installed.set(session, descriptors)
}

/** Take over the branch view on live sessions only; the returned disposer restores them. */
export function installBranchView(ctx: Context): () => void {
  const patched = new Set<Session>()
  const patch = (session: Session): void => {
    if (patched.has(session)) return
    patched.add(session)
    patchSession(session)
  }
  const unpatch = (session: Session): void => {
    if (!patched.delete(session)) return
    const descriptors = installed.get(session)
    if (descriptors === undefined) return
    for (const [key, ours] of descriptors) {
      const current = Object.getOwnPropertyDescriptor(session, key)
      if (current === undefined) continue
      if (current.get !== ours.get || current.set !== ours.set || current.value !== ours.value) continue
      Reflect.deleteProperty(session, key)
    }
    installed.delete(session)
  }
  for (const session of ctx.sessions.list()) patch(session)
  const offCreated = ctx.on('session/created', patch)
  const offDisposed = ctx.on('session/disposed', unpatch)
  // The agent loop reads `surface` before `session/created`, so `prepare` hands it out patched.
  const hadOwnPrepare = Object.hasOwn(ctx.sessions, 'prepare')
  const prepare = ctx.sessions.prepare
  const prepareBound = prepare.bind(ctx.sessions)
  let live = true
  const wrapper = ((...args: Parameters<typeof prepare>) => {
    const session = prepareBound(...args)
    if (live) patch(session)
    return session
  }) as typeof prepare
  ctx.sessions.prepare = wrapper
  return () => {
    live = false
    if (ctx.sessions.prepare === wrapper) {
      if (hadOwnPrepare) ctx.sessions.prepare = prepare
      else Reflect.deleteProperty(ctx.sessions, 'prepare')
    }
    offCreated()
    offDisposed()
    for (const session of [...patched]) unpatch(session)
  }
}

/** Copied from @deepseek-ai/dsh-session/src/tool-history.ts so it can fold one branch's events. */
export class BranchToolHistory {
  private readonly headers = new Map<SessionSeq, readonly ToolSchema[]>()
  private declared = new Map<string, ToolSchema>()
  private active: readonly ToolSchema[] = []
  private available = new Set<string>()
  private baselineSeq: SessionSeq | undefined
  private history: ToolHistory = deepFreeze({ tools: [], updates: [] })

  apply(event: SessionEvent): void {
    if (event.type === 'request/header') {
      const tools = event.data.header.tools ?? []
      this.headers.set(event.seq, tools)
      const redeclared = tools.some((tool) => {
        const before = this.declared.get(tool.name)
        return before !== undefined && JSON.stringify(before) !== JSON.stringify(tool)
      })
      if (this.baselineSeq === undefined || event.data.reason === 'series' || event.data.startsSeries || redeclared) {
        this.baselineSeq = event.seq
        this.declared = new Map(tools.map(tool => [tool.name, tool]))
        this.history = deepFreeze({ tools, updates: [] })
        this.available = new Set(tools.map(tool => tool.name))
      }
      this.active = tools
      return
    }
    if (event.type !== 'developer/message') return
    const { message, headerSeq } = event.data
    const definitions = headerSeq === undefined ? [] : this.headers.get(headerSeq)
    const additions = message.content.flatMap((block) => {
      if (block.type !== 'tool-addition') return []
      const tool = definitions?.find(candidate => candidate.name === block.toolName)
      if (tool === undefined) throw new Error(`tool history: missing definition for ${block.toolName}`)
      return [tool]
    })
    for (const tool of additions) this.declared.set(tool.name, tool)
    for (const block of message.content) {
      if (block.type === 'tool-addition') this.available.add(block.toolName)
      else if (block.type === 'tool-removal') this.available.delete(block.toolName)
    }
    this.history = deepFreeze({
      tools: this.history.tools,
      updates: [...this.history.updates, { messageId: message.id, additions }],
    })
  }

  snapshot(): ToolHistory {
    if (this.active.length !== this.available.size || this.active.some(tool => !this.available.has(tool.name))) {
      return deepFreeze({ tools: this.active, updates: [] })
    }
    return this.history
  }
}
