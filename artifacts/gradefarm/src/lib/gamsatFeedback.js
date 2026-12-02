// Labels for the GAMSAT feedback page (components/GamsatFeedback.jsx): each
// estimate with what it rests on, the gap to the student's target, and the
// trend arrow. Every number is an estimate, shown with "~".

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

function basisLabel(e) {
  switch (e.basis) {
    case 'mock+practice': return `mock + ${plural(e.answered || 0, 'practice answer', 'practice answers')}`
    case 'mock': return 'from your mock'
    case 'retake': return 'from a retake'
    case 'practice': return plural(e.answered || 0, 'practice answer', 'practice answers')
    case 'essays': return plural(e.essays || 0, 'essay', 'essays')
    default: return ''
  }
}

/** A score tile: "~58" with its basis, or "Not enough yet" with how much more is needed. */
export function estimateTile(e, title) {
  if (!e || typeof e.score !== 'number') {
    const needed = e?.needed || 0
    const isEssays = e && 'essays' in e
    return { title, value: 'Not enough yet', sub: needed ? `${plural(needed, isEssays ? 'more essay' : 'more answer', isEssays ? 'more essays' : 'more answers')} needed` : '' }
  }
  return { title, value: `~${Math.round(e.score)}`, sub: basisLabel(e) }
}

/** How far the overall estimate is from the target (rounded to whole marks). */
export function gapLabel(overall, target) {
  if (!overall || typeof overall.score !== 'number' || typeof target !== 'number') return ''
  const gap = Math.round(target - overall.score)
  if (gap > 0) return `${gap} to target`
  if (gap < 0) return `${-gap} above target`
  return 'On target'
}

export function trendGlyph(t) {
  return t === 'up' ? '↑' : t === 'down' ? '↓' : ''
}
