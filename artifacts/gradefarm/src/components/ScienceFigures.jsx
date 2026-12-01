// Science figures beyond the data plot: ternary diagrams, nomograms, multi-
// panel figures, box plots, heatmaps and radar charts. Drawn to scale in
// monochrome exam style (series differ by dash and marker, never colour
// alone). Shapes are checked on the server (api-server/src/lib/
// science-figures.ts); FigureView dispatches here.

import { ternaryXY, radarXY, heatShade, nomogramPos } from '../lib/scienceGeometry'
import { makeScale, logTicks } from '../lib/plotScale'

const FONT = "'Plus Jakarta Sans', sans-serif"
const DASHES = [undefined, '6 4', '2 3', '9 3 2 3']
const list = (v) => (Array.isArray(v) ? v : [])
const fmt = (n) => String(+Number(n).toPrecision(4))

function T({ x, y, children, c, size = 11, anchor = 'middle', weight = 400, fill, rotate }) {
  return (
    <text x={x} y={y} textAnchor={anchor} dominantBaseline="central" fontFamily={FONT} fontSize={size} fontWeight={weight} fill={fill || c.text}
      transform={rotate ? `rotate(${rotate} ${x} ${y})` : undefined}>{children}</text>
  )
}

function Svg({ w, h, label, children }) {
  return <svg viewBox={`0 0 ${w} ${h}`} width="100%" style={{ display: 'block', maxHeight: 380 }} role="img" aria-label={label}>{children}</svg>
}

export function Ternary({ fig, c }) {
  const size = 300, ox = 60, oy = 30, h = size * Math.sqrt(3) / 2
  const at = (p) => { const q = ternaryXY(p, size); return [ox + q.x, oy + q.y] }
  const [A, B, C] = list(fig.corners)
  const step = fig.grid === 20 ? 20 : 10
  const grid = []
  for (let v = step; v < 100; v += step) {
    grid.push([at({ a: v, b: 100 - v, c: 0 }), at({ a: v, b: 0, c: 100 - v })])
    grid.push([at({ b: v, a: 100 - v, c: 0 }), at({ b: v, a: 0, c: 100 - v })])
    grid.push([at({ c: v, a: 100 - v, b: 0 }), at({ c: v, a: 0, b: 100 - v })])
  }
  const corner = (p) => at(p)
  return (
    <Svg w={420} h={h + 80} label={fig.caption || `Ternary diagram of ${A}, ${B} and ${C}`}>
      {grid.map(([p, q], i) => <line key={i} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke={c.grid} strokeWidth={0.7} />)}
      {list(fig.regions).map((r, i) => {
        const pts = list(r.vertices).map(at)
        const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cy = pts.reduce((s, p) => s + p[1], 0) / pts.length
        return <g key={`r${i}`}><polygon points={pts.map(p => p.join(',')).join(' ')} fill={c.text} fillOpacity={0.08} stroke={c.stroke} strokeWidth={0.9} />{r.label && <T c={c} x={cx} y={cy} weight={600}>{r.label}</T>}</g>
      })}
      <polygon points={[corner({ a: 100, b: 0, c: 0 }), corner({ a: 0, b: 100, c: 0 }), corner({ a: 0, b: 0, c: 100 })].map(p => p.join(',')).join(' ')} fill="none" stroke={c.stroke} strokeWidth={1.5} />
      {[step * 2, 50, 100 - step * 2].map(v => (
        <g key={`t${v}`}>
          <T c={c} x={at({ a: v, b: 100 - v, c: 0 })[0] - 10} y={at({ a: v, b: 100 - v, c: 0 })[1]} anchor="end" size={9} fill={c.muted}>{fmt(v)}</T>
          <T c={c} x={at({ b: v, a: 0, c: 100 - v })[0]} y={at({ b: v, a: 0, c: 100 - v })[1] + 12} size={9} fill={c.muted}>{fmt(v)}</T>
          <T c={c} x={at({ c: v, a: 100 - v, b: 0 })[0] + 10} y={at({ c: v, a: 100 - v, b: 0 })[1]} anchor="start" size={9} fill={c.muted}>{fmt(v)}</T>
        </g>
      ))}
      <T c={c} x={corner({ a: 100, b: 0, c: 0 })[0]} y={oy - 14} weight={700}>{A} (100%)</T>
      <T c={c} x={corner({ a: 0, b: 100, c: 0 })[0]} y={oy + h + 30} weight={700}>{B} (100%)</T>
      <T c={c} x={corner({ a: 0, b: 0, c: 100 })[0]} y={oy + h + 30} weight={700}>{C} (100%)</T>
      {list(fig.points).map((p, i) => { const [x, y] = at(p); return <g key={`p${i}`}><circle cx={x} cy={y} r={4} fill={c.text} />{p.label && <T c={c} x={x + 8} y={y - 8} anchor="start" weight={700}>{p.label}</T>}</g> })}
    </Svg>
  )
}

