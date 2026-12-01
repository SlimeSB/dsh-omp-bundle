import test from 'node:test'
import assert from 'node:assert/strict'
import {
  effectiveReserveTokens, matchModelThreshold, modelThresholdOf, promptBudgetTokens, resolveThresholdTokens,
} from '../packages/tree-compaction/src/thresholds.ts'

test('the reserve is the larger of 15% and the configured floor', () => {
  assert.equal(effectiveReserveTokens(200_000, -1), 30_000)
  assert.equal(effectiveReserveTokens(200_000, 40_000), 40_000)
  assert.equal(effectiveReserveTokens(10_000, -1), 16_384)
})

test('the prompt budget keeps 15% when the reserve exceeds the window', () => {
  assert.equal(promptBudgetTokens(1_000, -1), 850)
})

test('threshold resolution orders explicit tokens, percent, base, then the budget', () => {
  assert.equal(resolveThresholdTokens(200_000, { thresholdTokens: 50_000, thresholdPercent: 50, reserveTokens: -1 }), 50_000)
  assert.equal(resolveThresholdTokens(200_000, { thresholdTokens: -1, thresholdPercent: 50, reserveTokens: -1 }), 100_000)
  assert.equal(resolveThresholdTokens(200_000, { thresholdTokens: -1, thresholdPercent: -1, reserveTokens: -1 }), 170_000)
  assert.equal(resolveThresholdTokens(200_000, { thresholdTokens: -1, thresholdPercent: -1, reserveTokens: -1, baseWindowTokens: 100_000 }), 83_616)
  assert.equal(resolveThresholdTokens(200_000, { thresholdTokens: 500_000, thresholdPercent: -1, reserveTokens: -1 }), 170_000)
  assert.equal(resolveThresholdTokens(200_000, { thresholdTokens: -1, thresholdPercent: 99.9, reserveTokens: -1 }), 198_000)
})

test('model thresholds parse numbers, fixed tokens, and percents', () => {
  assert.deepEqual(modelThresholdOf(90_000), { kind: 'base', tokens: 90_000 })
  assert.deepEqual(modelThresholdOf('f90000'), { kind: 'fixed', tokens: 90_000 })
  assert.deepEqual(modelThresholdOf('80%'), { kind: 'percent', percent: 80 })
  assert.equal(modelThresholdOf('80'), null)
  assert.equal(modelThresholdOf('0%'), null)
  assert.equal(modelThresholdOf(0), null)
})

test('wildcard thresholds pick the longest prefix', () => {
  const table = { 'openai/*': '10%', 'openai/gpt-5*': '20%', 'x/y': 5 }
  assert.equal(matchModelThreshold(table, 'openai/gpt-5-turbo'), '20%')
  assert.equal(matchModelThreshold(table, 'openai/o3'), '10%')
  assert.equal(matchModelThreshold(table, 'x/y'), 5)
  assert.equal(matchModelThreshold(table, 'z/z'), undefined)
})
