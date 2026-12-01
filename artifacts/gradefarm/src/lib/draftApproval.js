// Turning an approved review-queue draft (draft_questions) into a live
// question (questions). Everything a student needs to answer the question
// comes across: its passage, figures, answer fields for every question type,
// marking scheme and curriculum links. Review-queue bookkeeping (status,
// source file, reviewer) stays on the draft.

/** Columns that mean the same on a draft and a live question, copied when set. */
const CARRIED = [
  'options', 'answer_index', 'question_type',
  'answer_indices', 'answer', 'tolerance', 'unit', 'accept', 'case_sensitive',
  'items', 'hotspots', 'markers', 'labels',
  'total_marks', 'marking_scheme',
  'graph', 'table_data', 'image_url', 'diagram', 'passage_id',
  'curriculum_id', 'subtopic_id', 'set_position',
]

/**
 * The live `questions` row for an approved draft.
 * @param {object} draft  draft_questions row
 * @param {string} id     id for the new question
 */
export function draftToQuestionRow(draft, id) {
  const subtopic = draft.subtopic || draft.topic
  const row = {
    id,
    subject: draft.subject,
    topic: draft.topic,
    subtopic,
    concept_tag: `${draft.subject}|${draft.topic}|${subtopic}`.toLowerCase(),
    difficulty: draft.difficulty ?? 3,
    question: draft.question,
    solution: draft.solution ?? '',
    tip: null,
  }
  for (const k of CARRIED) {
    if (draft[k] !== null && draft[k] !== undefined) row[k] = draft[k]
  }
  return row
}

/** A draft as stored: without the passage the review screen attaches for display. */
export function draftForSave(draft) {
  const { passage: _passage, ...row } = draft
  return row
}