export function Nomogram({ fig, c }) {
  const scales = list(fig.scales)
  const W = 460, H = 320, T0 = 40, B0 = H - 30
  const xs = scales.map((_, i) => 60 + (i * (W - 120)) / Math.max(1, scales.length - 1))
  const pos = (v, s) => nomogramPos(v, s, [B0, T0])
  const reading = Array.isArray(fig.reading) ? fig.reading.map((v, i) => [xs[i], pos(v, scales[i])]) : null
  return (
    <Svg w={W} h={H} label={fig.caption || `Nomogram of ${scales.map(s => s.label).join(', ')}`}>
      {scales.map((s, i) => {
        const tks = s.scale === 'log' ? logTicks([s.min, s.max]) : null
        const step = (s.max - s.min) / 10
        const major = tks ? tks.major : Array.from({ length: 11 }, (_, k) => s.min + k * step)
        const minor = tks ? tks.minor : Array.from({ length: 51 }, (_, k) => s.min + (k * step) / 5)
        const left = i === scales.length - 1
        return (
          <g key={i}>
            <line x1={xs[i]} y1={T0} x2={xs[i]} y2={B0} stroke={c.stroke} strokeWidth={1.5} />
            {minor.map((v, k) => <line key={`m${k}`} x1={xs[i] - 3} y1={pos(v, s)} x2={xs[i] + 3} y2={pos(v, s)} stroke={c.stroke} strokeWidth={0.6} />)}
            {major.map((v, k) => <g key={`M${k}`}><line x1={xs[i] - 7} y1={pos(v, s)} x2={xs[i] + 7} y2={pos(v, s)} stroke={c.stroke} strokeWidth={1.2} /><T c={c} x={left ? xs[i] - 11 : xs[i] + 11} y={pos(v, s)} anchor={left ? 'end' : 'start'} size={9} fill={c.muted}>{fmt(v)}</T></g>)}
            <T c={c} x={xs[i]} y={T0 - 20} weight={700} size={11}>{s.label}</T>
          </g>
        )
      })}
      {reading && <polyline points={reading.map(p => p.join(',')).join(' ')} fill="none" stroke={c.text} strokeWidth={1.4} strokeDasharray="6 4" />}
    </Svg>
  )
}

export function MultiPanel({ fig, c, render }) {
  const row = fig.layout !== 'column'
  return (
    <div style={{ display: 'flex', flexDirection: row ? 'row' : 'column', flexWrap: 'wrap', gap: 10 }}>
      {list(fig.panels).map((p, i) => (
        <div key={i} style={{ flex: row ? '1 1 220px' : '1 1 auto', minWidth: 0 }}>
          <div style={{ fontFamily: FONT, fontWeight: 800, fontSize: 13, color: c.text, marginBottom: 4 }}>{p.letter}</div>
          {render(p.figure)}
        </div>
      ))}
    </div>
  )
}

