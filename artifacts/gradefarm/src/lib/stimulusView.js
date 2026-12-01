// Display rules for a unit's stimulus (a `passages` row: a reading passage,
// poem, several texts, image, diagram or science stimulus; migration
// 20261201000001_gamsat_stimuli). Drawn by components/PassageView.jsx.

const HEADINGS = {
  prose: ['Read the passage', 'Read the passages'],
  poem: ['Read the poem', 'Read the poems'],
  drama: ['Read the extract', 'Read the extracts'],
  lyrics: ['Read the lyrics', 'Read the lyrics'],
  quote: ['Consider the following', 'Consider the following'],
  debate: ['Read the comments', 'Read the comments'],
  image: ['Look at the image', 'Look at the images'],
  diagram: ['Look at the diagram', 'Look at the diagrams'],
  science: ['Use the following information', 'Use the following information'],
}

/** The line above a stimulus, by its kind and how many texts (parts) it has. */
export function stimulusHeading(kind, partCount = 0) {
  const [one, many] = HEADINGS[kind] || HEADINGS.prose
  return partCount >= 2 ? many : one
}

/**
 * The parts a student sees at question `position` of the unit (its
 * set_position): every part without a from_position, and follow-on parts from
 * their question onwards. Without a known position, no follow-on parts.
 */
export function visibleParts(passage, position) {
  const parts = Array.isArray(passage?.parts) ? passage.parts : []
  return parts.filter(p => p && (!p.from_position || (Number.isInteger(position) && position >= p.from_position)))
}

/** The stimulus has a table, graph or diagram to draw. */
export function hasFigure(passage) {
  return !!(passage && (passage.table_data || passage.graph || passage.diagram))
}
