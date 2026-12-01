import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GAMSAT_SKILLS, skillListForSubject, skillName } from './gamsatSkills.js'

test("each section lists its skills in order", () => {
  assert.deepEqual(GAMSAT_SKILLS.s1.map(s => s.name), [
    'Main idea', 'Tone and attitude', 'Inference and implication', "Writer's purpose", 'Figurative language and imagery',
    'Meaning in context', 'Comparing texts', 'Evaluating arguments', 'Interpreting images', 'Reading social-science data',
  ])
  assert.deepEqual(GAMSAT_SKILLS.s3.map(s => s.name), [
    'Reading tables', 'Reading graphs', 'Applying a given equation or model', 'Calculation', 'Estimation and orders of magnitude',
    'Experimental design and controls', 'Drawing and testing conclusions', 'Working with unfamiliar notation', 'Core science knowledge',
  ])
  assert.deepEqual(GAMSAT_SKILLS.s1.map(s => s.id), ['main_idea', 'tone_attitude', 'inference', 'writers_purpose', 'figurative_language', 'meaning_in_context', 'comparing_texts', 'evaluating_arguments', 'interpreting_images', 'social_science_data'])
  assert.deepEqual(GAMSAT_SKILLS.s3.map(s => s.id), ['reading_tables', 'reading_graphs', 'applying_equation', 'calculation', 'estimation', 'experimental_design', 'drawing_conclusions', 'unfamiliar_notation', 'core_knowledge'])
})

test("subjects map to their section's list", () => {
  assert.equal(skillListForSubject('GAMSAT Section 1'), GAMSAT_SKILLS.s1)
  assert.equal(skillListForSubject('gamsat section 3'), GAMSAT_SKILLS.s3)
  assert.equal(skillListForSubject('GAMSAT Section 2'), null)
  assert.equal(skillListForSubject('Year 6 English'), null)
  assert.equal(skillListForSubject(undefined), null)
})

test('skill ids have display names', () => {
  assert.equal(skillName('calculation'), 'Calculation')
  assert.equal(skillName('nope'), '')
})
