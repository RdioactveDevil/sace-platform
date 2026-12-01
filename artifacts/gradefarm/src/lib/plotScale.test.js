import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeScale, logTicks, stackSeries, dashArray } from './plotScale.js'

test('linear axes map as before', () => {
  assert.equal(makeScale([0, 10], 'linear', [60, 436])(5), 248)
  assert.equal(makeScale([0, 10], undefined, [258, 18])(0), 258)
})

test('log axes map decades evenly', () => {
  const s = makeScale([1, 1000], 'log', [0, 300])
  assert.ok(Math.abs(s(10) - 100) < 1e-9)
  assert.ok(Math.abs(s(100) - 200) < 1e-9)
})

test('log ticks are decades with 2–9 minors', () => {
  const t = logTicks([1, 100])
  assert.deepEqual(t.major, [1, 10, 100])
  assert.ok(t.minor.includes(2) && t.minor.includes(50))
  assert.ok(!t.minor.includes(10))
})

test('stacked areas add up in order', () => {
  const out = stackSeries([
    { kind: 'area', stack: 'a', points: [[0, 1], [1, 2]] },
    { kind: 'area', stack: 'a', points: [[0, 3], [1, 4]] },
    { kind: 'line', points: [[0, 9], [1, 9]] },
  ])
  assert.deepEqual(out[1].points, [[0, 4], [1, 6]])
  assert.deepEqual(out[1].base, [[0, 1], [1, 2]])
  assert.deepEqual(out[2].points, [[0, 9], [1, 9]])
})

test('dash styles map to stroke patterns', () => {
  assert.equal(dashArray('dashed'), '6 4')
  assert.equal(dashArray('dotted'), '2 3')
  assert.equal(dashArray('solid'), undefined)
})
