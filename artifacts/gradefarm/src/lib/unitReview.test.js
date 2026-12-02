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
