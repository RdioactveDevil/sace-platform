// The kinds of thinking a GAMSAT question tests, one list per section
// (owner-approved names; design: docs/superpowers/specs/2026-12-01-skill-
// tags-design.md). Questions store the ids (questions.skills). The API keeps
// a copy in api-server/src/lib/gamsat-skills.ts; a test there fails if the two
// differ.

export const GAMSAT_SKILLS = {
  s1: [
    { id: 'main_idea', name: 'Main idea' },
    { id: 'tone_attitude', name: 'Tone and attitude' },
    { id: 'inference', name: 'Inference and implication' },
    { id: 'writers_purpose', name: "Writer's purpose" },
    { id: 'figurative_language', name: 'Figurative language and imagery' },
    { id: 'meaning_in_context', name: 'Meaning in context' },
    { id: 'comparing_texts', name: 'Comparing texts' },
    { id: 'evaluating_arguments', name: 'Evaluating arguments' },
    { id: 'interpreting_images', name: 'Interpreting images' },
    { id: 'social_science_data', name: 'Reading social-science data' },
  ],
  s3: [
    { id: 'reading_tables', name: 'Reading tables' },
    { id: 'reading_graphs', name: 'Reading graphs' },
    { id: 'applying_equation', name: 'Applying a given equation or model' },
    { id: 'calculation', name: 'Calculation' },
    { id: 'estimation', name: 'Estimation and orders of magnitude' },
    { id: 'experimental_design', name: 'Experimental design and controls' },
    { id: 'drawing_conclusions', name: 'Drawing and testing conclusions' },
    { id: 'unfamiliar_notation', name: 'Working with unfamiliar notation' },
    { id: 'core_knowledge', name: 'Core science knowledge' },
  ],
}

/** The skill list for a subject (GAMSAT Section 1 or 3), or null when it has none. */
export function skillListForSubject(subjectName) {
  const name = String(subjectName || '')
  if (/GAMSAT Section 1/i.test(name)) return GAMSAT_SKILLS.s1
  if (/GAMSAT Section 3/i.test(name)) return GAMSAT_SKILLS.s3
  return null
}

const NAMES = Object.fromEntries([...GAMSAT_SKILLS.s1, ...GAMSAT_SKILLS.s3].map(s => [s.id, s.name]))

/** A skill id's display name, or '' when unknown. */
export function skillName(id) {
  return NAMES[id] || ''
}
