import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gateSummary, fixSummary } from './spotCheck.js'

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



test('the seed job reads in plain words', async () => {
  const { seedJobLine } = await import('./spotCheck.js')
  assert.equal(seedJobLine({ active: true, stalled: false, note: 'Prose: 4 of 30 sets' }), 'Seeding on the server. Prose: 4 of 30 sets')
  assert.equal(seedJobLine({ active: true, stalled: true, note: 'Prose: 4 of 30 sets' }), 'Seeding has stalled. Prose: 4 of 30 sets. Resume to carry on.')
  assert.equal(seedJobLine({ active: false, note: 'Every topic has 30 live sets' }), 'Every topic has 30 live sets')
  assert.equal(seedJobLine({ active: false }), '')
})
