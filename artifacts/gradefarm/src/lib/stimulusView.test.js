import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stimulusHeading, visibleParts, hasFigure } from './stimulusView.js'

test('a plain prose passage shows no parts, image or figure', () => {
  const p = { kind: 'prose', body: 'x' }
  assert.deepEqual(visibleParts(p, 1), [])
  assert.equal(hasFigure(p), false)
  assert.equal(stimulusHeading(p.kind, 0), 'Read the passage')
})

test('a follow-on part shows only from its question onwards', () => {
  const p = { kind: 'science', body: 'x', parts: [{ label: 'I', body: 'a' }, { label: 'II', body: 'b', from_position: 3 }] }
  const labels = (pos) => visibleParts(p, pos).map(x => x.label)
  assert.deepEqual(labels(2), ['I'])
  assert.deepEqual(labels(3), ['I', 'II'])
  assert.deepEqual(labels(4), ['I', 'II'])
  assert.deepEqual(labels(null), ['I'])
})

test('headings follow the kind and number of texts', () => {
  assert.equal(stimulusHeading('prose', 2), 'Read the passages')
  assert.equal(stimulusHeading('poem', 1), 'Read the poem')
  assert.equal(stimulusHeading('poem', 2), 'Read the poems')
  assert.equal(stimulusHeading('drama', 0), 'Read the extract')
  assert.equal(stimulusHeading('lyrics', 0), 'Read the lyrics')
  assert.equal(stimulusHeading('quote', 0), 'Consider the following')
  assert.equal(stimulusHeading('debate', 0), 'Read the comments')
  assert.equal(stimulusHeading('image', 0), 'Look at the image')
  assert.equal(stimulusHeading('diagram', 0), 'Look at the diagram')
  assert.equal(stimulusHeading('science', 0), 'Use the following information')
  assert.equal(stimulusHeading(undefined, 0), 'Read the passage')
})

test('a table, graph or diagram counts as a figure', () => {
  assert.equal(hasFigure({ table_data: { headers: ['a'], rows: [] } }), true)
  assert.equal(hasFigure({ graph: { points: [] } }), true)
  assert.equal(hasFigure({ diagram: { svg: '<svg/>' } }), true)
  assert.equal(hasFigure(null), false)
})