export function BoxPlot({ fig, c }) {
  if (!Array.isArray(fig.yRange) || !(fig.yRange[1] > fig.yRange[0])) return null
  const groups = list(fig.groups).filter(g => g && [g.min, g.q1, g.median, g.q3, g.max].every(Number.isFinite))
  const W = 460, H = 310, L = 60, R = W - 20, T0 = 18, B0 = H - 48
  const Y = makeScale(fig.yRange, 'linear', [B0, T0])
  const step = (fig.yRange[1] - fig.yRange[0]) / 5
  const band = (R - L) / Math.max(1, groups.length)
  return (
    <Svg w={W} h={H} label={fig.caption || `Box plot of ${fig.yLabel || 'values'}`}>
      {Array.from({ length: 6 }, (_, k) => fig.yRange[0] + k * step).map((v, k) => <g key={k}><line x1={L} y1={Y(v)} x2={R} y2={Y(v)} stroke={c.grid} /><T c={c} x={L - 8} y={Y(v)} anchor="end" size={10} fill={c.muted}>{fmt(v)}</T></g>)}
      <line x1={L} y1={B0} x2={R} y2={B0} stroke={c.stroke} strokeWidth={1.5} />
      <line x1={L} y1={B0} x2={L} y2={T0} stroke={c.stroke} strokeWidth={1.5} />
      {fig.yLabel && <T c={c} x={16} y={(T0 + B0) / 2} weight={600} rotate={-90}>{fig.yLabel}</T>}
      {groups.map((g, i) => {
        const cx = L + band * (i + 0.5), w = Math.min(46, band * 0.5)
        return (
          <g key={i}>
            <line x1={cx} y1={Y(g.min)} x2={cx} y2={Y(g.q1)} stroke={c.text} />
            <line x1={cx} y1={Y(g.q3)} x2={cx} y2={Y(g.max)} stroke={c.text} />
            <line x1={cx - w / 3} y1={Y(g.min)} x2={cx + w / 3} y2={Y(g.min)} stroke={c.text} />
            <line x1={cx - w / 3} y1={Y(g.max)} x2={cx + w / 3} y2={Y(g.max)} stroke={c.text} />
            <rect x={cx - w / 2} y={Y(g.q3)} width={w} height={Y(g.q1) - Y(g.q3)} fill={c.text} fillOpacity={0.08} stroke={c.text} />
            <line x1={cx - w / 2} y1={Y(g.median)} x2={cx + w / 2} y2={Y(g.median)} stroke={c.text} strokeWidth={2.2} />
            {list(g.outliers).map((o, k) => <circle key={k} cx={cx} cy={Y(o)} r={3} fill="none" stroke={c.text} />)}
            <T c={c} x={cx} y={B0 + 16} size={11}>{g.label}</T>
          </g>
        )
      })}
    </Svg>
  )
}

