import { skillListForSubject } from './gamsatSkills.js'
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
  'curriculum_id', 'subtopic_id', 'set_position', 'skills',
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
  // A list emptied in the review panel is stored as none (the column allows
  // 1–3 or null), so approving gives the "choose a skill" message.
  if (Array.isArray(row.skills) && row.skills.length === 0) row.skills = null
  return row
}

/**
 * A live question with the draft's exact wording (`rows`, from the same
 * subject) repeats the draft only when it is about the same stimulus: GAMSAT
 * units reuse stems like "What does the statement imply?" across units.
 */
export function repeatsLiveQuestion(draft, rows) {
  const passage = draft.passage_id || null
  return (rows || []).some(r => (r.passage_id || null) === passage)
}

/** A question from a subject with a skill list (GAMSAT) needs at least one skill before it goes live. */
export function missingSkills(draft, subjectName) {
  if (!skillListForSubject(subjectName)) return false
  return !(Array.isArray(draft?.skills) && draft.skills.length > 0)
}

/**
 * How to save a draft: an existing one (with an id) is a plain update, so a
 * GAMSAT reviewer, who may update but not insert drafts, can save edits; a
 * new one is inserted.
 */
export function draftSaveCall(draft) {
  const { id, ...row } = draftForSave(draft)
  return id ? { method: 'update', id, row } : { method: 'insert', id: null, row }
}
