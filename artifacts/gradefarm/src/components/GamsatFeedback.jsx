import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { adminApiGet, adminApiPut } from '../lib/adminApi'
import { estimateTile, gapLabel, trendGlyph, hasGamsatData, practiceSession } from '../lib/gamsatFeedback'
import { ordinal } from '../lib/mockResults'
import { ui, btn, note, FONT_B } from '../lib/adminUi'

// The GAMSAT feedback page: estimated section and overall scores against the
// student's target, their weakest skills (each with "Practise this skill"),
// their mocks and their essays. mode="student" is the student's own page;
// mode="viewer" is a tutor's or admin's read-only view of studentId.

const fmt = (x) => (typeof x === 'number' ? `~${Math.round(x)}` : '—')

function Tile({ tile, trend }) {
  return (
    <div style={{ ...ui.card, padding: 14, flex: '1 1 150px', minWidth: 0 }}>
      <div style={ui.hint}>{tile.title}</div>
      <div style={{ fontSize: tile.value.startsWith('~') ? 24 : 16, fontWeight: 800, color: 'var(--t-text)', margin: '4px 0' }}>
        {tile.value}{trend ? <span aria-label={trend === '↑' ? 'up from 30 days ago' : 'down from 30 days ago'} style={{ fontSize: 15, marginLeft: 6 }}>{trend}</span> : null}
      </div>
      {tile.sub && <div style={ui.hint}>{tile.sub}</div>}
    </div>
  )
}

function SkillBar({ s, onPractise, busy }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', margin: '8px 0' }}>
      <span style={{ flex: '1 1 180px', fontSize: 13.5, color: 'var(--t-text)' }}>{s.name}</span>
      <div aria-hidden="true" style={{ flex: '2 1 120px', height: 8, background: 'var(--t-bgSubtle)', borderRadius: 4 }}>
        <div style={{ width: `${s.pct}%`, height: 8, borderRadius: 4, background: 'var(--t-text)' }} />
      </div>
      <span style={{ width: 120, textAlign: 'right', fontSize: 13 }}>{s.pct}% · {s.total} answered</span>
      {onPractise && <button type="button" style={btn('secondary', busy)} disabled={busy} onClick={() => onPractise(s)}>Practise this skill</button>}
    </div>
  )
}