export function Heatmap({ fig, c }) {
  const xs = list(fig.xLabels), ys = list(fig.yLabels), vals = list(fig.values)
  const L = 70, T0 = 16, cw = Math.min(48, 320 / Math.max(1, xs.length)), ch = Math.min(30, 220 / Math.max(1, ys.length))
  const W = L + cw * xs.length + 90, H = T0 + ch * ys.length + 56
  const legendX = L + cw * xs.length + 24
  return (
    <Svg w={W} h={H} label={fig.caption || `Heatmap${fig.legendLabel ? ` of ${fig.legendLabel}` : ''}`}>
      {ys.map((y, r) => xs.map((x, k) => (
        <rect key={`${r}-${k}`} x={L + k * cw} y={T0 + r * ch} width={cw} height={ch} fill={heatShade(vals[r]?.[k], fig.min, fig.max)} stroke="#fff" strokeWidth={0.8} />
      )))}
      {ys.map((y, r) => <T key={`y${r}`} c={c} x={L - 6} y={T0 + r * ch + ch / 2} anchor="end" size={10}>{y}</T>)}
      {xs.map((x, k) => <T key={`x${k}`} c={c} x={L + k * cw + cw / 2} y={T0 + ys.length * ch + 12} size={10}>{x}</T>)}
      {fig.xTitle && <T c={c} x={L + (cw * xs.length) / 2} y={T0 + ys.length * ch + 32} weight={600}>{fig.xTitle}</T>}
      {fig.yTitle && <T c={c} x={14} y={T0 + (ys.length * ch) / 2} weight={600} rotate={-90}>{fig.yTitle}</T>}
      {[0, 0.25, 0.5, 0.75, 1].map((t, k) => {
        const v = fig.max - t * (fig.max - fig.min)
        return <g key={`l${k}`}><rect x={legendX} y={T0 + k * 18} width={14} height={18} fill={heatShade(v, fig.min, fig.max)} stroke={c.grid} /><T c={c} x={legendX + 20} y={T0 + k * 18 + 9} anchor="start" size={9} fill={c.muted}>{fmt(v)}</T></g>
      })}
      {fig.legendLabel && <T c={c} x={legendX} y={T0 + 5 * 18 + 12} anchor="start" size={9} fill={c.muted}>{fig.legendLabel}</T>}
    </Svg>
  )
}

export function Radar({ fig, c }) {
  const axes = list(fig.axes), n = axes.length, range = fig.range
  if (n < 3 || !Array.isArray(range) || !(range[1] > range[0])) return null
  const W = 460, H = 380, cx = W / 2, cy = 180, r = 130
  const rings = [0.2, 0.4, 0.6, 0.8, 1].map(t => range[0] + t * (range[1] - range[0]))
  return (
    <Svg w={W} h={H} label={fig.caption || `Radar chart of ${axes.join(', ')}`}>
      {rings.map((v, k) => <polygon key={k} points={axes.map((_, i) => { const p = radarXY(v, i, n, range, r, cx, cy); return `${p.x},${p.y}` }).join(' ')} fill="none" stroke={c.grid} strokeWidth={0.9} />)}
      {rings.map((v, k) => { const p = radarXY(v, 0, n, range, r, cx, cy); return <T key={`rl${k}`} c={c} x={p.x + 6} y={p.y} anchor="start" size={9} fill={c.muted}>{fmt(v)}</T> })}
      {axes.map((a, i) => {
        const e = radarXY(range[1], i, n, range, r, cx, cy), l = radarXY(range[1], i, n, range, r + 18, cx, cy)
        return <g key={`a${i}`}><line x1={cx} y1={cy} x2={e.x} y2={e.y} stroke={c.stroke} strokeWidth={0.9} /><T c={c} x={l.x} y={l.y} anchor={Math.abs(l.x - cx) < 4 ? 'middle' : l.x > cx ? 'start' : 'end'} size={11} weight={600}>{a}</T></g>
      })}
      {list(fig.series).filter(s => Array.isArray(s?.values)).map((s, k) => {
        const pts = s.values.map((v, i) => radarXY(v, i, n, range, r, cx, cy))
        return <g key={`s${k}`}><polygon points={pts.map(p => `${p.x},${p.y}`).join(' ')} fill={c.text} fillOpacity={k === 0 ? 0.06 : 0} stroke={c.text} strokeWidth={1.8} strokeDasharray={DASHES[k % DASHES.length]} />{pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={2.8} fill={c.text} />)}</g>
      })}
      {list(fig.series).map((s, k) => (
        <g key={`k${k}`}><line x1={40 + k * 110} y1={H - 18} x2={70 + k * 110} y2={H - 18} stroke={c.text} strokeWidth={1.8} strokeDasharray={DASHES[k % DASHES.length]} /><T c={c} x={76 + k * 110} y={H - 18} anchor="start" size={11}>{s.label}</T></g>
      ))}
    </Svg>
  )
}
