// The mock results screen's logic: score labels (always estimates, never
// "official"), per-skill rows (weakest first) and time used.

/** "~64 (estimated)", "64 (scaled against 73 candidates)" or "~61 (AI-marked estimate)". */
export function scoreLabel(s) {
  const n = Math.round(s?.score ?? 0)
  if (s?.method === 'scaled') return `${n} (scaled against ${s.cohort} candidates)`
  if (s?.method === 'ai_marked') return `~${n} (AI-marked estimate)`
  return `~${n} (estimated)`
}

/** Skills with their share correct, weakest first (names from `nameOf`). */
export function skillRows(skills = {}, nameOf = (id) => id) {
  return Object.entries(skills)
    .map(([id, t]) => ({ id, name: nameOf(id), correct: t.correct, total: t.total, pct: t.total ? Math.round((100 * t.correct) / t.total) : 0 }))
    .sort((a, b) => a.pct - b.pct || a.name.localeCompare(b.name))
}

/** Seconds → "1 h 39 min" / "10 min". */
export function formatDuration(seconds) {
  const m = Math.round(seconds / 60), h = Math.floor(m / 60)
  return h ? `${h} h ${m % 60} min` : `${m} min`
}

/** 1 → "1st", 22 → "22nd", 13 → "13th". */
export function ordinal(n) {
  const v = Math.round(n), t = v % 100
  const s = t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[v % 10] || 'th'
  return `${v}${s}`
}
