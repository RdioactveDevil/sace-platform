// Axis maths for the data plot (ChemFigure.jsx XYPlot) and other science
// figures: linear or log mapping to screen positions, log ticks, stacked areas.

/** Map a data value to a screen position along [p0, p1]. Linear matches the plot's original formula. */
export function makeScale(range, scale, [p0, p1]) {
  const [a, b] = range
  if (scale === 'log') {
    const la = Math.log10(a), lb = Math.log10(b)
    return (v) => p0 + ((Math.log10(v) - la) / (lb - la)) * (p1 - p0)
  }
  return (v) => p0 + ((v - a) / (b - a)) * (p1 - p0)
}

/**
 * Ticks for a log axis: every decade inside the range, and 2–9 times each
 * decade as minors. A range with fewer than two decades in it labels 1, 2 and
 * 5 times each decade instead, or every whole multiple if that's still too few,
 * so the axis can always be read.
 */
export function logTicks([a, b]) {
  const inside = (v) => v >= a * (1 - 1e-9) && v <= b * (1 + 1e-9)
  const multiples = (ms) => {
    const out = []
    for (let e = Math.floor(Math.log10(a)); e <= Math.ceil(Math.log10(b)); e++) {
      for (const m of ms) { const v = +(m * 10 ** e).toPrecision(12); if (inside(v)) out.push(v) }
    }
    return out
  }
  let major = multiples([1])
  if (major.length < 2) major = multiples([1, 2, 5])
  if (major.length < 2) major = multiples([1, 2, 3, 4, 5, 6, 7, 8, 9])
  const minor = multiples([2, 3, 4, 5, 6, 7, 8, 9]).filter(v => v > a && v < b && !major.includes(v))
  return { major, minor }
}

/**
 * Stacked areas: each area in a stack group sits on the ones before it, by
 * point index. A stacked series gets cumulative `points` and the `base` it
 * is filled down to; other series are unchanged.
 */
export function stackSeries(series) {
  const tops = {}
  return series.map(s => {
    if (s?.kind !== 'area' || !s.stack || !Array.isArray(s.points)) return s
    const prev = tops[s.stack]
    const points = s.points.map(([x, y], i) => [x, y + (prev?.[i]?.[1] ?? 0)])
    const base = prev ? prev.slice(0, points.length) : null
    tops[s.stack] = points
    return base ? { ...s, points, base } : { ...s, points }
  })
}

/** Stroke dash pattern for a series' dash style. */
export function dashArray(dash) {
  return dash === 'dashed' ? '6 4' : dash === 'dotted' ? '2 3' : undefined
}
