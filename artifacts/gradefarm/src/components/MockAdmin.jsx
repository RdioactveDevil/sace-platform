import { useCallback, useEffect, useState } from 'react'
import { adminApiGet, adminApiPost, adminApiDelete } from '../lib/adminApi'
import { confirmDialog } from '../lib/dialog'
import { fillRows } from '../lib/mockAdmin'
import { BANDS, BAND_LABEL, bandShares, DIFFICULTY_TARGET } from '../lib/gamsatBank'
import { ui, btn, note, FONT_B } from '../lib/adminUi'

// The bank board's Mocks tab: each mock paper's fill against its blueprint,
// its difficulty spread and themes, publishing it (admins), and for live
// papers each question's share correct, with very easy items flagged and a
// void action (admins).

const pct = (x) => `${Math.round(x * 100)}%`
const STATE_COLOR = { short: 'var(--t-danger)', ok: 'var(--t-success)', over: 'var(--t-goldText)' }

// A draft paper's units, each removable by an admin (the unit is deleted, not returned to the bank).
function DraftUnits({ paper, isAdmin, onChanged }) {
  const [units, setUnits] = useState(null)
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState('')
  const load = useCallback(() => adminApiGet(`/api/admin/mocks/${paper.id}/units`).then(r => setUnits(r.units || [])).catch(e => setMsg(e.message)), [paper.id])
  useEffect(() => { if (open) load() }, [open, load])
  const remove = async (u) => {
    if (!(await confirmDialog(`Take "${u.title}" (${u.count} question${u.count === 1 ? '' : 's'}) out of ${paper.name}? It is deleted: it doesn't go back to the bank.`, { title: 'Remove unit?', confirm: 'Remove', danger: true }))) return
    try { await adminApiDelete(`/api/admin/mocks/${paper.id}/units/${encodeURIComponent(u.key)}`); setMsg(''); load(); onChanged() } catch (e) { setMsg(e.message) }
  }
  return (
    <div style={{ marginTop: 10 }}>
      <button type="button" style={btn('secondary')} aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Hide units' : 'Show units'}</button>
      {msg && <div role="alert" style={{ ...note('danger'), marginTop: 8 }}>{msg}</div>}
      {open && units && (units.length ? (
        <div style={{ marginTop: 8 }}>
          {units.map(u => (
            <div key={u.key} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, padding: '4px 0', borderBottom: '1px solid var(--t-border)' }}>
              <span style={{ flex: 1, color: 'var(--t-text)' }}>{u.section === 's1' ? 'Section 1' : 'Section 3'} · {u.topic} · {u.title} · {u.count} question{u.count === 1 ? '' : 's'}</span>
              {isAdmin && <button type="button" style={btn('secondary')} onClick={() => remove(u)}>Remove</button>}
            </div>
          ))}
        </div>
      ) : <div style={{ ...ui.hint, marginTop: 8 }}>No units yet.</div>)}
    </div>
  )
}

