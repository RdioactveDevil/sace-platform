import { useEffect, useRef, useState } from 'react'
import FigureView from './FigureView'
import { adminApiPost } from '../lib/adminApi'
import { ui, chip, btn, note, FONT_B } from '../lib/adminUi'
import { parsePointsTable, formatPointsTable, setAt, parseFigureJson, latestOnly } from '../lib/graphEditor'

// The review queue's graph editor: a form for each figure type, an Advanced
// tab with the raw figure, and a live preview drawn exactly as students see
// it. The preview goes through the server (/api/admin/figures/preview), which
// checks the figure and computes model curves; onChange receives that checked
// figure, or null while an edit is still being checked or the graph can't be
// drawn, so whoever saves it never saves a figure from before the last edit.

const MODELS = {
  hill: ['bottom', 'top', 'ec50', 'n'],
  michaelis_menten: ['vmax', 'km'],
  lineweaver_burk: ['vmax', 'km'],
  exponential: ['a', 'k'],
  logistic: ['cap', 'r', 'x0'],
  linear: ['m', 'c'],
  gaussian_peaks: ['baseline'],
  titration: ['ca', 'va', 'cb', 'pka'],
}
const KINDS = ['points', 'line', 'curve', 'step', 'area', 'bar']
const DASHES = ['solid', 'dashed', 'dotted']
const MARKERS = ['none', 'circle', 'square', 'triangle', 'diamond']

const numOr = (v, d) => (v === '' || v == null || !Number.isFinite(Number(v)) ? d : Number(v))
const lines = (t) => String(t || '').split('\n').map(l => l.split(',').map(s => s.trim())).filter(r => r.some(Boolean))

function Field({ label, value, onChange, width = 120, type = 'text' }) {
  return (
    <label style={{ display: 'inline-flex', flexDirection: 'column', gap: 3, marginRight: 8, marginBottom: 6 }}>
      <span style={{ ...ui.label, marginBottom: 0, fontSize: 11 }}>{label}</span>
      <input type={type} style={{ ...ui.input, width, padding: '5px 8px' }} value={value ?? ''} onChange={e => onChange(type === 'number' ? numOr(e.target.value, '') : e.target.value)} />
    </label>
  )
}

