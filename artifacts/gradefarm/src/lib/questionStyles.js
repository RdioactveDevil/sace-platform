// How a curriculum topic's questions are generated (curriculum_topics.
// question_style; the server's generators are in api-server/src/lib/passages.ts
// and gamsat-units.ts). GAMSAT unit formats are offered on GAMSAT subjects.

const SCHOOL = [
  { value: 'standard', label: 'Standard questions' },
  { value: 'passage', label: 'Reading passages' },
]

const GAMSAT = [
  { value: 'gamsat_text', label: 'GAMSAT: one text' },
  { value: 'gamsat_compare', label: 'GAMSAT: comparing texts' },
  { value: 'gamsat_short', label: 'GAMSAT: short stimulus' },
  { value: 'gamsat_debate', label: 'GAMSAT: sorting arguments' },
  { value: 'gamsat_diagram', label: 'GAMSAT: diagram' },
  { value: 'gamsat_data', label: 'GAMSAT: text and data' },
  { value: 'gamsat_science', label: 'GAMSAT: science unit' },
]

/** Options for a topic's question-style menu, for a subject at `levelLabel`; keeps `current` listed. */
export function questionStyleOptions(levelLabel, current) {
  if (String(levelLabel || '').trim() === 'GAMSAT') return [...SCHOOL, ...GAMSAT]
  const extra = GAMSAT.filter(o => o.value === current)
  return [...SCHOOL, ...extra]
}

/** True for the GAMSAT unit formats. */
export function isGamsatStyle(style) {
  return GAMSAT.some(o => o.value === style)
}
