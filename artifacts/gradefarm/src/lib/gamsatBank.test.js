import { test } from 'node:test'
import assert from 'node:assert/strict'
import { progressLabel, bandShares, runFill, DIFFICULTY_TARGET } from './gamsatBank.js'

test('progress label counts live and waiting', () => {
  assert.equal(progressLabel({ live: 62, waiting: 18, target: 90 }), '62 live + 18 waiting / 90')
  assert.equal(progressLabel({ live: 3, waiting: 0, target: null }), '3 live + 0 waiting')
})

test('band shares are fractions', () => {
  assert.deepEqual(bandShares({ easy: 1, medium: 2, hard: 1 }), { easy: 0.25, medium: 0.5, hard: 0.25 })
  assert.deepEqual(bandShares({ easy: 0, medium: 0, hard: 0 }), { easy: 0, medium: 0, hard: 0 })
  assert.deepEqual(DIFFICULTY_TARGET, { easy: 0.25, medium: 0.45, hard: 0.3 })
})

test('the fill loop stops at target, on stop, and after three empty steps', async () => {
  const steps = [{ inserted: 4, deficit: 4 }, { inserted: 4, deficit: 0 }]
  const seen = []
  const done = await runFill('t1', { post: async (path, body) => { seen.push([path, body]); return steps.shift() }, onStep: () => {}, shouldStop: () => false })
  assert.deepEqual(done, { reason: 'done', inserted: 8 })
  assert.deepEqual(seen[0], ['/api/admin/gamsat/fill', { topicId: 't1' }])

  let n = 0
  const stopped = await runFill('t1', { post: async () => ({ inserted: 2, deficit: 10 }), onStep: () => {}, shouldStop: () => ++n > 2 })
  assert.deepEqual(stopped, { reason: 'stopped', inserted: 4 })

  let calls = 0
  const stalled = await runFill('t1', { post: async () => { calls++; return { inserted: 0, deficit: 10 } }, onStep: () => {}, shouldStop: () => false })
  assert.deepEqual([stalled.reason, stalled.inserted, calls], ['stalled', 0, 3])

  const reset = [{ inserted: 0, deficit: 5 }, { inserted: 0, deficit: 5 }, { inserted: 3, deficit: 2 }, { inserted: 2, deficit: 0 }]
  assert.deepEqual(await runFill('t1', { post: async () => reset.shift(), onStep: () => {}, shouldStop: () => false }), { reason: 'done', inserted: 5 })
})

test('two errors in a row end the fill with the message', async () => {
  const steps = [() => { throw new Error('busy') }, () => ({ inserted: 1, deficit: 3 }), () => { throw new Error('busy') }, () => { throw new Error('down') }]
  const r = await runFill('t1', { post: async () => steps.shift()(), onStep: () => {}, shouldStop: () => false })
  assert.deepEqual(r, { reason: 'error', inserted: 1, error: 'down' })
})
