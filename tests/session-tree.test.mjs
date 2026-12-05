import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSessionHeader, checkSessionLog } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'
import { BranchToolHistory, installBranchView, treeOf } from '../packages/session-tree/lib/index.js'

const event = (seq, type, data) => ({ seq, type, time: seq, data })

const newSession = (id) => Session.fromData(
  new ArraySessionData(checkSessionLog(id, buildSessionHeader(id), undefined, undefined, 'snapshot')),
  { mode: 'create' },
)

test('treeOf extends its fold as events commit', () => {
  const events = [event(0, 'user/message', {
    content: [{ type: 'text', text: 'hi' }],
    source: { kind: 'user' },
  })]
  const session = { seq: 1, eventAt: index => events[index] }
  assert.equal(treeOf(session).nodes.length, 1)
  events.push(event(1, 'assistant/message', {
    message: { id: 'a', content: [{ type: 'text', text: 'yo' }] },
  }))
  session.seq = 2
  const state = treeOf(session)
  assert.deepEqual(state.nodes.map(node => node.seq), [0, 1])
  assert.equal(state.cursor, 1)
})

test('BranchToolHistory matches Session.toolHistory', () => {
  const tools = [{ name: 'read', description: 'read', parameters: { type: 'object', properties: {} } }]
  const changed = [{ name: 'read', description: 'changed', parameters: { type: 'object', properties: {} } }]
  const session = newSession('contract-test')
  const ours = new BranchToolHistory()
  const steps = [
    ['request/header', { header: { tools }, reason: 'series', startsSeries: true }],
    ['developer/message', { headerSeq: 0, message: { id: 'm1', role: 'developer', content: [{ type: 'tool-addition', toolName: 'read' }] } }, { surfaceOp: 'append' }],
    ['developer/message', { message: { id: 'm2', role: 'developer', content: [{ type: 'tool-removal', toolName: 'read' }] } }, { surfaceOp: 'append' }],
    ['request/header', { header: { tools: changed }, reason: 'series', startsSeries: true }],
  ]
  for (const [type, data, opts] of steps) {
    const appended = opts === undefined ? session.append(type, data) : session.append(type, data, opts)
    ours.apply(appended)
    assert.deepEqual(ours.snapshot(), session.toolHistory())
  }
})

test('installBranchView restores prepared sessions and leaves a foreign patch alone', () => {
  const sessions = {
    list: () => [],
    prepare: () => ({ seq: 0, eventAt: () => undefined }),
  }
  const ctx = { sessions, on: () => () => {} }
  const dispose = installBranchView(ctx)
  const ours = sessions.prepare()
  const foreign = sessions.prepare()
  Object.defineProperty(foreign, 'surface', { configurable: true, value: 'foreign' })
  assert.equal(Object.hasOwn(ours, 'surface'), true)
  dispose()
  assert.equal(Object.hasOwn(ours, 'surface'), false)
  assert.equal(Object.getOwnPropertyDescriptor(foreign, 'surface')?.value, 'foreign')
  assert.equal(Object.hasOwn(sessions, 'prepare'), true)
  assert.equal(Object.hasOwn(sessions.prepare(), 'surface'), false)
})
