import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gateSummary, fixSummary, seedLine } from './spotCheck.js'

test('gate reasons read in plain words', () => {
  const lines = gateSummary({ reasons: ['exam_check_failed', 'too_few'], questions: [{ reasons: ['flag:below_reference_level', 'answer'] }, { reasons: [] }] })
  assert.ok(lines.includes("The exam check didn't run"))
  assert.ok(lines.includes('Too few questions passed'))
  assert.ok(lines.includes('Question 1: Easier than the ACER practice papers'))
  assert.ok(lines.includes("Question 1: The answer check didn't confirm the key"))
  assert.deepEqual(gateSummary(null), [])
})

test('fix log lines', () => {
  assert.equal(fixSummary({ kind: 'key', from: 1, to: 2 }), 'Answer changed from B to C')
  assert.equal(fixSummary({ kind: 'hidden', questionId: 'q4', position: 4 }), 'Question 4 hidden')
  assert.equal(fixSummary({ kind: 'hidden', questionId: 'q4' }), 'A question was hidden')
  assert.equal(fixSummary({ kind: 'pulled', why: '3 reports' }), 'Set pulled: 3 reports')
  assert.equal(fixSummary({ kind: 'key', from: 0, to: 3, undone: true }), 'Answer changed from A to D (undone)')
})

test('seed progress line', () => {
  assert.equal(seedLine({ topic: 'Poetry', liveSets: 4, target: 30 }), 'Poetry: 4 of 30 sets')
  assert.equal(seedLine({ done: true }), 'Every topic has 30 live sets')
  assert.equal(seedLine({ topic: 'Prose', liveSets: 2, target: 30, busy: true }), 'Prose: 2 of 30 sets (another run is writing for this topic)')
})

test('seeding skips a topic that makes no progress', async () => {
  const { seedProgress } = await import('./spotCheck.js')
  let st = { skip: [], last: {} }
  st = seedProgress(st, { topic: 'Prose', liveSets: 4 })
  assert.deepEqual(st.skip, [])
  st = seedProgress(st, { topic: 'Prose', liveSets: 4 })
  assert.deepEqual(st.skip, ['Prose'], 'no new sets: move on')
  st = seedProgress(st, { error: 'timed out', topic: 'Visual' })
  assert.deepEqual(st.skip, ['Prose', 'Visual'], 'an error on a topic: move on')
  assert.deepEqual(seedProgress({ skip: [], last: {} }, { topic: 'Poetry', liveSets: 6, busy: true }).skip, [], 'busy is not stuck')
})
