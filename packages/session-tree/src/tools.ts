import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import type { Session, SessionSeq } from '@deepseek-ai/dsh-session'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { factsOf, keepRanges, onBranch } from '@dsh-omp/tree-core'
import { treeOf } from './view.ts'

const CHECKPOINT_REMINDER = 'You are in an active checkpoint. You MUST call rewind with your investigation findings before yielding.'

const REWIND_PREAMBLE = 'Checkpoint called and rewound. Report retained below. Need explore again → new `checkpoint`.'

interface ActiveCheckpoint {
  readonly seq: number
  /** Leaf when the checkpoint call ran; the call's tool result is the real cut once it lands. */
  readonly node: number | null
  readonly call: string
  readonly goal: string
  readonly startedAt: string
}

interface CheckpointState {
  readonly active: ActiveCheckpoint | null
  /** Report of a rewind request not applied yet. */
  readonly pending: string | null
  /** The latest checkpoint was already rewound; a second rewind should continue from the report. */
  readonly completed: boolean
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined
}

/** The latest checkpoint on the branch plus a rewind request that has not been applied. */
function checkpointStateOf(session: Session): CheckpointState {
  let active: ActiveCheckpoint | null = null
  let pending: string | null = null
  let completed = false
  const ranges = keepRanges(treeOf(session))
  for (let at = 0; at < session.seq; at += 1) {
    const event = session.eventAt(at as SessionSeq)
    if (event === undefined) continue
    const facts = factsOf(event)
    if (!onBranch(ranges, facts.seq)) continue
    if (facts.type === 'plugin:omp-tree/checkpoint') {
      const data = recordOf(facts.data)
      const node = data?.['node']
      const call = data?.['call']
      const goal = data?.['goal']
      const startedAt = data?.['startedAt']
      if ((node === null || typeof node === 'number') && typeof call === 'string'
        && typeof goal === 'string' && typeof startedAt === 'string') {
        active = { seq: facts.seq, node, call, goal, startedAt }
        pending = null
        completed = false
      }
      continue
    }
    const checkpoint = recordOf(facts.data)?.['checkpoint']
    if (active === null || checkpoint !== active.seq) continue
    if (facts.type === 'plugin:omp-tree/rewind') {
      const report = recordOf(facts.data)?.['report']
      if (typeof report === 'string') pending = report
    } else if (facts.type === 'plugin:omp-tree/rewind-done') {
      active = null
      pending = null
      completed = true
    }
  }
  return { active, pending, completed }
}

/** The node holding the checkpoint call's result: where OMP branches, so the call stays paired. */
function resultNodeOf(session: Session, call: string): number | null {
  for (const seq of session.surface.nodes) {
    const event = session.eventAt(seq)
    if (event?.type !== 'tool/result') continue
    if (String(event.data.message.toolCallId) === call) return seq
  }
  return null
}

/** Cut to the checkpoint result and leave the report as the next branch's summary. */
// shortcut: a rewind called beside sibling tools also drops their results with the exploration; re-parent them like OMP if that fidelity matters.
function applyRewind(ctx: Context, agent: Agent, state: CheckpointState): void {
  const checkpoint = state.active
  if (checkpoint === null || state.pending === null) return
  const session = agent.session
  const target = resultNodeOf(session, checkpoint.call) ?? checkpoint.node
  if (target !== treeOf(session).cursor) appendPluginRecord(session, 'plugin:omp-tree/jump', { node: target })
  session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: `<branch-summary>\n${REWIND_PREAMBLE}\n\nReport:\n${state.pending}\n</branch-summary>` }],
    source: { kind: 'omp-tree/branch-summary' },
  }), { surfaceOp: 'append' })
  appendPluginRecord(session, 'plugin:omp-tree/rewind-done', { checkpoint: checkpoint.seq })
  ctx.logger.info(`omp-session-tree: rewound session ${session.id} to checkpoint ${checkpoint.seq}`)
}