function Select({ label, value, options, onChange }) {
  return (
    <label style={{ display: 'inline-flex', flexDirection: 'column', gap: 3, marginRight: 8, marginBottom: 6 }}>
      <span style={{ ...ui.label, marginBottom: 0, fontSize: 11 }}>{label}</span>
      <select style={{ ...ui.input, padding: '5px 8px' }} value={value ?? ''} onChange={e => onChange(e.target.value)}>
        {options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  )
}

function Lines({ label, hint, value, onChange, rows = 4 }) {
  return (
    <label style={{ display: 'block', marginBottom: 8 }}>
      <span style={{ ...ui.label, fontSize: 11 }}>{label} <span style={{ fontWeight: 500, color: 'var(--t-textMuted)' }}>{hint}</span></span>
      <textarea rows={rows} style={{ ...ui.input, width: '100%', fontFamily: 'ui-monospace, monospace', fontSize: 12 }} defaultValue={value} onBlur={e => onChange(e.target.value)} />
    </label>
  )
}

function RangeFields({ label, value, onChange }) {
  const r = Array.isArray(value) ? value : ['', '']
  return (
    <>
      <Field label={`${label} from`} type="number" width={80} value={r[0]} onChange={v => onChange([v, r[1]])} />
      <Field label="to" type="number" width={80} value={r[1]} onChange={v => onChange([r[0], v])} />
    </>
  )
}

function SeriesForm({ s, i, set, hasY2 }) {
  const usesModel = !!s.model
  return (
    <div style={{ ...ui.card, padding: 10, marginBottom: 8 }}>
      <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 6, color: 'var(--t-text)' }}>Series {i + 1}</div>
      <Field label="Label" value={s.label} onChange={v => set(['label'], v)} />
      <Select label="Kind" value={s.kind || 'points'} options={KINDS} onChange={v => set(['kind'], v)} />
      {hasY2 && <Select label="Axis" value={s.axis || 'left'} options={['left', 'right']} onChange={v => set(['axis'], v)} />}
      <Select label="Line" value={s.dash || 'solid'} options={DASHES} onChange={v => set(['dash'], v)} />
      <Select label="Marker" value={s.marker || 'none'} options={MARKERS} onChange={v => set(['marker'], v)} />
      <Field label="Stack group" value={s.stack} width={80} onChange={v => set(['stack'], v)} />
      <div style={{ margin: '4px 0 6px' }}>
        <button type="button" style={chip(!usesModel)} onClick={() => set([], { ...s, model: undefined, points: s.points || [] })}>Data points</button>{' '}
        <button type="button" style={chip(usesModel)} onClick={() => set([], { ...s, model: s.model || { name: 'hill', params: {} } })}>Model curve</button>
      </div>
      {usesModel ? (
        <div>
          <Select label="Model" value={s.model.name} options={Object.keys(MODELS)} onChange={v => set(['model'], { name: v, params: {} })} />
          {s.model.name === 'titration' && <Select label="Type" value={s.model.params?.type || 'weak_acid_strong_base'} options={['weak_acid_strong_base', 'strong_acid_strong_base']} onChange={v => set(['model', 'params', 'type'], v)} />}
          {MODELS[s.model.name].map(p => <Field key={p} label={p} type="number" width={80} value={s.model.params?.[p]} onChange={v => set(['model', 'params', p], v)} />)}
          <Field label="from x" type="number" width={80} value={s.model.from} onChange={v => set(['model', 'from'], v === '' ? undefined : v)} />
          <Field label="to x" type="number" width={80} value={s.model.to} onChange={v => set(['model', 'to'], v === '' ? undefined : v)} />
          {s.model.name === 'gaussian_peaks' && (
            <Lines label="Peaks" hint="one per line: centre, height, width" value={(s.model.params?.peaks || []).map(p => `${p.center}, ${p.height}, ${p.width}`).join('\n')}
              onChange={t => set(['model', 'params', 'peaks'], lines(t).map(([center, height, width]) => ({ center: numOr(center, 0), height: numOr(height, 0), width: numOr(width, 0) })))} />
          )}
        </div>
      ) : (
        <Lines label="Points" hint="one per line: x, y" value={formatPointsTable(s.points)} onChange={t => set(['points'], parsePointsTable(t))} />
      )}
    </div>
  )
}

function PlotForm({ fig, set }) {
  const series = Array.isArray(fig.series) ? fig.series : []
  return (
    <div>
      <Field label="x label" value={fig.xLabel} width={180} onChange={v => set(['xLabel'], v)} />
      <Field label="y label" value={fig.yLabel} width={180} onChange={v => set(['yLabel'], v)} />
      <div>
        <RangeFields label="x" value={fig.xRange} onChange={v => set(['xRange'], v)} />
        <Select label="x scale" value={fig.xScale || 'linear'} options={['linear', 'log']} onChange={v => set(['xScale'], v)} />
      </div>
      <div>
        <RangeFields label="y" value={fig.yRange} onChange={v => set(['yRange'], v)} />
        <Select label="y scale" value={fig.yScale || 'linear'} options={['linear', 'log']} onChange={v => set(['yScale'], v)} />
      </div>
      <div style={{ marginBottom: 6 }}>
        <button type="button" style={chip(!!fig.y2)} onClick={() => set(['y2'], fig.y2 ? undefined : { range: [0, 10], label: '', scale: 'linear' })}>Right-hand y axis</button>
      </div>
      {fig.y2 && (
        <div>
          <Field label="Right label" value={fig.y2.label} width={180} onChange={v => set(['y2', 'label'], v)} />
          <RangeFields label="right" value={fig.y2.range} onChange={v => set(['y2', 'range'], v)} />
          <Select label="right scale" value={fig.y2.scale || 'linear'} options={['linear', 'log']} onChange={v => set(['y2', 'scale'], v)} />
        </div>
      )}
      {series.map((s, i) => <SeriesForm key={i} s={s} i={i} hasY2={!!fig.y2} set={(path, v) => set(['series', i, ...path], v)} />)}
      <button type="button" style={btn('secondary', series.length >= 6)} disabled={series.length >= 6} onClick={() => set(['series'], [...series, { kind: 'line', points: [] }])}>Add series</button>
    </div>
  )
}

