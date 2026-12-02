// Building mock papers from the review queue: each topic's fill against the
// mock blueprint, where a reviewed unit can be published (the live bank, or a
// draft mock with room, the one furthest below blueprint suggested first),
// and which mocks still need a Section 2 theme.

const SLACK = 2

export function sectionOf(subjectName) {
  if (/GAMSAT Section 1\b/i.test(subjectName || '')) return 's1'
  if (/GAMSAT Section 3\b/i.test(subjectName || '')) return 's3'
  return null
}

/** One row per blueprint topic: how many it has, needs, and whether it is short, ok (within ±2) or over. */
export function fillRows(fill, blueprint) {
  const rows = []
  for (const section of ['s1', 's3']) {
    for (const [topic, needs] of Object.entries(blueprint?.[section] || {})) {
      const has = fill?.[section]?.[topic] || 0
      rows.push({ section, topic, has, needs, state: has < needs - SLACK ? 'short' : has > needs + SLACK ? 'over' : 'ok' })
    }
  }
  return rows
}

const total = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0)

/**
 * Where a unit of `size` questions in this topic can be published. Mocks are
 * offered only while the topic stays within blueprint + 2 and the section
 * within its exact total. A mock still below blueprint for the topic comes
 * first (the one furthest below is suggested and is the default); otherwise
 * the bank is the default and mocks with room follow it.
 */
export function destinationOptions(papers, section, topic, size) {
  const bank = { value: 'bank', label: 'Live bank' }
  if (!section) return [bank]
  const room = (papers || [])
    .filter(p => p.status === 'draft' && p.blueprint?.[section]?.[topic] != null)
    .map(p => ({ p, has: p.fill?.[section]?.[topic] || 0, needs: p.blueprint[section][topic] }))
    .filter(x => x.has + size <= x.needs + SLACK && total(x.p.fill?.[section]) + size <= total(x.p.blueprint[section]))
    .sort((a, b) => (b.needs - b.has) - (a.needs - a.has))
  const below = room.filter(x => x.has < x.needs)
  const rest = room.filter(x => x.has >= x.needs)
  const option = (x, suggested) => ({ value: x.p.id, label: `${x.p.name} (${suggested ? 'suggested · ' : ''}${topic} ${x.has}/${x.needs})` })
  return [...below.map((x, i) => option(x, i === 0)), bank, ...rest.map(x => option(x, false))]
}

/** Draft mocks still missing a theme for this task. */
export function themeSlots(papers, task) {
  return (papers || []).filter(p => p.status === 'draft' && !p.fill?.themes?.[task]).map(p => ({ paperId: p.id, label: `Approve for ${p.name}` }))
}
