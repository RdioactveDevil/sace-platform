import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mapAndDedupeQuestions } from './questionDedupe.js'

test('the same question text about different stimuli is kept for each', () => {
  const rows = [
    { id: 'a', question: 'What does the statement imply?', passage_id: 'p1', topic: 'Short', subtopic: 'Short' },
    { id: 'b', question: 'What does the statement imply?', passage_id: 'p2', topic: 'Short', subtopic: 'Short' },
  ]
  assert.deepEqual(mapAndDedupeQuestions(rows, 'GAMSAT Section 1').map(q => q.id), ['a', 'b'])
})

test('a repeated standalone question is still dropped', () => {
  const rows = [
    { id: 'a', question: 'What is 2 + 2?', topic: 'T', subtopic: 'S' },
    { id: 'b', question: ' what is 2 + 2? ', topic: 'T', subtopic: 'S' },
  ]
  assert.deepEqual(mapAndDedupeQuestions(rows, 'Maths').map(q => q.id), ['a'])
})

test('options stored as text are parsed and a concept tag is filled in', () => {
  const [q] = mapAndDedupeQuestions([{ id: 'a', question: 'Q', options: '["x","y"]', topic: 'T', subtopic: 'S' }], 'Maths')
  assert.deepEqual(q.options, ['x', 'y'])
  assert.equal(q.concept_tag, 'maths|t|s')
})
