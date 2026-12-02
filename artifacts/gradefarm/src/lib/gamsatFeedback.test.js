import { test } from 'node:test'
import assert from 'node:assert/strict'
import { estimateTile, gapLabel, trendGlyph } from './gamsatFeedback.js'

test('estimate tiles say what they rest on', () => {
  assert.deepEqual(estimateTile({ score: 57.6, basis: 'mock+practice', answered: 240 }, 'Section 1'), { title: 'Section 1', value: '~58', sub: 'mock + 240 practice answers' })
  assert.deepEqual(estimateTile({ score: 60, basis: 'retake', answered: 10 }, 'Section 1').sub, 'from a retake')
  assert.deepEqual(estimateTile({ score: 60, basis: 'mock', answered: 10 }, 'Section 1').sub, 'from your mock')
  assert.deepEqual(estimateTile({ score: 55, basis: 'practice', answered: 240 }, 'Section 3').sub, '240 practice answers')
  assert.deepEqual(estimateTile({ score: 61, basis: 'essays', essays: 4 }, 'Section 2').sub, '4 essays')
  const thin = estimateTile({ score: null, answered: 20, needed: 40 }, 'Section 3')
  assert.equal(thin.value, 'Not enough yet')
  assert.equal(thin.sub, '40 more answers needed')
  assert.equal(estimateTile({ score: null, answered: 59, needed: 1 }, 'Section 3').sub, '1 more answer needed')
  assert.equal(estimateTile({ score: null, essays: 1, needed: 1 }, 'Section 2').sub, '1 more essay needed')
  assert.equal(estimateTile({ score: null, essays: 0, needed: 2 }, 'Section 2').sub, '2 more essays needed')
})

test('the gap to target', () => {
  assert.equal(gapLabel({ score: 58 }, 65), '7 to target')
  assert.equal(gapLabel({ score: 66.4 }, 65), '1 above target')
  assert.equal(gapLabel({ score: 65.2 }, 65), 'On target')
  assert.equal(gapLabel(null, 65), '')
  assert.equal(gapLabel({ score: 58 }, null), '')
})

test('trend glyphs', () => {
  assert.equal(trendGlyph('up'), '↑')
  assert.equal(trendGlyph('down'), '↓')
  assert.equal(trendGlyph(null), '')
})