function PaperCard({ paper, isAdmin, onChanged }) {
  const [reasons, setReasons] = useState(null)
  const [stats, setStats] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    if (paper.status !== 'live') return
    adminApiGet(`/api/admin/mocks/${paper.id}/stats`).then(r => setStats(r.items || {})).catch(() => setStats({}))
  }, [paper.id, paper.status])

  const publish = async () => {
    if (!(await confirmDialog(`Publish ${paper.name}? Its questions and order are then fixed for everyone.`, { title: 'Publish mock?', confirm: 'Publish' }))) return
    setBusy(true); setMsg(''); setReasons(null)
    try {
      const res = await fetch(`/api/admin/mocks/${paper.id}/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const body = await res.json().catch(() => ({}))
      if (res.ok) { setMsg('Published.'); onChanged() } else { setMsg(body.error || 'Could not publish'); setReasons(body.reasons || null) }
    } catch (e) { setMsg(e.message) }
    setBusy(false)
  }
  const voidQuestion = async (id) => {
    if (!(await confirmDialog('Void this question? It will count for nobody, and every attempt is re-scored.', { title: 'Void question?', confirm: 'Void', danger: true }))) return
    try { await adminApiPost(`/api/admin/mocks/questions/${id}/void`, {}); setMsg('Voided and re-scored.') } catch (e) { setMsg(e.message) }
  }

  const rows = fillRows(paper.fill, paper.blueprint)
  const shares = bandShares(paper.fill.bands)
  const total = (s) => Object.values(paper.fill[s] || {}).reduce((a, b) => a + b, 0)
  const flagged = Object.entries(stats || {}).filter(([, s]) => s.tooEasy)
  return (
    <section style={{ ...ui.card, padding: 16, marginBottom: 14 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <span style={ui.heading}>{paper.name}</span>
        <span style={ui.hint}>{paper.status === 'live' ? 'Live' : 'Draft'} · Section 1 {total('s1')}/62 · Section 3 {total('s3')}/75 · Task A theme {paper.fill.themes.A ? '✓' : '—'} · Task B theme {paper.fill.themes.B ? '✓' : '—'}</span>
        {isAdmin && paper.status === 'draft' && <button type="button" style={{ ...btn('primary', busy), marginLeft: 'auto' }} disabled={busy} onClick={publish}>Publish mock</button>}
      </div>
      <div style={{ ...ui.hint, margin: '6px 0' }}>Difficulty: {BANDS.map(b => `${BAND_LABEL[b]} ${pct(shares[b])} (target ${pct(DIFFICULTY_TARGET[b])})`).join(' · ')}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 6, marginTop: 8 }}>
        {rows.map(r => (
          <div key={`${r.section}-${r.topic}`} style={{ fontSize: 13, padding: '6px 8px', border: '1px solid var(--t-border)', borderRadius: 6 }}>
            <span style={{ color: 'var(--t-text)' }}>{r.topic}</span> <strong style={{ color: STATE_COLOR[r.state] }}>{r.has}/{r.needs}</strong>
          </div>
        ))}
      </div>
      {paper.status === 'draft' && <DraftUnits paper={paper} isAdmin={isAdmin} onChanged={onChanged} />}
      {msg && <div role="status" style={{ ...note(reasons ? 'danger' : 'info'), marginTop: 10 }}>{msg}{reasons && <ul style={{ margin: '6px 0 0 18px' }}>{reasons.map(x => <li key={x}>{x}</li>)}</ul>}</div>}
      {paper.status === 'live' && stats && (
        <div style={{ marginTop: 10 }}>
          <div style={ui.hint}>{flagged.length ? `${flagged.length} question(s) more than 90% of candidates get right: replace them in the next mock.` : 'No questions flagged as too easy yet (needs 10 candidates).'}</div>
          {flagged.map(([id, s]) => (
            <div key={id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginTop: 4 }}>
              <span>Question {id.slice(0, 8)} · {Math.round(s.p * 100)}% correct of {s.attempts}</span>
              {isAdmin && <button type="button" style={btn('secondary')} onClick={() => voidQuestion(id)}>Void</button>}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

export default function MockAdmin({ profile }) {
  const [mocks, setMocks] = useState(null)
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const load = useCallback(async () => {
    try { setMocks((await adminApiGet('/api/admin/mocks')).mocks || []) } catch (e) { setError(e.message) }
  }, [])
  useEffect(() => { load() }, [load])
  const create = async () => {
    try { await adminApiPost('/api/admin/mocks', { name }); setName(''); load() } catch (e) { setError(e.message) }
  }
  if (!mocks) return error ? <div role="alert" style={note('danger')}>{error}</div> : <div style={ui.hint}>Loading…</div>
  return (
    <div style={{ fontFamily: FONT_B }}>
      <p style={ui.hint}>Units go into a mock from unit review (choose the mock when publishing). Themes go in from the Section 2 tab (Approve for Mock A/B).</p>
      {error && <div role="alert" style={note('danger')}>{error}</div>}
      {!mocks.length && <div style={ui.empty}>No mock papers yet.</div>}
      {mocks.map(p => <PaperCard key={p.id} paper={p} isAdmin={!!profile?.is_admin} onChanged={load} />)}
      {profile?.is_admin && (
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <input aria-label="New mock name" placeholder="Mock A" value={name} onChange={e => setName(e.target.value)} style={{ ...ui.input, width: 200 }} />
          <button type="button" style={btn('secondary', !name.trim())} disabled={!name.trim()} onClick={create}>New mock paper</button>
        </div>
      )}
    </div>
  )
}