function OtherForm({ fig, set, theme, onPanel }) {
  if (fig.type === 'radar') return (
    <div>
      <Lines label="Spokes" hint="one per line" value={(fig.axes || []).join('\n')} onChange={t => set(['axes'], lines(t).map(r => r[0]))} />
      <RangeFields label="Range" value={fig.range} onChange={v => set(['range'], v)} />
      <Lines label="Series" hint="one per line: label, value for each spoke" value={(fig.series || []).map(s => [s.label, ...s.values].join(', ')).join('\n')}
        onChange={t => set(['series'], lines(t).map(([label, ...vals]) => ({ label, values: vals.map(v => numOr(v, 0)) })))} />
    </div>
  )
  if (fig.type === 'box_plot') return (
    <div>
      <Field label="y label" value={fig.yLabel} width={180} onChange={v => set(['yLabel'], v)} />
      <RangeFields label="y" value={fig.yRange} onChange={v => set(['yRange'], v)} />
      <Lines label="Groups" hint="one per line: label, min, q1, median, q3, max" value={(fig.groups || []).map(g => [g.label, g.min, g.q1, g.median, g.q3, g.max].join(', ')).join('\n')}
        onChange={t => set(['groups'], lines(t).map(([label, min, q1, median, q3, max]) => ({ label, min: numOr(min, 0), q1: numOr(q1, 0), median: numOr(median, 0), q3: numOr(q3, 0), max: numOr(max, 0) })))} />
    </div>
  )
  if (fig.type === 'ternary') return (
    <div>
      <Lines label="Corners" hint="top, bottom-left, bottom-right — one per line" rows={3} value={(fig.corners || []).join('\n')} onChange={t => set(['corners'], lines(t).map(r => r[0]))} />
      <Lines label="Points" hint="one per line: label, a, b, c (percentages)" value={(fig.points || []).map(p => [p.label || '', p.a, p.b, p.c].join(', ')).join('\n')}
        onChange={t => set(['points'], lines(t).map(([label, a, b, c]) => ({ ...(label ? { label } : {}), a: numOr(a, 0), b: numOr(b, 0), c: numOr(c, 0) })))} />
    </div>
  )
  if (fig.type === 'heatmap') return (
    <div>
      <Field label="Column title" value={fig.xTitle} onChange={v => set(['xTitle'], v)} />
      <Field label="Row title" value={fig.yTitle} onChange={v => set(['yTitle'], v)} />
      <Field label="Legend" value={fig.legendLabel} onChange={v => set(['legendLabel'], v)} />
      <Lines label="Column labels" hint="comma-separated" rows={1} value={(fig.xLabels || []).join(', ')} onChange={t => set(['xLabels'], (lines(t)[0] || []))} />
      <Lines label="Rows" hint="one per line: row label, then a value per column" value={(fig.yLabels || []).map((y, i) => [y, ...((fig.values || [])[i] || [])].join(', ')).join('\n')}
        onChange={t => { const r = lines(t); set([], { ...fig, yLabels: r.map(x => x[0]), values: r.map(([, ...v]) => v.map(x => numOr(x, 0))) }) }} />
    </div>
  )
  if (fig.type === 'nomogram') return (
    <div>
      <Lines label="Scales" hint="one per line: label, min, max, linear or log" value={(fig.scales || []).map(s => [s.label, s.min, s.max, s.scale].join(', ')).join('\n')}
        onChange={t => set(['scales'], lines(t).map(([label, min, max, scale]) => ({ label, min: numOr(min, 0), max: numOr(max, 1), scale: scale === 'log' ? 'log' : 'linear' })))} />
      <Lines label="Reading line" hint="comma-separated, one value per scale (leave empty for none)" rows={1} value={(fig.reading || []).join(', ')}
        onChange={t => set(['reading'], (lines(t)[0] || []).length ? lines(t)[0].map(v => numOr(v, 0)) : undefined)} />
    </div>
  )
  if (fig.type === 'multi_panel') return (
    <div>
      {(fig.panels || []).map((p, i) => (
        <div key={i} style={{ marginBottom: 6 }}>
          <button type="button" style={btn('secondary')} onClick={() => onPanel(i)}>Edit panel {p.letter || String.fromCharCode(65 + i)}</button>
        </div>
      ))}
    </div>
  )
  return <div style={ui.hint}>Use the Advanced tab for this graph.</div>
}

