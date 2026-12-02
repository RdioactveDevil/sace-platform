import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { adminApiGet, adminApiPatch, adminApiPost } from '../lib/adminApi'
import { progressLabel, bandShares, runFill, DIFFICULTY_TARGET, BANDS, BAND_LABEL } from '../lib/gamsatBank'
import { ui, chip, btn, note, FONT_B } from '../lib/adminUi'
import AdminVisualFinder from './AdminVisualFinder'

// The GAMSAT bank board: each section's topics against their targets (live +
// waiting in review), the difficulty spread against 25/45/30, Fill to target,
// and the way into unit review. Admins also edit targets. Used under Admin and
// on /review for GAMSAT reviewers. `extraTabs` adds tabs after the sections
// (the Section 2 theme bank).

const pct = (x) => `${Math.round(x * 100)}%`

function Bar({ t }) {
  const max = Math.max(t.target || 0, t.live + t.waiting, 1)
  return (
    <div aria-hidden="true" style={{ display: 'flex', height: 8, borderRadius: 4, background: 'var(--t-bgSubtle)', overflow: 'hidden', minWidth: 120 }}>
      <div style={{ width: `${(100 * t.live) / max}%`, background: 'var(--t-success)' }} />
      <div style={{ width: `${(100 * t.waiting) / max}%`, background: 'var(--t-goldText)', opacity: 0.6 }} />
    </div>
  )
}

