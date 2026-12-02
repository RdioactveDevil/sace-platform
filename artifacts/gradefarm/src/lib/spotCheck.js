// Plain words for the Spot-check tab (components/SpotCheck.jsx): why a set did
// or didn't pass the auto-check gates, what each automatic fix changed, and
// how seeding is going.

import { FLAG_LABEL } from './unitReview.js'

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']
const SET_REASON = {
  exam_check_failed: "The exam check didn't run",
  figure: 'The figure is missing or broken',
  duplicate: 'Too close to an existing passage',
  too_few: 'Too few questions passed',
}
const QUESTION_REASON = {
  answer: "The answer check didn't confirm the key",
  exam_score: 'Low exam-likeness score',
}

/** One line per gate reason, set-level first, then "Question n: …". */
export function gateSummary(report) {
  if (!report) return []
  const lines = (report.reasons || []).map(r => SET_REASON[r] || r)
  ;(report.questions || []).forEach((q, i) => {
    for (const r of q.reasons || []) {
      const text = r.startsWith('flag:') ? (FLAG_LABEL[r.slice(5)] || r.slice(5)) : (QUESTION_REASON[r] || r)
      lines.push(`Question ${i + 1}: ${text}`)
    }
  })
  return lines
}

/** One fix-log entry in words. */
export function fixSummary(entry) {
  const undone = entry?.undone ? ' (undone)' : ''
  if (entry?.kind === 'key') return `Answer changed from ${LETTERS[entry.from] ?? entry.from} to ${LETTERS[entry.to] ?? entry.to}${undone}`
  if (entry?.kind === 'hidden') return `${entry.position ? `Question ${entry.position} hidden` : 'A question was hidden'}${undone}`
  if (entry?.kind === 'pulled') return `Set pulled${entry.why ? `: ${entry.why}` : ''}${undone}`
  if (entry?.kind === 'retired') return 'Retired'
  return String(entry?.kind || '')
}

/** The seeding progress line for the admin's "Seed GAMSAT practice" control. */
export function seedLine(r) {
  if (r?.done) return 'Every topic has 30 live sets'
  return `${r.topic}: ${r.liveSets} of ${r.target} sets${r.busy ? ' (another run is writing for this topic)' : ''}`
}

/** The seed loop's memory: a topic that adds no sets twice in a row, or errors, is skipped for the rest of the run. */
export function seedProgress(state, r) {
  const skip = [...(state?.skip || [])]
  const last = { ...(state?.last || {}) }
  if (r?.error) { if (r.topic && !skip.includes(r.topic)) skip.push(r.topic); return { skip, last } }
  if (r?.topic && !r.busy) {
    if (last[r.topic] === r.liveSets && !skip.includes(r.topic)) skip.push(r.topic)
    last[r.topic] = r.liveSets
  }
  return { skip, last }
}