/** The checkpoint/rewind tool pair, the deferred cut, and the yield-time reminder. */
export function registerTreeTools(ctx: Context, enabled: boolean): void {
  if (!enabled) return
  const reminded = new WeakMap<Session, number>()

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'checkpoint',
    description: 'Context checkpoint before exploratory work; a later rewind keeps only the report. MUST rewind before yielding after starting a checkpoint. NEVER start one while another is active.',
    parameters: {
      goal: { type: 'string', required: true, description: 'investigation goal' },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          goal: { type: 'string', required: true },
          startedAt: { type: 'string', required: true },
        },
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: `Checkpoint: ${value.goal}\nFinish exploration and formulate findings.` }],
    },
    async execute(args, exec) {
      const agent = exec.agent
      if (agent === undefined) throw new Error('checkpoint requires an agent')
      const session = agent.session
      if (checkpointStateOf(session).active !== null) throw new Error('Checkpoint already active.')
      const startedAt = new Date().toISOString()
      appendPluginRecord(session, 'plugin:omp-tree/checkpoint', {
        goal: args.goal,
        call: String(exec.callId),
        node: treeOf(session).cursor,
        startedAt,
      })
      return { goal: args.goal, startedAt }
    },
  })), 'omp-session-tree: checkpoint tool')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'rewind',
    description: 'End the active checkpoint: rewind the branch to it, replacing the intermediate exploration with your report.',
    parameters: {
      report: { type: 'string', required: true, description: 'what the investigation found' },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          report: { type: 'string', required: true },
          rewound: { type: 'boolean', required: true },
        },
        additionalProperties: false,
      },
      render: () => [{ type: 'text', text: 'Rewind requested.\nReport captured for context replacement.' }],
    },
    async execute(args, exec) {
      const agent = exec.agent
      if (agent === undefined) throw new Error('rewind requires an agent')
      const session = agent.session
      const state = checkpointStateOf(session)
      if (state.active === null) {
        throw new Error(state.completed
          ? 'Checkpoint already completed; continue from the retained rewind report instead of calling rewind again.'
          : 'No active checkpoint. Create a checkpoint before calling rewind.')
      }
      if (state.pending !== null) throw new Error('Rewind already requested; it applies before the next step.')
      if (args.report.trim() === '') throw new Error('Report cannot be empty.')
      appendPluginRecord(session, 'plugin:omp-tree/rewind', { checkpoint: state.active.seq, report: args.report })
      return { report: args.report, rewound: true }
    },
  })), 'omp-session-tree: rewind tool')

  // The cut lands after this batch's results, so the rewind tool result and the exploration stay on the abandoned branch.
  ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
    if (!signal.aborted) {
      try {
        applyRewind(ctx, agent, checkpointStateOf(agent.session))
      } catch (error: unknown) {
        ctx.logger.warn(`omp-session-tree: rewind failed: ${String(error)}`)
      }
    }
    return next()
  })

  ctx.on('agent/turn-stopping', ({ agent }) => {
    let state = checkpointStateOf(agent.session)
    // A turn may stop without another pre-step (yield or no next step), so apply the pending cut here too.
    if (state.pending !== null) {
      try {
        applyRewind(ctx, agent, state)
        state = checkpointStateOf(agent.session)
      } catch (error: unknown) {
        ctx.logger.warn(`omp-session-tree: rewind failed: ${String(error)}`)
      }
    }
    const active = state.active
    if (active === null || state.pending !== null) {
      reminded.delete(agent.session)
      return
    }
    if (reminded.get(agent.session) === active.seq) return
    reminded.set(agent.session, active.seq)
    try {
      agent.steer(createUserMessage({
        content: [{ type: 'text', text: CHECKPOINT_REMINDER }],
        source: { kind: 'omp-tree/checkpoint-reminder' },
      }))
    } catch (error: unknown) {
      ctx.logger.warn(`omp-session-tree: checkpoint reminder failed: ${String(error)}`)
    }
  })
}
