import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePointsTable, formatPointsTable, setAt, liveWarning } from './graphEditor.js'

test('points tables round-trip and skip bad lines', () => {
  assert.deepEqual(parsePointsTable('1, 2\n3,4\nbad line\n5 6\n\n7, x'), [[1, 2], [3, 4], [5, 6]])
  assert.equal(formatPointsTable([[1, 2], [3.5, 4]]), '1, 2\n3.5, 4')
  assert.deepEqual(parsePointsTable(formatPointsTable([[0.1, 20], [1, 50]])), [[0.1, 20], [1, 50]])
})

test('setAt changes one field without touching the original', () => {
  const fig = { type: 'xy_plot', series: [{ label: 'A', model: { params: { n: 2 } } }] }
  const out = setAt(fig, ['series', 0, 'model', 'params', 'n'], 3)
  assert.equal(out.series[0].model.params.n, 3)
  assert.equal(fig.series[0].model.params.n, 2)
  assert.equal(out.series[0].label, 'A')
  assert.deepEqual(setAt({}, ['y2', 'label'], 'Lactate'), { y2: { label: 'Lactate' } })
})

test('the warning names how many live questions use this stimulus', () => {
  assert.equal(liveWarning(0), '')
  assert.match(liveWarning(3), /3 live questions/)
  assert.match(liveWarning(1), /1 live question use/)
})
