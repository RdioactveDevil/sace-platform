// The GAMSAT unit review screen's logic: grouping drafts into units (a
// stimulus and its questions), the flags each question carries from the
// answer and exam-likeness checks, the order units are shown in, and which
// questions "Approve unit" may approve.

const time = (q) => Date.parse(q?.created_at || '') || 0

/** Drafts grouped by stimulus, questions in unit order; a draft with no stimulus is a unit of its own. */
export function groupUnits(drafts) {
  const units = []
  const byKey = new Map()
  for (const d of drafts || []) {
    const key = d.passage_id || d.id
    let u = byKey.get(key)
    if (!u) {
      u = { key: String(key), passageId: d.passage_id || null, passage: null, questions: [] }
      byKey.set(key, u)
      units.push(u)
    }
    if (!u.passage && d.passage) u.passage = d.passage
    u.questions.push(d)
  }
  for (const u of units) u.questions.sort((a, b) => (a.set_position ?? 0) - (b.set_position ?? 0))
  return units
}

/** What the checks flagged on a question: a disputed answer, exam-likeness flags, and a low exam score (2 or less). */
export function questionFlags(q) {
  const c = q?.checks
  if (!c) return []
  const out = []
  if (c.answer && c.answer.verdict && c.answer.verdict !== 'correct') out.push(c.answer.verdict)
  if (c.exam) {
    out.push(...(Array.isArray(c.exam.flags) ? c.exam.flags : []))
    if (typeof c.exam.score === 'number' && c.exam.score <= 2) out.push('low_exam_score')
  }
  return out
}

export const unitFlagged = (unit) => unit.questions.some(q => questionFlags(q).length > 0)

/** Flagged units first, then the oldest. */
export function sortUnits(units) {
  const oldest = (u) => Math.min(...u.questions.map(time))
  return [...units].sort((a, b) => (unitFlagged(b) - unitFlagged(a)) || (oldest(a) - oldest(b)))
}

/**
 * Which undecided questions "Approve unit" approves: only those the answer
 * checker says are correct. The rest (disputed or never checked) are held for
 * the reviewer to approve one by one.
 */
export function bulkApprovable(unit) {
  const open = unit.questions.filter(q => !q.decision)
  return {
    approve: open.filter(q => q.checks?.answer?.verdict === 'correct').map(q => q.id),
    held: open.filter(q => q.checks?.answer?.verdict !== 'correct').map(q => q.id),
  }
}

/** Plain-English labels for flags. */
export const FLAG_LABEL = {
  wrong_answer: 'Answer checker disagrees with the key',
  wrong_question: 'Answer checker thinks the question is broken',
  error: "Answer check couldn't run",
  recall_not_reasoning: 'Tests recall, not reasoning',
  giveaway_distractor: 'Has a give-away wrong option',
  answer_in_question: 'Stem gives the answer away',
  too_easy_for_level: 'Too easy for GAMSAT',
  too_wordy: 'Too wordy',
  off_format: "Doesn't look like this GAMSAT question type",
  stimulus_not_needed: "Doesn't need the stimulus",
  ambiguous_best_answer: 'Two answers are defensible',
  low_exam_score: 'Low exam-likeness score',
  below_reference_level: 'Easier than the ACER practice papers',
}

/** Fields a reviewer can edit on a draft; nothing else (status, decision, checks) is written from the editor. */
const EDITABLE = ['question', 'options', 'answer_index', 'solution', 'skills', 'difficulty']
/** Changing these changes what the answer check judged, so its verdict no longer stands. */
const KEY_FIELDS = ['question', 'options', 'answer_index']
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * The update for an edited draft: only the fields that changed. When the stem,
 * options or key changed, the stored answer check is cleared, so "Approve
 * unit" holds the question until it is re-checked.
 */
export function editPatch(original, edited) {
  const patch = {}
  for (const k of EDITABLE) if (!same(original?.[k], edited?.[k])) patch[k] = edited[k]
  if (Array.isArray(patch.skills) && patch.skills.length === 0) patch.skills = null
  if (KEY_FIELDS.some(k => k in patch) && original?.checks?.answer) patch.checks = { ...original.checks, answer: null }
  return patch
}

/** A unit (with a stimulus) whose questions all have a decision, so it can be published. */
export const readyToPublish = (unit) => !!unit.passageId && unit.questions.length > 0 && unit.questions.every(q => q.decision)

/** The answer checker disputes this question's key, or hasn't checked it. */
export const disputed = (q) => q?.checks?.answer?.verdict !== 'correct'

/** The old review queue saves the whole draft: drop the stored answer verdict when the stem, options, key or graph changed. */
export function clearStaleCheck(original, edited) {
  const changed = [...KEY_FIELDS, 'diagram'].some(k => !same(original?.[k], edited?.[k]))
  return changed && edited?.checks?.answer ? { ...edited, checks: { ...edited.checks, answer: null } } : edited
}
