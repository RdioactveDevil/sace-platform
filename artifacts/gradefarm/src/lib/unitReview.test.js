import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupUnits, questionFlags, sortUnits, bulkApprovable, unitFlagged } from './unitReview.js'

const q = (id, extra = {}) => ({ id, passage_id: 'p1', set_position: 1, created_at: '2026-12-01T00:00:00Z', ...extra })
const ok = { answer: { verdict: 'correct', explanation: '' }, exam: { score: 4, flags: [], note: '' } }

test('units group by passage in position order', () => {
  const units = groupUnits([
    q('b', { set_position: 2, passage: { id: 'p1', body: 'x' } }),
    q('a', { set_position: 1 }),
    q('solo', { passage_id: null, set_position: null }),
    q('c', { passage_id: 'p2', set_position: 1 }),
  ])
  assert.deepEqual(units.map(u => [u.key, u.passageId, u.questions.map(x => x.id)]), [['p1', 'p1', ['a', 'b']], ['solo', null, ['solo']], ['p2', 'p2', ['c']]])
  assert.deepEqual(units[0].passage, { id: 'p1', body: 'x' })
})

test('flags come from both checks', () => {
  assert.deepEqual(questionFlags({ checks: ok }), [])
  assert.deepEqual(questionFlags({ checks: { answer: { verdict: 'wrong_answer' }, exam: { score: 2, flags: ['too_wordy'] } } }), ['wrong_answer', 'too_wordy', 'low_exam_score'])
  assert.deepEqual(questionFlags({ checks: null }), [])
  assert.deepEqual(questionFlags({}), [])
})

test('flagged units sort first', () => {
  const clean = { key: 'x', questions: [q('1', { checks: ok, created_at: '2026-11-01T00:00:00Z' })] }
  const flagged = { key: 'y', questions: [q('2', { checks: { ...ok, exam: { score: 1, flags: [] } }, created_at: '2026-12-01T00:00:00Z' })] }
  const older = { key: 'z', questions: [q('3', { checks: ok, created_at: '2026-10-01T00:00:00Z' })] }
  assert.equal(unitFlagged(flagged), true)
  assert.deepEqual(sortUnits([clean, flagged, older]).map(u => u.key), ['y', 'z', 'x'])
})

test('approve unit never includes a disputed answer', () => {
  const unit = { questions: [
    q('a', { checks: ok }),
    q('b', { checks: { answer: { verdict: 'wrong_answer' }, exam: null } }),
    q('c', { checks: null }),
    q('d', { checks: ok, decision: 'reject' }),
  ] }
  assert.deepEqual(bulkApprovable(unit), { approve: ['a'], held: ['b', 'c'] })
})

import { draftSaveCall } from './draftApproval.js'

test('an existing draft saves with a plain update (reviewers have no insert)', () => {
  assert.deepEqual(draftSaveCall({ id: 'd1', question: 'Q', passage: { id: 'p' }, skills: [] }), { method: 'update', id: 'd1', row: { question: 'Q', skills: null } })
  assert.deepEqual(draftSaveCall({ question: 'New' }), { method: 'insert', id: null, row: { question: 'New' } })
})

import { editPatch, readyToPublish, disputed } from './unitReview.js'

test('editing the key, options or stem clears the answer check; other edits keep it', () => {
  const orig = { id: 'd1', status: 'pending', decision: null, question: 'Q?', options: ['a', 'b'], answer_index: 0, solution: 's', skills: ['x'], checks: { answer: { verdict: 'correct', explanation: '' }, exam: { score: 4, flags: [], note: '' } } }
  const keyChanged = editPatch(orig, { ...orig, answer_index: 1 })
  assert.deepEqual(keyChanged, { answer_index: 1, checks: { answer: null, exam: { score: 4, flags: [], note: '' } } })
  assert.deepEqual(editPatch(orig, { ...orig, solution: 'better', skills: ['x', 'y'] }), { solution: 'better', skills: ['x', 'y'] })
  assert.deepEqual(editPatch(orig, { ...orig, options: ['a', 'c'] }).checks.answer, null)
  // Status, decision and stale checks are never written back from the editor.
  const p = editPatch(orig, { ...orig, status: 'approved', decision: 'approve', question: 'Q2?' })
  assert.equal('status' in p, false)
  assert.equal('decision' in p, false)
  assert.deepEqual(editPatch(orig, { ...orig, skills: [] }), { skills: null })
})

test('a unit with every question decided can be published', () => {
  assert.equal(readyToPublish({ passageId: 'p1', questions: [{ decision: 'approve' }, { decision: 'reject' }] }), true)
  assert.equal(readyToPublish({ passageId: 'p1', questions: [{ decision: 'approve' }, { decision: null }] }), false)
  assert.equal(readyToPublish({ passageId: null, questions: [{ decision: 'approve' }] }), false)
})

test('a question the checker disputes or never checked counts as disputed', () => {
  assert.equal(disputed({ checks: { answer: { verdict: 'correct' } } }), false)
  assert.equal(disputed({ checks: { answer: { verdict: 'wrong_answer' } } }), true)
  assert.equal(disputed({ checks: null }), true)
})

import { clearStaleCheck } from './unitReview.js'

test('the old queue clears the answer check when the key or graph changes', () => {
  const orig = { question: 'Q', options: ['a'], answer_index: 0, diagram: { figure: 1 }, checks: { answer: { verdict: 'correct' }, exam: null } }
  assert.equal(clearStaleCheck(orig, { ...orig, topic: 'new' }).checks.answer.verdict, 'correct')
  assert.equal(clearStaleCheck(orig, { ...orig, diagram: { figure: 2 } }).checks.answer, null)
  assert.equal(clearStaleCheck(orig, { ...orig, answer_index: 1 }).checks.answer, null)
  assert.equal(clearStaleCheck({ ...orig, checks: null }, { ...orig, checks: null, answer_index: 1 }).checks, null)
})
