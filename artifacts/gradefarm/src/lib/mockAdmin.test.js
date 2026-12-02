import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fillRows, destinationOptions, sectionOf, themeSlots } from './mockAdmin.js'

const blueprint = { s1: { Prose: 19, Poetry: 7 }, s3: { Biology: 30 } }

test('fill rows mark short, ok and over', () => {
  assert.deepEqual(fillRows({ s1: { Prose: 16, Poetry: 8 }, s3: { Biology: 33 } }, blueprint), [
    { section: 's1', topic: 'Prose', has: 16, needs: 19, state: 'short' },
    { section: 's1', topic: 'Poetry', has: 8, needs: 7, state: 'ok' },
    { section: 's3', topic: 'Biology', has: 33, needs: 30, state: 'over' },
  ])
})

test('only mocks with room are offered, the suggestion first', () => {
  const papers = [
    { id: 'mA', name: 'Mock A', status: 'draft', blueprint, fill: { s1: { Poetry: 6 }, s3: {} } },
    { id: 'mB', name: 'Mock B', status: 'draft', blueprint, fill: { s1: { Poetry: 2 }, s3: {} } },
    { id: 'mC', name: 'Mock C', status: 'draft', blueprint, fill: { s1: { Poetry: 9 }, s3: {} } },
    { id: 'mD', name: 'Mock D', status: 'live', blueprint, fill: { s1: { Poetry: 0 }, s3: {} } },
  ]
  assert.deepEqual(destinationOptions(papers, 's1', 'Poetry', 3), [
    { value: 'mB', label: 'Mock B (suggested · Poetry 2/7)' },
    { value: 'mA', label: 'Mock A (Poetry 6/7)' },
    { value: 'bank', label: 'Live bank' },
  ])
  assert.deepEqual(destinationOptions(papers, null, 'Poetry', 1), [{ value: 'bank', label: 'Live bank' }])
  assert.equal(sectionOf('GAMSAT Section 3'), 's3')
})

test('theme slots are the draft mocks missing that task', () => {
  const papers = [{ id: 'mA', name: 'Mock A', status: 'draft', fill: { themes: { A: true, B: false } } }, { id: 'mB', name: 'Mock B', status: 'live', fill: { themes: { A: false, B: false } } }]
  assert.deepEqual(themeSlots(papers, 'B'), [{ paperId: 'mA', label: 'Approve for Mock A' }])
  assert.deepEqual(themeSlots(papers, 'A'), [])
})

test('the bank is the default once a topic is at blueprint, and a full section offers no mock', () => {
  const at = [
    { id: 'mA', name: 'Mock A', status: 'draft', blueprint, fill: { s1: { Poetry: 7 }, s3: {} } },
  ]
  assert.deepEqual(destinationOptions(at, 's1', 'Poetry', 1), [
    { value: 'bank', label: 'Live bank' },
    { value: 'mA', label: 'Mock A (Poetry 7/7)' },
  ])
  // Section 1 here totals 26; at 25 there is room for one question, not two.
  const nearlyFull = [{ id: 'mA', name: 'Mock A', status: 'draft', blueprint, fill: { s1: { Prose: 19, Poetry: 6 }, s3: {} } }]
  assert.equal(destinationOptions(nearlyFull, 's1', 'Poetry', 1)[0].value, 'mA')
  assert.deepEqual(destinationOptions(nearlyFull, 's1', 'Poetry', 2), [{ value: 'bank', label: 'Live bank' }])
})
