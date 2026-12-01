import test from 'node:test'
import assert from 'node:assert/strict'
import {
  EMPTY_TREE, applyEvent, branchVisibility, formatToolCall, keepRanges, onBranch, parentsOf,
  replacedOf, scanTextBlocks, selectSpan,
} from '../packages/tree-core/lib/index.js'

const at = (seq, type, data, surfaceOp) => ({
  seq,
  type,
  time: seq,
  data,
  ...(surfaceOp === undefined ? {} : { surfaceOp }),
})
const user = (seq, text = 'u' + seq, surfaceOp = 'append') => at(seq, 'user/message', {
  content: [{ type: 'text', text }],
  source: { kind: 'user' },
}, surfaceOp)
const assistant = (seq, text = 'a' + seq, surfaceOp = 'append') => at(seq, 'assistant/message', {
  message: { id: 'a' + seq, content: [{ type: 'text', text }] },
}, surfaceOp)
const jump = (seq, node) => at(seq, 'plugin:omp-tree/jump', { node })
const label = (seq, node, value) => at(seq, 'plugin:omp-tree/label', { node, label: value })
const shadow = (seq, atSeq, shadowed) => at(seq, 'plugin:omp-tree/shadow', {
  kind: 'compaction', atSeq, shadowed, tokens: 10,
})
const unshadow = (seq, target) => at(seq, 'plugin:omp-tree/unshadow', { shadow: target, target: null })

const fold = events => events.reduce(applyEvent, EMPTY_TREE)

test('appends build a parent chain and move the leaf', () => {
  const state = fold([user(0), assistant(1), user(2)])
  assert.deepEqual(state.nodes.map(node => [node.seq, node.parent]), [[0, null], [1, 0], [2, 1]])
  assert.equal(state.cursor, 2)
})

test('a label updates its node without adding a row or moving the leaf', () => {
  const state = fold([user(0), assistant(1), label(2, 0, 'start'), user(3)])
  assert.equal(state.nodes.find(node => node.seq === 0)?.label, 'start')
  assert.equal(state.nodes.length, 3)
  assert.equal(state.cursor, 3)
  assert.equal(state.nodes.find(node => node.seq === 3)?.parent, 1)
})

test('a jump keeps only the target branch', () => {
  const state = fold([user(0), assistant(1), user(2), jump(3, 0)])
  const ranges = keepRanges(state)
  assert.equal(state.cursor, 0)
  assert.equal(onBranch(ranges, 0), true)
  assert.equal(onBranch(ranges, 1), false)
  assert.equal(onBranch(ranges, 2), false)
  assert.equal(onBranch(ranges, 4), true)
})

test('a shadow hides entries only while its checkpoint is on the branch', () => {
  const events = [user(0), assistant(1), user(2), shadow(3, 2, [0, 1])]
  const state = fold(events)
  const visibility = branchVisibility(state)
  assert.deepEqual([...visibility.hidden].sort((left, right) => left - right), [0, 1])
  assert.equal(visibility.shadows.length, 1)
  const cancelled = fold([...events, unshadow(4, 3)])
  assert.equal(branchVisibility(cancelled).hidden.size, 0)
  assert.deepEqual(cancelled.unshadows, [3])
})

test('a replacement reparents children onto the replacement', () => {
  const replacement = at(3, 'assistant/message', {
    message: { id: 'r', content: [{ type: 'text', text: 'r' }] },
  }, { op: 'replace', startSeq: 1, endSeq: 1 })
  const state = fold([user(0), assistant(1), user(2), replacement])
  assert.deepEqual(replacedOf(state), [1])
  assert.equal(parentsOf(state).get(2), 3)
})

test('selectSpan never cuts inside a tool chain', () => {
  const nodes = [
    { seq: 0, tokens: 100, kind: 'user', turnStart: true, opens: 0, closes: 0 },
    { seq: 1, tokens: 100, kind: 'assistant', turnStart: false, opens: 1, closes: 0 },
    { seq: 2, tokens: 100, kind: 'tool', turnStart: false, opens: 0, closes: 1 },
    { seq: 3, tokens: 100, kind: 'user', turnStart: true, opens: 0, closes: 0 },
  ]
  const span = selectSpan(nodes, 150)
  assert.equal(span?.cut, 1)
  assert.equal(span?.end, 0)
})

test('formatToolCall summarizes read ranges and survives bad JSON', () => {
  assert.equal(formatToolCall('read', '{"file_path":"src/a.ts","offset":10,"limit":5}'), '[read: src/a.ts:10-14]')
  assert.equal(formatToolCall('read', 'not json'), '[read: not json]')
})

test('scanTextBlocks finds fenced and top-level XML blocks', () => {
  const text = 'intro\n```js\nconst a = 1\n```\nafter\n<context>\nbody\n</context>\n'
  const ranges = scanTextBlocks(text)
  assert.equal(ranges.length, 2)
  assert.equal(text.slice(ranges[0].start, ranges[0].end).startsWith('```js'), true)
  assert.equal(text.slice(ranges[1].start, ranges[1].end).startsWith('<context>'), true)
})