export default function GamsatFeedback({ mode = 'student', studentId = null, studentName = '', onStartSession, hideWhenEmpty = false, frame = null, children }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [targetDraft, setTargetDraft] = useState('')
  const load = useCallback(async () => {
    try {
      const r = await adminApiGet(`/api/gamsat/feedback${studentId ? `?student=${encodeURIComponent(studentId)}` : ''}`)
      setData(r); setTargetDraft(r.target != null ? String(r.target) : ''); setError('')
    } catch (e) { setError(e.message) }
  }, [studentId])
  useEffect(() => { load() }, [load])

  if (hideWhenEmpty && (!data || !hasGamsatData(data))) return null
  if (error) return <div role="alert" style={note('danger')}>{error}</div>
  if (!data) return <div style={ui.hint}>Loading…</div>
  const own = mode === 'student' && data.viewer?.canEdit
  const est = data.estimates || {}
  const weakest = (data.skills || []).slice(0, 5)
  const strongest = (data.skills || []).slice(5)

  const saveTarget = async () => {
    const n = Number(targetDraft)
    if (!Number.isInteger(n) || n < 0 || n > 100) { setMsg('Enter a whole number from 0 to 100.'); return }
    try { await adminApiPut('/api/gamsat/feedback/target', { target: n }); setMsg('Target saved.'); load() } catch (e) { setMsg(e.message) }
  }
  const practise = async (s) => {
    setBusy(true); setMsg('')
    try {
      const r = await adminApiGet(`/api/gamsat/feedback/practice?skill=${encodeURIComponent(s.id)}`)
      const session = practiceSession(r)
      if (session) onStartSession?.(session)
      else setMsg(`No more questions on ${s.name} right now.`)
    } catch (e) { setMsg(e.message) }
    setBusy(false)
  }

  return (
    <div style={{ fontFamily: FONT_B, maxWidth: 1000, ...(frame || {}) }}>
      <h2 style={{ fontSize: 20, fontWeight: 800, margin: '0 0 4px', color: 'var(--t-text)' }}>{studentName ? `${studentName}'s GAMSAT feedback` : 'GAMSAT feedback'}</h2>
      <p style={{ ...ui.hint, marginTop: 0 }}>Estimates from practice, mocks and essays over the last 60 days, not official ACER results.</p>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', margin: '12px 0' }}>
        <Tile tile={estimateTile(est.s1, 'Section 1')} trend={trendGlyph(est.s1?.trend)} />
        <Tile tile={estimateTile(est.s2, 'Section 2')} trend={trendGlyph(est.s2?.trend)} />
        <Tile tile={estimateTile(est.s3, 'Section 3')} trend={trendGlyph(est.s3?.trend)} />
        <Tile tile={{ title: 'Overall (S1 + S2 + 2 × S3) ÷ 4', value: typeof est.overall?.score === 'number' ? `~${Math.round(est.overall.score)}` : 'Not enough yet', sub: gapLabel(est.overall, data.target) || (typeof est.overall?.score === 'number' ? '' : 'Needs all three sections') }} trend={trendGlyph(est.overall?.trend)} />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
        <span style={ui.hint}>Target overall score:</span>
        {own ? (
          <>
            <input aria-label="Target overall score" inputMode="numeric" value={targetDraft} onChange={(e) => setTargetDraft(e.target.value)} style={{ ...ui.input, width: 80 }} placeholder="65" />
            <button type="button" style={btn('secondary')} onClick={saveTarget}>Save target</button>
          </>
        ) : <strong style={{ color: 'var(--t-text)' }}>{data.target ?? 'not set'}</strong>}
      </div>
      {msg && <div role="status" style={{ ...note('info'), margin: '8px 0' }}>{msg}</div>}

      <section style={{ ...ui.card, padding: 14, margin: '14px 0' }}>
        <div style={ui.heading}>Weakest skills</div>
        {weakest.length ? weakest.map(s => <SkillBar key={s.id} s={s} busy={busy} onPractise={own ? practise : null} />)
          : <div style={{ ...ui.hint, marginTop: 6 }}>A skill shows here once it has 10 answers in the last 60 days.</div>}
        {strongest.length > 0 && (
          <details style={{ marginTop: 8 }}>
            <summary style={{ cursor: 'pointer', fontSize: 13 }}>Stronger skills ({strongest.length})</summary>
            {strongest.map(s => <SkillBar key={s.id} s={s} busy={busy} onPractise={own ? practise : null} />)}
          </details>
        )}
      </section>

      <section style={{ ...ui.card, padding: 14, margin: '14px 0' }}>
        <div style={ui.heading}>Mocks</div>
        {(data.mocks || []).length ? (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5, marginTop: 6 }}>
              <thead><tr style={{ textAlign: 'left', color: 'var(--t-textSub)' }}><th>Mock</th><th>S1</th><th>S2</th><th>S3</th><th>Overall</th>{children ? <th /> : null}</tr></thead>
              <tbody>
                {data.mocks.map(m => (
                  <tr key={m.paperId} style={{ borderTop: '1px solid var(--t-border)' }}>
                    <td style={{ padding: '6px 4px' }}>{m.name}</td>
                    <td>{fmt(m.reasoning?.s1)}{m.reasoning?.s1Percentile != null ? ` (${ordinal(m.reasoning.s1Percentile)})` : ''}</td>
                    <td>{fmt(m.writing?.s2)}{m.writing?.percentile != null ? ` (${ordinal(m.writing.percentile)})` : ''}</td>
                    <td>{fmt(m.reasoning?.s3)}{m.reasoning?.s3Percentile != null ? ` (${ordinal(m.reasoning.s3Percentile)})` : ''}</td>
                    <td>{fmt(m.overall?.score)}{m.overall?.percentile != null ? ` (${ordinal(m.overall.percentile)})` : ''}</td>
                    {children ? <td>{children(m, load, data.viewer)}</td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
            {own && (
              <div style={{ ...ui.hint, marginTop: 6 }}>
                Results: {data.mocks.flatMap(m => [m.writing?.attemptId && <Link key={`${m.paperId}-w`} to={`/mocks/attempts/${m.writing.attemptId}`}>{m.name} Writing</Link>, m.reasoning?.attemptId && <Link key={`${m.paperId}-r`} to={`/mocks/attempts/${m.reasoning.attemptId}`}>{m.name} Reasoning</Link>]).filter(Boolean).reduce((acc, el, i) => (i ? [...acc, ' · ', el] : [el]), [])}
              </div>
            )}
            <div style={{ ...ui.hint, marginTop: 4 }}>Percentiles (in brackets) appear once 50 candidates have sat the mock.</div>
          </div>
        ) : <div style={{ ...ui.hint, marginTop: 6 }}>No mocks finished yet.</div>}
      </section>

      <section style={{ ...ui.card, padding: 14, margin: '14px 0' }}>
        <div style={ui.heading}>Essays</div>
        {(data.essays || []).length ? (
          <>
            {data.criteriaAverages?.length > 0 && (
              <div style={{ fontSize: 13, margin: '6px 0 10px' }}>Average by criterion (weakest first): {data.criteriaAverages.map(c => `${c.name} ${c.avg.toFixed(1)}/10`).join(' · ')}</div>
            )}
            {data.essays.map((e, i) => (
              <details key={`${e.attemptId || 'm'}-${e.task}-${i}`} style={{ borderTop: '1px solid var(--t-border)', padding: '6px 0' }}>
                <summary style={{ cursor: 'pointer', fontSize: 13.5 }}>
                  Task {e.task} · {e.source === 'mock' ? 'mock' : 'practice'} · {new Date(e.createdAt).toLocaleDateString('en-AU')} · {typeof e.band === 'number' ? `~${e.band}` : 'no score'}
                </summary>
                {e.overallImpression && <p style={{ fontSize: 13.5, color: 'var(--t-text)' }}>{e.overallImpression}</p>}
                {(e.criteriaScores || []).map(c => <div key={c.name} style={{ fontSize: 13, margin: '3px 0' }}><strong>{c.name}</strong> {c.score}/10. {c.comment}</div>)}
              </details>
            ))}
          </>
        ) : <div style={{ ...ui.hint, marginTop: 6 }}>No GAMSAT essays yet. Essays marked in Essay Marker appear here.</div>}
      </section>
    </div>
  )
}
