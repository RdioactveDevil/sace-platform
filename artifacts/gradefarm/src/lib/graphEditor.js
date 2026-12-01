// Helpers for the review queue's graph editor (components/GraphEditor.jsx).

/** "x, y" (or "x y") per line → [[x, y], …]; lines that aren't two numbers are skipped. */
export function parsePointsTable(text) {
  return String(text || '').split('\n').map(l => l.trim().split(/[\s,;]+/).filter(Boolean))
    .filter(p => p.length === 2 && p.every(v => v !== '' && Number.isFinite(Number(v))))
    .map(([x, y]) => [Number(x), Number(y)])
}

/** [[x, y], …] → "x, y" per line. */
export function formatPointsTable(points) {
  return (Array.isArray(points) ? points : []).map(p => `${p[0]}, ${p[1]}`).join('\n')
}

/** A copy of `obj` with the value at `path` replaced; missing containers are created. */
export function setAt(obj, path, value) {
  if (!path.length) return value
  const [k, ...rest] = path
  const base = Array.isArray(obj) ? [...obj] : { ...(obj && typeof obj === 'object' ? obj : {}) }
  base[k] = setAt(base[k], rest, value)
  return base
}

/** Warning before saving a stimulus graph that live questions already use. */
export function liveWarning(count) {
  if (!count) return ''
  return `${count} live question${count === 1 ? ' uses' : 's use'} this stimulus — students will see the change.`
}

/** Read the Advanced tab's text: { figure } when it is a JSON object, otherwise { error }. */
export function parseFigureJson(text) {
  let v
  try { v = JSON.parse(text) } catch (e) { return { error: `Not valid JSON: ${e.message}` } }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { error: 'This must be a figure: { "type": ..., ... }' }
  return { figure: v }
}

/** Numbers each preview request so a slow, older response can't replace a newer one. */
export function latestOnly() {
  let n = 0
  return {
    next: () => ++n,
    isLatest: (id) => id === n,
    cancel: () => { n++ },
  }
}

// Which graphs changed since their answers were last re-checked: 'd:<draft id>'
// for a question's own graph, 'p:<passage id>' for a unit's stimulus graph.

/** True when this draft's graph, or its unit's stimulus graph, changed and hasn't been re-checked. */
export function needsRecheck(changed, draft) {
  return changed.has(`d:${draft.id}`) || (!!draft.passage_id && changed.has(`p:${draft.passage_id}`))
}

/** The changed set after a re-check of a unit (passageId) and/or the listed draft ids. */
export function afterRecheck(changed, { passageId, ids = [] }) {
  const next = new Set(changed)
  if (passageId) next.delete(`p:${passageId}`)
  ids.forEach(id => next.delete(`d:${id}`))
  return next
}

/** Drafts with a unit's new stimulus diagram, so every question in the unit shows the saved graph. */
export function withStimulusDiagram(drafts, passageId, diagram) {
  return drafts.map(d => (d.passage_id === passageId && d.passage ? { ...d, passage: { ...d.passage, diagram } } : d))
}
