import { useCallback, useEffect, useState } from 'react'
import { adminApiGet, adminApiPatch, adminApiPost } from '../lib/adminApi'
import { themeReady, themeCounts, THEMES_PER_TASK } from '../lib/writingThemes'
import { themeSlots } from '../lib/mockAdmin'
import { ui, chip, btn, note, FONT_B } from '../lib/adminUi'

// Section 2 theme bank: generate Task A / Task B themes (each quotation looked
// up on Wikiquote), fix any quote that couldn't be verified by replacing it or
// pasting a source you checked, then approve. Essay Marker uses approved themes.

function ThemeCard({ theme, onChanged, mocks = [] }) {
  const [quotes, setQuotes] = useState(theme.quotes || [])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const dirty = JSON.stringify(quotes) !== JSON.stringify(theme.quotes || [])
  const setQ = (i, k, v) => setQuotes(qs => qs.map((q, j) => (j === i ? { ...q, [k]: v, ...(k !== 'source_url' ? { verified: false } : {}) } : q)))
  const save = async (status, mockPaperId) => {
    setBusy(true); setErr('')
    try {
      await adminApiPatch(`/api/admin/writing-themes/${theme.id}`, { ...(dirty ? { quotes } : {}), ...(status ? { status } : {}), ...(mockPaperId ? { mock: { paperId: mockPaperId, task: theme.task } } : {}) })
      onChanged()
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  return (
    <div style={{ ...ui.card, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
        <span style={ui.heading}>{theme.theme}</span>
        <span style={ui.hint}>Task {theme.task} · {theme.status}</span>
      </div>
      {quotes.map((q, i) => (
        <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 4, borderTop: '1px solid var(--t-border)', paddingTop: 8 }}>
          <textarea aria-label={`Quotation ${i + 1}`} rows={2} style={{ ...ui.input, width: '100%' }} value={q.text} onChange={e => setQ(i, 'text', e.target.value)} />
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <input aria-label={`Who said quotation ${i + 1}`} style={{ ...ui.input, width: 220 }} value={q.attribution} onChange={e => setQ(i, 'attribution', e.target.value)} />
            {q.verified
              ? <a href={q.source_url} target="_blank" rel="noreferrer" style={{ fontSize: 12.5, color: 'var(--t-success)', fontWeight: 700 }}>Found on Wikiquote</a>
              : (
                <>
                  <span style={{ fontSize: 12.5, color: 'var(--t-danger)', fontWeight: 700 }}>Not verified</span>
                  <input aria-label={`Source for quotation ${i + 1}`} placeholder="Paste a source you checked (https://…)" style={{ ...ui.input, flex: 1, minWidth: 220 }} value={q.source_url || ''} onChange={e => setQ(i, 'source_url', e.target.value)} />
                </>
              )}
          </div>
        </div>
      ))}
      {err && <div role="alert" style={note('danger')}>{err}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {theme.status !== 'approved' && <button type="button" style={btn('primary', busy || !themeReady(quotes))} disabled={busy || !themeReady(quotes)} onClick={() => save('approved')}>Approve</button>}
        {theme.status === 'draft' && themeSlots(mocks, theme.task).map(s => (
          <button key={s.paperId} type="button" title="Hold this theme back for the mock: it never appears in Essay Marker" style={btn('secondary', busy || !themeReady(quotes))} disabled={busy || !themeReady(quotes)} onClick={() => save('approved', s.paperId)}>{s.label}</button>
        ))}
        {dirty && <button type="button" style={btn('secondary', busy)} disabled={busy} onClick={() => save(null)}>Save changes</button>}
        {theme.status !== 'rejected' && <button type="button" style={{ ...btn('danger', busy), marginLeft: 'auto' }} disabled={busy} onClick={() => save('rejected')}>Reject</button>}
      </div>
      {!themeReady(quotes) && theme.status !== 'approved' && <div style={ui.hint}>Approve once every quotation is found on Wikiquote or has a source you checked.</div>}
    </div>
  )
}

export default function ThemeReview() {
  const [themes, setThemes] = useState(null)
  const [show, setShow] = useState('draft')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')

  const [mocks, setMocks] = useState([])
  const load = useCallback(async () => {
    try { setThemes((await adminApiGet('/api/admin/writing-themes')).themes || []) } catch (e) { setErr(e.message) }
    // Mock papers needing a theme (empty before mocks exist).
    adminApiGet('/api/admin/mocks').then(r => setMocks(r.mocks || [])).catch(() => setMocks([]))
  }, [])
  useEffect(() => { load() }, [load])

  const generate = async (task) => {
    setBusy(task); setErr('')
    try { await adminApiPost('/api/admin/writing-themes/generate', { task }); await load(); setShow('draft') } catch (e) { setErr(e.message) }
    setBusy('')
  }

  if (!themes) return err ? <div role="alert" style={note('danger')}>{err}</div> : <div style={ui.hint}>Loading…</div>
  const counts = themeCounts(themes)
  const shown = themes.filter(t => t.status === show)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontFamily: FONT_B }}>
      <div style={{ ...ui.card, padding: 14, display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={ui.heading}>Section 2 themes</span>
        <span style={{ fontSize: 13 }}>Task A: <strong>{counts.A}</strong> / {THEMES_PER_TASK} approved</span>
        <span style={{ fontSize: 13 }}>Task B: <strong>{counts.B}</strong> / {THEMES_PER_TASK} approved</span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <button type="button" style={btn('secondary', !!busy)} disabled={!!busy} onClick={() => generate('A')}>{busy === 'A' ? 'Generating…' : 'Generate Task A theme'}</button>
          <button type="button" style={btn('secondary', !!busy)} disabled={!!busy} onClick={() => generate('B')}>{busy === 'B' ? 'Generating…' : 'Generate Task B theme'}</button>
        </span>
      </div>
      {err && <div role="alert" style={note('danger')}>{err}</div>}
      <div style={{ display: 'flex', gap: 6 }}>
        {['draft', 'approved', 'rejected'].map(s => <button key={s} type="button" style={chip(show === s)} onClick={() => setShow(s)}>{s === 'draft' ? 'Waiting' : s === 'approved' ? 'Approved' : 'Rejected'} ({themes.filter(t => t.status === s).length})</button>)}
      </div>
      {!shown.length && <div style={ui.empty}>No themes here.</div>}
      {shown.map(t => <ThemeCard key={`${t.id}-${t.status}`} theme={t} onChanged={load} mocks={mocks} />)}
    </div>
  )
}
