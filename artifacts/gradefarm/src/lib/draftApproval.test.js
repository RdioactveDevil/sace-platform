import { test } from 'node:test'
import assert from 'node:assert/strict'
import { draftToQuestionRow } from './draftApproval.js'

const BASE = {
  id: '6f1c2c1e-0000-0000-0000-000000000001',
  status: 'pending',
  source: 'upload',
  source_file: 'paper.pdf',
  topic_code: 'BIO1',
  subject: 'GAMSAT Section 1',
  topic: 'Poetry',
  subtopic: 'Imagery',
  question: 'What does the speaker imply?',
  options: ['A', 'B', 'C', 'D'],
  answer_index: 2,
  solution: 'Because…',
  difficulty: 4,
  created_at: '2026-11-01T00:00:00Z',
  reviewed_at: null,
  reviewed_by: null,
}

test('copies the basic fields and builds the concept tag', () => {
  const row = draftToQuestionRow(BASE, 'admin_1')
  assert.equal(row.id, 'admin_1')
  assert.equal(row.subject, 'GAMSAT Section 1')
  assert.equal(row.topic, 'Poetry')
  assert.equal(row.subtopic, 'Imagery')
  assert.equal(row.concept_tag, 'gamsat section 1|poetry|imagery')
  assert.equal(row.difficulty, 4)
  assert.deepEqual(row.options, ['A', 'B', 'C', 'D'])
  assert.equal(row.answer_index, 2)
  assert.equal(row.solution, 'Because…')
  assert.equal(row.tip, null)
})

test('keeps the passage, figures and curriculum links', () => {
  const row = draftToQuestionRow({
    ...BASE,
    passage_id: 'p-1',
    graph: { functions: [{ expr: 'x' }] },
    table_data: { headers: ['a'], rows: [['1']] },
    image_url: 'https://example.com/cartoon.png',
    diagram: { svg: '<svg/>' },
    curriculum_id: 'c-1',
    subtopic_id: 's-1',
  }, 'admin_1')
  assert.equal(row.passage_id, 'p-1')
  assert.deepEqual(row.graph, { functions: [{ expr: 'x' }] })
  assert.deepEqual(row.table_data, { headers: ['a'], rows: [['1']] })
  assert.equal(row.image_url, 'https://example.com/cartoon.png')
  assert.deepEqual(row.diagram, { svg: '<svg/>' })
  assert.equal(row.curriculum_id, 'c-1')
  assert.equal(row.subtopic_id, 's-1')
})

test('keeps the answer fields of non-multiple-choice questions', () => {
  const row = draftToQuestionRow({
    ...BASE,
    question_type: 'numeric',
    options: null,
    answer_index: null,
    answer: 9.8,
    tolerance: 0.1,
    unit: 'm/s²',
    accept: ['9.8'],
    case_sensitive: false,
    items: ['a', 'b'],
    answer_indices: [0, 2],
    hotspots: [{ x: 1, y: 2, w: 3, h: 4, correct: true }],
    markers: [{ x: 5, y: 6, answer: 'nucleus' }],
    labels: ['nucleus'],
    total_marks: 3,
    marking_scheme: [{ mark: 1, criterion: 'units' }],
  }, 'admin_1')
  assert.equal(row.question_type, 'numeric')
  assert.equal(row.answer, 9.8)
  assert.equal(row.tolerance, 0.1)
  assert.equal(row.unit, 'm/s²')
  assert.deepEqual(row.accept, ['9.8'])
  assert.equal(row.case_sensitive, false)
  assert.deepEqual(row.items, ['a', 'b'])
  assert.deepEqual(row.answer_indices, [0, 2])
  assert.deepEqual(row.hotspots, [{ x: 1, y: 2, w: 3, h: 4, correct: true }])
  assert.deepEqual(row.markers, [{ x: 5, y: 6, answer: 'nucleus' }])
  assert.deepEqual(row.labels, ['nucleus'])
  assert.equal(row.total_marks, 3)
  assert.deepEqual(row.marking_scheme, [{ mark: 1, criterion: 'units' }])
})

test('leaves out review-queue fields and empty values', () => {
  const row = draftToQuestionRow({ ...BASE, graph: null, passage_id: undefined }, 'admin_1')
  for (const k of ['status', 'source', 'source_file', 'topic_code', 'created_at', 'reviewed_at', 'reviewed_by', 'graph', 'passage_id']) {
    assert.ok(!(k in row), `${k} should not be copied`)
  }
})

test('falls back to the topic and difficulty 3', () => {
  const row = draftToQuestionRow({ ...BASE, subtopic: '', difficulty: null }, 'admin_1')
  assert.equal(row.subtopic, 'Poetry')
  assert.equal(row.difficulty, 3)
  assert.equal(row.concept_tag, 'gamsat section 1|poetry|poetry')
})

test("keeps the question's place in its unit", () => {
  assert.equal(draftToQuestionRow({ ...BASE, set_position: 2 }, 'admin_1').set_position, 2)
})

test('a draft is saved without the passage attached for display', async () => {
  const { draftForSave } = await import('./draftApproval.js')
  const saved = draftForSave({ ...BASE, passage_id: 'p-1', passage: { id: 'p-1', body: 'x' } })
  assert.ok(!('passage' in saved))
  assert.equal(saved.passage_id, 'p-1')
  assert.equal(saved.question, BASE.question)
})

test('a live question with the same wording only repeats a draft about the same stimulus', async () => {
  const { repeatsLiveQuestion } = await import('./draftApproval.js')
  const draft = { ...BASE, passage_id: 'p-2' }
  assert.equal(repeatsLiveQuestion(draft, [{ id: 'x', passage_id: 'p-1' }]), false)
  assert.equal(repeatsLiveQuestion(draft, [{ id: 'x', passage_id: 'p-2' }]), true)
  assert.equal(repeatsLiveQuestion(BASE, [{ id: 'x', passage_id: null }]), true)
  assert.equal(repeatsLiveQuestion(BASE, [{ id: 'x', passage_id: 'p-1' }]), false)
  assert.equal(repeatsLiveQuestion(BASE, []), false)
})

test("keeps the question's skills", () => {
  assert.deepEqual(draftToQuestionRow({ ...BASE, skills: ['main_idea'] }, 'admin_1').skills, ['main_idea'])
})

test("a GAMSAT draft with no skills can't be approved", async () => {
  const { missingSkills } = await import('./draftApproval.js')
  assert.equal(missingSkills({ skills: [] }, 'GAMSAT Section 1'), true)
  assert.equal(missingSkills({}, 'GAMSAT Section 3'), true)
  assert.equal(missingSkills({}, 'Year 6 English'), false)
  assert.equal(missingSkills({ skills: ['main_idea'] }, 'GAMSAT Section 1'), false)
})

test('a draft with every skill removed is saved with none, so approval can say why', async () => {
  const { draftForSave } = await import('./draftApproval.js')
  assert.equal(draftForSave({ ...BASE, skills: [] }).skills, null)
  assert.deepEqual(draftForSave({ ...BASE, skills: ['main_idea'] }).skills, ['main_idea'])
  assert.ok(!('skills' in draftForSave(BASE)))
})
