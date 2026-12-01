import { test } from 'node:test'
import assert from 'node:assert/strict'
import { questionStyleOptions } from './questionStyles.js'

test('school subjects offer standard questions and reading passages', () => {
  assert.deepEqual(questionStyleOptions('Year 6').map(o => o.value), ['standard', 'passage'])
})

test('GAMSAT subjects also offer the GAMSAT unit formats', () => {
  const values = questionStyleOptions('GAMSAT').map(o => o.value)
  assert.deepEqual(values, ['standard', 'passage', 'gamsat_text', 'gamsat_compare', 'gamsat_short', 'gamsat_debate', 'gamsat_diagram', 'gamsat_data', 'gamsat_science'])
})

test('a topic already set to a GAMSAT format keeps it as an option', () => {
  assert.ok(questionStyleOptions('Stage 2', 'gamsat_science').some(o => o.value === 'gamsat_science'))
})
