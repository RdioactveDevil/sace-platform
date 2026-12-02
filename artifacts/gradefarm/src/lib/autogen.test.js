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

test('a question the server refuses takes the rest of its set out of the session', async () => {
  const { refusedSet } = await import('./autogen.js')
  const qs = [{ id: 'a1', passage_id: 'A' }, { id: 'a2', passage_id: 'A' }, { id: 'b1', passage_id: 'B' }, { id: 'x' }]
  assert.deepEqual(refusedSet(qs, qs[0]).sort(), ['a1', 'a2'])
  assert.deepEqual(refusedSet(qs, qs[3]), ['x'])
})

test('waiting never ends on busy while new sets may still come', async () => {
  const { nextWaitStep } = await import('./autogen.js')
  // The first request.
  assert.deepEqual(nextWaitStep('request', { status: 'done', questions: [{ id: 'q' }] }), { action: 'deliver' })
  assert.deepEqual(nextWaitStep('request', { status: 'busy' }), { action: 'poll' })
  assert.deepEqual(nextWaitStep('request', { status: 'capped' }), { action: 'checkSince', then: 'capped' })
  assert.deepEqual(nextWaitStep('request', { status: 'failed' }), { action: 'checkSince', then: 'failed' })
  assert.deepEqual(nextWaitStep('request', { status: 'done', questions: [] }), { action: 'checkSince', then: 'failed' })
  // Polling another run's progress.
  assert.deepEqual(nextWaitStep('poll', { running: true, questions: [] }, { canPoll: true }), { action: 'poll' })
  assert.deepEqual(nextWaitStep('poll', { running: false, questions: [{ id: 'q' }] }), { action: 'deliver' })
  assert.deepEqual(nextWaitStep('poll', { running: false, questions: [] }, { retriesLeft: 1 }), { action: 'retry' })
  assert.deepEqual(nextWaitStep('poll', { running: false, questions: [] }, { retriesLeft: 0 }), { action: 'stop', status: 'failed' })
  assert.deepEqual(nextWaitStep('poll', { running: true, questions: [] }, { canPoll: false }), { action: 'stop', status: 'failed' })
  // Questions published since the session started that this session doesn't have yet.
  assert.deepEqual(nextWaitStep('since', { questions: [{ id: 'q' }] }, { then: 'capped' }), { action: 'deliver' })
  assert.deepEqual(nextWaitStep('since', { questions: [] }, { then: 'capped' }), { action: 'stop', status: 'capped' })
})

test('only questions the session lacks are new', async () => {
  const { unseenRows } = await import('./autogen.js')
  assert.deepEqual(unseenRows([{ id: 'a' }, { id: 'b' }], [{ id: 'a' }]).map(q => q.id), ['b'])
})

test('a top-up whose connection dropped keeps checking for its sets', async () => {
  const { nextWaitStep, requestTopUp } = await import('./autogen.js')
  assert.deepEqual(nextWaitStep('request', { status: 'lost' }), { action: 'poll' })
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => { throw new TypeError('Load failed') }
  try { assert.deepEqual(await requestTopUp('GAMSAT Section 1', 'T1.1', 'exhausted'), { status: 'lost' }) } finally { globalThis.fetch = realFetch }
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'nope' }), { status: 500 })
  try { assert.deepEqual(await requestTopUp('GAMSAT Section 1', 'T1.1', 'exhausted'), { status: 'failed' }) } finally { globalThis.fetch = realFetch }
})