export default function GraphEditor({ figure, onChange, theme = 'dark' }) {
  const [draft, setDraft] = useState(figure || {})
  const [tab, setTab] = useState('form')
  const [json, setJson] = useState(() => JSON.stringify(figure || {}, null, 2))
  const [jsonError, setJsonError] = useState('')
  const [preview, setPreview] = useState({ figure: null, error: '' })
  const [jsonDirty, setJsonDirty] = useState(false)
  const [panel, setPanel] = useState(null)
  const timer = useRef(null)
  const seq = useRef(latestOnly())
  const emit = useRef(onChange)
  emit.current = onChange

  useEffect(() => () => seq.current.cancel(), [])

  useEffect(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(async () => {
      const id = seq.current.next()
      try {
        const r = await adminApiPost('/api/admin/figures/preview', { figure: draft })
        if (!seq.current.isLatest(id)) return
        setPreview({ figure: r.figure, error: '' })
        emit.current?.(r.figure)
      } catch (e) {
        if (!seq.current.isLatest(id)) return
        setPreview({ figure: null, error: e.message || "This graph can't be drawn" })
        emit.current?.(null)
      }
    }, 400)
    return () => clearTimeout(timer.current)
  }, [draft])

  // Every edit makes the graph "being checked" at once, so Apply can't use the figure from before it.
  const update = (next) => {
    seq.current.cancel()
    setDraft(next)
    setJson(JSON.stringify(next, null, 2))
    setJsonDirty(false)
    emit.current?.(null)
  }
  const set = (path, value) => update(setAt(draft, path, value))

  if (panel != null) {
    const p = draft.panels?.[panel]
    return (
      <div>
        <button type="button" style={btn('secondary')} onClick={() => setPanel(null)}>← Back to the whole figure</button>
        <div style={{ marginTop: 8 }}>
          <GraphEditor figure={p?.figure} theme={theme} onChange={(f) => { if (f) set(['panels', panel, 'figure'], f); else emit.current?.(null) }} />
        </div>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontFamily: FONT_B }}>
      <div style={{ flex: '1 1 320px', minWidth: 0 }}>
        <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
          <button type="button" style={chip(tab === 'form')} onClick={() => {
            // Leaving Advanced drops JSON that was never applied.
            if (jsonDirty) { setJson(JSON.stringify(draft, null, 2)); setJsonDirty(false); setJsonError(''); emit.current?.(preview.figure) }
            setTab('form')
          }}>Form</button>
          <button type="button" style={chip(tab === 'advanced')} onClick={() => { setJson(JSON.stringify(draft, null, 2)); setTab('advanced') }}>Advanced</button>
        </div>
        {tab === 'form' ? (
          <div>
            <Field label="Caption" value={draft.caption} width={260} onChange={v => set(['caption'], v)} />
            {draft.type === 'xy_plot' ? <PlotForm fig={draft} set={set} /> : <OtherForm fig={draft} set={set} theme={theme} onPanel={setPanel} />}
          </div>
        ) : (
          <div>
            <textarea rows={16} style={{ ...ui.input, width: '100%', fontFamily: 'ui-monospace, monospace', fontSize: 12 }} value={json}
              onChange={e => { setJson(e.target.value); setJsonDirty(true); emit.current?.(null) }} />
            {jsonError && <div style={note('danger')}>{jsonError}</div>}
            {jsonDirty && !jsonError && <div style={note('info')}>Press Apply to use this JSON.</div>}
            <button type="button" style={btn('secondary')} onClick={() => {
              const r = parseFigureJson(json)
              if (r.error) { setJsonError(r.error); return }
              setJsonError('')
              update(r.figure)
            }}>Apply</button>
          </div>
        )}
      </div>
      <div style={{ flex: '1 1 320px', minWidth: 0 }}>
        <div style={{ ...ui.label, fontSize: 11 }}>Preview, as students see it</div>
        {preview.figure ? <FigureView figure={preview.figure} theme={theme} /> : <div style={note(preview.error ? 'danger' : 'info')}>{preview.error || 'Drawing…'}</div>}
      </div>
    </div>
  )
}
