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

/** Ticks for a log axis: every decade inside the range, and 2–9 times each decade as minors. */
export function logTicks([a, b]) {
  const major = [], minor = []
  for (let e = Math.floor(Math.log10(a)); e <= Math.ceil(Math.log10(b)); e++) {
    const d = 10 ** e
    if (d >= a * (1 - 1e-9) && d <= b * (1 + 1e-9)) major.push(+d.toPrecision(12))
    for (let m = 2; m <= 9; m++) { const v = m * d; if (v > a && v < b) minor.push(+v.toPrecision(12)) }
  }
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
    if (s?.kind !== 'area' || !s.stack) return s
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
