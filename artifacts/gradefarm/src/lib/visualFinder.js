// The GAMSAT visual finder screen's rules (components/AdminVisualFinder.jsx;
// server: api-server/src/routes/visual-stimuli.ts).

const LICENCES = { public_domain: 'Public domain', cc0: 'CC0', no_known_restrictions: 'No known restrictions' }

/** A licence's plain label, or '' for one the finder doesn't use. */
export function licenceLabel(licence) {
  return LICENCES[licence] || ''
}

const VISUAL = /visual|cartoon|poster|image|art|illustrat|graphic|photo/i

/** Subtopics a unit can be added to, as { id, label }, visual-sounding topics first. */
export function subtopicChoices(topics) {
  const list = (Array.isArray(topics) ? topics : []).flatMap(t =>
    (t.subtopics || []).map(s => ({ id: s.id, label: `${t.name} › ${s.name}`, visual: VISUAL.test(t.name) || VISUAL.test(s.name) })))
  return [...list.filter(x => x.visual), ...list.filter(x => !x.visual)].map(({ id, label }) => ({ id, label }))
}

export const FIND_TEN = 10

/**
 * Find 10: one search (the server screens every candidate), then one Use per
 * passing image, in order, until ten units are added or the images run out.
 * A Use that fails or throws is listed as skipped and the next image is tried.
 */
export async function runFindTen({ search, use, onProgress = () => {} }) {
  const { candidates = [], skipped: searchSkipped = [] } = await search()
  const skipped = [...searchSkipped]
  let added = 0, questions = 0, tried = 0
  for (const c of candidates) {
    if (added >= FIND_TEN) break
    tried++
    try {
      const r = await use(c)
      if (r?.ok) { added++; questions += r.questions || 0 }
      else skipped.push({ sourceUrl: c.sourceUrl, title: c.title, reason: r?.reason || 'not added' })
    } catch (err) {
      skipped.push({ sourceUrl: c.sourceUrl, title: c.title, reason: err?.message || 'request failed' })
    }
    onProgress({ tried, added })
  }
  return { added, questions, skipped }
}
