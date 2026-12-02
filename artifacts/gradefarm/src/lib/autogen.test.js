import { test } from 'node:test'
import assert from 'node:assert/strict'
import { waitMessage, nextPoll, unitEnded, comebackEarned, WAIT_COPY, OUT_TODAY_COPY, READY_COPY } from './autogen.js'

test('the wait screen tells the truth', () => {
  assert.equal(OUT_TODAY_COPY, 'No new questions on this topic today. Try another topic or a mixed session.')
  assert.equal(WAIT_COPY, 'Your next set is being written, about 1–2 minutes.')
  assert.equal(READY_COPY, 'Your questions are ready')
  assert.equal(waitMessage('capped'), OUT_TODAY_COPY)
  assert.equal(waitMessage('failed'), OUT_TODAY_COPY)
  assert.equal(waitMessage('busy'), WAIT_COPY)
  assert.equal(waitMessage('running'), WAIT_COPY)
  assert.equal(waitMessage('ready'), READY_COPY)
})

test('polling gives up after 5 minutes', () => {
  assert.equal(nextPoll(0, 60_000), 10_000)
  assert.equal(nextPoll(0, 300_001), null)
})

test('a unit ends when the passage changes', () => {
  assert.equal(unitEnded({ passage_id: 'a' }, { passage_id: 'b' }), true)
  assert.equal(unitEnded({ passage_id: 'a' }, { passage_id: 'a' }), false)
  assert.equal(unitEnded({ passage_id: 'a' }, null), true)
  assert.equal(unitEnded(null, { passage_id: 'a' }), false)
})

test('comeback bonus needs half right', () => {
  assert.equal(comebackEarned([true, false]), true)
  assert.equal(comebackEarned([true, false, false]), false)
  assert.equal(comebackEarned([]), false)
})
