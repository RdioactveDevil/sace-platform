// Geometry for the science figures (components/ScienceFigures.jsx).
import { makeScale } from './plotScale.js'

/** Screen position in an equilateral triangle of side `size`: a at the top, b bottom-left, c bottom-right (percentages). */
export function ternaryXY({ a, b, c }, size) {
  const h = size * Math.sqrt(3) / 2
  const s = a + b + c || 1
  return { x: (a * size / 2 + b * 0 + c * size) / s, y: (a * 0 + b * h + c * h) / s }
}

/** Point on radar spoke i of n for `value` in `range`; spoke 0 points straight up, clockwise. */
export function radarXY(value, i, n, [min, max], r, cx, cy) {
  const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n
  const rv = ((value - min) / (max - min)) * r
  return { x: cx + rv * Math.cos(angle), y: cy + rv * Math.sin(angle) }
}

/** Grey for a heatmap cell: 245 (lightest) at min to 45 (darkest) at max. */
export function heatShade(v, min, max) {
  const t = Math.min(1, Math.max(0, (v - min) / ((max - min) || 1)))
  const g = Math.round(245 - 200 * t)
  return `rgb(${g},${g},${g})`
}

/** Position of value v along a nomogram scale drawn from p0 to p1. */
export function nomogramPos(v, scale, [p0, p1]) {
  return makeScale([scale.min, scale.max], scale.scale === 'log' ? 'log' : 'linear', [p0, p1])(v)
}
