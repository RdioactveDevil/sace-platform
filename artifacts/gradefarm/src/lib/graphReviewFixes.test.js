import test from 'node:test'
import assert from 'node:assert/strict'
import { logTicks, stackSeries } from './plotScale.js'
import { parseFigureJson, latestOnly } from './graphEditor.js'

test('a log axis inside one decade still gets at least two labelled ticks', () => {
  assert.deepEqual(logTicks([2, 8]).major, [2, 5])
  assert.deepEqual(logTicks([2, 50]).major, [2, 5, 10, 20, 50])
  assert.deepEqual(logTicks([3, 8]).major, [3, 4, 5, 6, 7, 8])
  assert.deepEqual(logTicks([1, 100]).major, [1, 10, 100])
  assert.ok(!logTicks([2, 50]).minor.includes(5))
})

test('stacking skips series without points', () => {
  const out = stackSeries([null, { kind: 'area', stack: 'g' }, { kind: 'area', stack: 'g', points: [[0, 1]] }])
  assert.equal(out[0], null)
  assert.deepEqual(out[2].points, [[0, 1]])
})

test('Advanced JSON must be a figure object', () => {
  assert.deepEqual(parseFigureJson('{"type":"radar"}'), { figure: { type: 'radar' } })
  assert.match(parseFigureJson('null').error, /figure/)
  assert.match(parseFigureJson('[1]').error, /figure/)
  assert.match(parseFigureJson('{').error, /JSON/)
})

test('only the newest preview response is used', () => {
  const seq = latestOnly()
  const a = seq.next(), b = seq.next()
  assert.equal(seq.isLatest(a), false)
  assert.equal(seq.isLatest(b), true)
  seq.cancel()
  assert.equal(seq.isLatest(b), false)
})

import { needsRecheck, afterRecheck, withStimulusDiagram } from './graphEditor.js'

test('an approve warns only for a question whose own graph or stimulus graph changed unchecked', () => {
  const changed = new Set(['p:p1', 'd:d9'])
  assert.equal(needsRecheck(changed, { id: 'd1', passage_id: 'p1' }), true)
  assert.equal(needsRecheck(changed, { id: 'd2', passage_id: 'p2' }), false)
  assert.equal(needsRecheck(changed, { id: 'd9' }), true)
  const after = afterRecheck(changed, { passageId: 'p1', ids: ['d1', 'd9'] })
  assert.deepEqual([...after], [])
  assert.deepEqual([...changed], ['p:p1', 'd:d9'], 'does not change the old set')
})

test('a saved stimulus graph reaches every question in its unit', () => {
  const drafts = [{ id: 'a', passage_id: 'p1', passage: { id: 'p1', body: 'x', diagram: { figure: 1 } } }, { id: 'b', passage_id: 'p2', passage: { id: 'p2' } }, { id: 'c' }]
  const out = withStimulusDiagram(drafts, 'p1', { figure: 2 })
  assert.deepEqual(out[0].passage, { id: 'p1', body: 'x', diagram: { figure: 2 } })
  assert.equal(out[1], drafts[1])
  assert.equal(out[2], drafts[2])
})