function TargetEditor({ topic, onSaved }) {
  const [value, setValue] = useState(topic.target ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async () => {
    setBusy(true); setErr('')
    try {
      await adminApiPatch(`/api/admin/gamsat/topics/${topic.id}/target`, { target: value === '' ? null : Number(value) })
      onSaved()
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      <input aria-label={`Target for ${topic.name}`} type="number" min={0} max={2000} value={value} onChange={e => setValue(e.target.value)} style={{ ...ui.input, width: 74, padding: '5px 8px' }} />
      <button type="button" style={btn('secondary', busy)} disabled={busy} onClick={save}>Save</button>
      {err && <span style={{ color: 'var(--t-danger)', fontSize: 12 }}>{err}</span>}
    </span>
  )
}

export default function GamsatBankBoard({ profile, theme, onReviewUnits, extraTabs = [] }) {
  const [subjects, setSubjects] = useState(null)
  const [tab, setTab] = useState(null)
  const [status, setStatus] = useState(null)
  const [error, setError] = useState('')
  const [fills, setFills] = useState({})       // topicId → { running, inserted, last, result }
  const [visualsFor, setVisualsFor] = useState(false)
  const stops = useRef({})

  useEffect(() => {
    supabase.from('curricula').select('id, name, level_label').eq('level_label', 'GAMSAT').order('name')
      .then(({ data, error: e }) => {
        if (e) { setError(e.message); return }
        const list = data || []
        setSubjects(list)
        setTab(t => t || list[0]?.id || extraTabs[0]?.id || null)
      })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const isSubject = subjects?.some(s => s.id === tab)
  const load = useCallback(async () => {
    if (!isSubject) { setStatus(null); return }
    setError('')
    try { setStatus(await adminApiGet(`/api/admin/gamsat/bank/${tab}`)) } catch (e) { setError(e.message) }
  }, [tab, isSubject])
  useEffect(() => { setStatus(null); setVisualsFor(false); load() }, [load])

  const fill = async (topic) => {
    stops.current[topic.id] = false
    setFills(f => ({ ...f, [topic.id]: { running: true, inserted: 0 } }))
    const r = await runFill(topic.id, {
      post: adminApiPost,
      shouldStop: () => stops.current[topic.id],
      onStep: (step, inserted) => setFills(f => ({ ...f, [topic.id]: { running: true, inserted, last: step.subtopic ? `${step.subtopic}, ${step.band}` : '' } })),
    })
    const msg = r.reason === 'done' ? `Done: ${r.inserted} added for review.`
      : r.reason === 'stopped' ? `Stopped: ${r.inserted} added for review.`
      : r.reason === 'stalled' ? `Stopped: the last three tries added nothing (${r.inserted} added). Try again later.`
      : `Stopped by an error: ${r.error} (${r.inserted} added).`
    setFills(f => ({ ...f, [topic.id]: { running: false, inserted: r.inserted, result: msg, bad: r.reason === 'stalled' || r.reason === 'error' } }))
    load()
  }

  if (error && !subjects) return <div role="alert" style={note('danger')}>{error}</div>
  if (!subjects) return <div style={ui.hint}>Loading…</div>
  const extra = extraTabs.find(x => x.id === tab)
  const shares = status ? bandShares(status.difficulty) : null
  const waitingTotal = status ? status.topics.reduce((n, t) => n + t.waiting, 0) : 0

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontFamily: FONT_B }}>
      <div role="tablist" aria-label="GAMSAT sections" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {subjects.map(s => <button key={s.id} type="button" role="tab" aria-selected={tab === s.id} style={chip(tab === s.id)} onClick={() => setTab(s.id)}>{s.name}</button>)}
        {extraTabs.map(x => <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} style={chip(tab === x.id)} onClick={() => setTab(x.id)}>{x.label}</button>)}
      </div>
      {!subjects.length && !extraTabs.length && <div style={ui.empty}>No GAMSAT subjects yet.</div>}
      {extra && extra.render()}
      {isSubject && error && <div role="alert" style={note('danger')}>{error}</div>}
      {isSubject && !status && !error && <div style={ui.hint}>Loading…</div>}
      {status && (
        <>
          <div style={{ ...ui.card, padding: 14, display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={ui.heading}>Difficulty spread</span>
            {BANDS.map(b => (
              <span key={b} style={{ fontSize: 13, color: 'var(--t-textSub)' }}>
                {BAND_LABEL[b]}: <strong>{pct(shares[b])}</strong> <span style={{ color: 'var(--t-textMuted)' }}>(target {pct(DIFFICULTY_TARGET[b])})</span>
              </span>
            ))}
            <span style={{ marginLeft: 'auto' }}>
              <button type="button" style={btn('primary', !waitingTotal)} disabled={!waitingTotal} onClick={() => onReviewUnits?.(status.name)}>Review {waitingTotal} waiting</button>
            </span>
          </div>
          <div style={{ ...ui.card, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={ui.th}>Topic</th><th style={ui.th}>Progress</th><th style={ui.th}>Short by</th><th style={ui.th}></th>{profile?.is_admin && <th style={ui.th}>Target</th>}</tr></thead>
              <tbody>
                {status.topics.map(t => {
                  const f = fills[t.id]
                  const visual = !t.style.startsWith('gamsat_')
                  return (
                    <tr key={t.id}>
                      <td style={{ ...ui.td, fontWeight: 700, color: 'var(--t-text)' }}>{t.name}</td>
                      <td style={ui.td}><Bar t={t} /><div style={{ ...ui.hint, marginTop: 4 }}>{progressLabel(t)}</div></td>
                      <td style={ui.td}>{t.target == null ? '–' : t.deficit}</td>
                      <td style={ui.td}>
                        {visual ? (
                          <button type="button" style={btn('secondary')} onClick={() => setVisualsFor(v => !v)}>{visualsFor ? 'Hide visual finder' : 'Find visuals'}</button>
                        ) : f?.running ? (
                          <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                            <span style={ui.hint}>Filling… {f.inserted} added{f.last ? ` (last: ${f.last})` : ''}</span>
                            <button type="button" style={btn('secondary')} onClick={() => { stops.current[t.id] = true }}>Stop</button>
                          </span>
                        ) : (
                          <button type="button" style={btn('secondary', !t.deficit)} disabled={!t.deficit} onClick={() => fill(t)}>Fill to target</button>
                        )}
                        {f?.result && <div style={{ ...ui.hint, marginTop: 4, color: f.bad ? 'var(--t-danger)' : undefined }}>{f.result}</div>}
                      </td>
                      {profile?.is_admin && <td style={ui.td}><TargetEditor key={`${t.id}-${t.target}`} topic={t} onSaved={load} /></td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {visualsFor && <AdminVisualFinder curriculumId={status.curriculumId} topics={status.topics} />}
        </>
      )}
    </div>
  )
}
