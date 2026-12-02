// The GAMSAT bank board's logic: progress labels, the difficulty spread, and
// the Fill to target loop (one server step at a time, see
// api-server/src/lib/gamsat-bank.ts fillStep).

/** Target share of each difficulty band (matches the server's DIFFICULTY_TARGET). */
export const DIFFICULTY_TARGET = { easy: 0.25, medium: 0.45, hard: 0.3 }
export const BANDS = ['easy', 'medium', 'hard']
export const BAND_LABEL = { easy: 'Easy (1–2)', medium: 'Medium (3)', hard: 'Hard (4–5)' }

/** "62 live + 18 waiting / 90" (no "/ target" when the topic has none). */
export function progressLabel(t) {
  return `${t.live} live + ${t.waiting} waiting${t.target == null ? '' : ` / ${t.target}`}`
}

/** Each band's share of the questions so far, as fractions (all 0 when there are none). */
export function bandShares(difficulty) {
  const total = BANDS.reduce((n, b) => n + (difficulty?.[b] || 0), 0)
  return Object.fromEntries(BANDS.map(b => [b, total ? (difficulty[b] || 0) / total : 0]))
}

const MAX_EMPTY_STEPS = 3
const MAX_ERRORS = 2

/**
 * Fill a topic toward its target, one server step at a time, until it is
 * full ('done'), the person stops it ('stopped'), three steps in a row add
 * nothing ('stalled'), or two requests in a row fail ('error').
 * @param {string} topicId
 * @param {{ post: (path: string, body: object) => Promise<{inserted: number, deficit: number}>, onStep?: (step: object, total: number) => void, shouldStop?: () => boolean }} io
 */
export async function runFill(topicId, { post, onStep, shouldStop }) {
  let inserted = 0, empty = 0, errors = 0
  for (;;) {
    if (shouldStop?.()) return { reason: 'stopped', inserted }
    let step
    try {
      step = await post('/api/admin/gamsat/fill', { topicId })
      errors = 0
    } catch (e) {
      if (++errors >= MAX_ERRORS) return { reason: 'error', inserted, error: e?.message || 'Fill failed' }
      continue
    }
    inserted += step.inserted || 0
    onStep?.(step, inserted)
    if (!(step.deficit > 0)) return { reason: 'done', inserted }
    empty = step.inserted > 0 ? 0 : empty + 1
    if (empty >= MAX_EMPTY_STEPS) return { reason: 'stalled', inserted }
  }
}
