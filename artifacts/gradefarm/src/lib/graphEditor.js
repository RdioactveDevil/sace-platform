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
