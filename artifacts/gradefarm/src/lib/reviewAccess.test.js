import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canReview, isGamsatDraft, decideInQueue } from './reviewAccess.js'

test('canReview lets admins and reviewers in', () => {
  assert.equal(canReview({ is_admin: true }), true)
  assert.equal(canReview({ is_gamsat_reviewer: true }), true)
  assert.equal(canReview({ is_tutor: true }), false)
  assert.equal(canReview(null), false)
})

test('GAMSAT drafts approve through the server and unit drafts don\'t publish one at a time', async () => {
  assert.equal(isGamsatDraft({ subject: 'GAMSAT Section 1' }), true)
  assert.equal(isGamsatDraft({ subject: 'Chemistry' }), false)

  const calls = []
  const post = async (path, body) => {
    calls.push([path, body])
    if (path.endsWith('/publish')) { const e = new Error('Still waiting on 2 question(s)'); throw e }
    return { decision: body.decision, published: 0 }
  }
  const m = await decideInQueue({ id: 'd1', passage_id: 'p1' }, 'approve', post)
  assert.deepEqual(calls, [['/api/admin/gamsat/drafts/d1/decision', { decision: 'approve' }], ['/api/admin/gamsat/units/p1/publish', {}]])
  assert.equal(m, 'Approved. This unit goes live once every question in it is decided (still waiting on 2 question(s)).')

  const live = await decideInQueue({ id: 'd2', passage_id: 'p2' }, 'reject', async (path) => (path.endsWith('/publish') ? { published: 3 } : { published: 0 }))
  assert.equal(live, 'Rejected. The unit is now complete: 3 question(s) published.')

  const solo = await decideInQueue({ id: 'd3', passage_id: null }, 'approve', async () => ({ published: 1 }))
  assert.equal(solo, 'Question published to the live bank.')

  await assert.rejects(decideInQueue({ id: 'd4', passage_id: 'p4' }, 'approve', async (path) => {
    if (path.endsWith('/publish')) throw new Error('Part B is introduced by question 3, which was rejected')
    return { published: 0 }
  }), /Part B is introduced/)
})
