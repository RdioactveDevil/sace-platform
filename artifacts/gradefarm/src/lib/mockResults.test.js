import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scoreLabel, skillRows, formatDuration } from './mockResults.js'

test('labels never say official', () => {
  const est = scoreLabel({ score: 63.6, method: 'estimated' })
  const scaled = scoreLabel({ score: 64.2, method: 'scaled', cohort: 73 })
  const ai = scoreLabel({ score: 61, method: 'ai_marked' })
  assert.equal(est, '~64 (estimated)')
  assert.equal(scaled, '64 (scaled against 73 candidates)')
  assert.equal(ai, '~61 (AI-marked estimate)')
  for (const l of [est, scaled, ai]) assert.doesNotMatch(l, /official/i)
})

test('skills sort weakest first', () => {
  const rows = skillRows({ tone: { correct: 3, total: 4 }, graphs: { correct: 1, total: 4 }, inference: { correct: 2, total: 2 } }, (id) => id.toUpperCase())
  assert.deepEqual(rows, [
    { id: 'graphs', name: 'GRAPHS', correct: 1, total: 4, pct: 25 },
    { id: 'tone', name: 'TONE', correct: 3, total: 4, pct: 75 },
    { id: 'inference', name: 'INFERENCE', correct: 2, total: 2, pct: 100 },
  ])
})

test('time used reads like a clock', () => {
  assert.equal(formatDuration(5_940), '1 h 39 min')
  assert.equal(formatDuration(600), '10 min')
})

import { ordinal } from './mockResults.js'

test('percentiles read naturally', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 71, 100].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '71st', '100th'])
})
