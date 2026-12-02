// Section 2 theme bank (app side): which themes can be approved, and how many
// approved themes each task has against its target.

export const THEMES_PER_TASK = 20

/** Every quotation verified on Wikiquote or given a source the reviewer checked. */
export const themeReady = (quotes) => Array.isArray(quotes) && quotes.length === 4 && quotes.every(q => q.verified || q.source_url)

/** Approved themes per task. */
export function themeCounts(themes) {
  const out = { A: 0, B: 0 }
  for (const t of themes || []) if (t.status === 'approved' && out[t.task] != null) out[t.task]++
  return out
}
