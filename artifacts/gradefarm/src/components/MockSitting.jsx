import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { adminApiPost, adminApiPut } from '../lib/adminApi'
import { confirmDialog } from '../lib/dialog'
import { serverOffset, timeLeft, formatHMS, unitHeader, navigatorItems, debounceSave } from '../lib/mockSitting'
import { ui, btn, note, FONT_B } from '../lib/adminUi'
import MathText from './MathText'
import PassageView from './PassageView'
import FigureView, { isDrawableFigure } from './FigureView'
import MockWriting from './MockWriting'

// Sitting a GAMSAT mock. The server holds the clock: every response carries
// its time, the countdown follows it, and when time runs out the screen asks
// the server, which closes the section. Laid out like the computer-based test:
// the stimulus on the left, the question on the right, the countdown top right,
// a flag on each question and a question list.

const SECTION_NAME = { s1: 'Section 1 · Reasoning in Humanities and Social Sciences', s3: 'Section 3 · Reasoning in Biological and Physical Sciences', break: 'Break', writing: 'Section 2 · Written Communication' }

function Countdown({ deadline, offset, onZero }) {
  const [, tick] = useState(0)
  const fired = useRef(false)
  useEffect(() => { fired.current = false }, [deadline])
  useEffect(() => {
    const t = setInterval(() => {
      tick(n => n + 1)
      if (!fired.current && timeLeft(deadline, offset) === 0) { fired.current = true; onZero() }
    }, 1000)
    return () => clearInterval(t)
  }, [deadline, offset, onZero])
  const left = timeLeft(deadline, offset)
  return <span role="timer" aria-label="Time left" style={{ fontFamily: 'ui-monospace, monospace', fontSize: 15, padding: '4px 10px', border: '1px solid var(--t-border)', borderRadius: 6, color: left < 5 * 60_000 ? 'var(--t-danger)' : 'var(--t-text)' }}>{formatHMS(left)}</span>
}

export default function MockSitting({ paperId, sitting, retake = false, theme = 'dark', onDone, onExit, onRetakeStarted }) {
  const [run, setRun] = useState(null)        // { attempt, content, offset }
  const [error, setError] = useState('')
  const [index, setIndex] = useState(0)
  const [answers, setAnswers] = useState({})
  const [reviewing, setReviewing] = useState(false)
  const [navOpen, setNavOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const started = useRef(false)

  const apply = useCallback((r) => {
    const a = r.attempt
    if (a.state?.section === 'done' || a.finished_at) { onDone?.(a.id); return }
    setRun({ attempt: a, content: r.content || {}, offset: serverOffset(r.serverNow) })
    setAnswers(a.answers || {})
    setReviewing(false)
  }, [onDone])

  // Start (or resume) — also used to refresh after time runs out.
  const refresh = useCallback(async (opts = {}) => {
    try {
      apply(await adminApiPost(`/api/mocks/${paperId}/sittings/${sitting}/start`, opts))
      setError('')
    } catch (e) { setError(e.message) }
  }, [apply, paperId, sitting])
  // A retake is asked for once; after it starts, a reload resumes it rather than starting another.
  useEffect(() => { if (!started.current) { started.current = true; refresh(retake ? { retake: true } : {}).then(() => { if (retake) onRetakeStarted?.() }) } }, [refresh, retake, onRetakeStarted])

  const state = run?.attempt?.state
  const section = state?.section
  const questions = run?.content?.questions || []
  const passages = useMemo(() => new Map((run?.content?.passages || []).map(p => [p.id, p])), [run])

  const save = useMemo(() => debounceSave(async (all) => {
    if (!run || (section !== 's1' && section !== 's3')) return
    try { await adminApiPut(`/api/mocks/attempts/${run.attempt.id}/answers`, { section, answers: all }) }
    catch { refresh() }
  }, 1200), [run, section, refresh])
  useEffect(() => () => { save.flush() }, [save])

  const setAnswer = (id, patch) => setAnswers(prev => {
    const next = { ...prev, [id]: { choice: null, flagged: false, ...(prev[id] || {}), ...patch } }
    const mine = Object.fromEntries(questions.map(q => [q.id, next[q.id]]).filter(([, v]) => v))
    save(mine)
    return next
  })

  const submitSection = async () => {
    const left = questions.filter(q => answers[q.id]?.choice == null).length
    const msg = left ? `${left} question${left === 1 ? ' is' : 's are'} unanswered. Submit this section anyway? You can't come back to it.` : "Submit this section? You can't come back to it."
    if (!(await confirmDialog(msg, { title: 'Submit section?', confirm: 'Submit' }))) return
    setBusy(true)
    await save.flush()
    try { await adminApiPost(`/api/mocks/attempts/${run.attempt.id}/submit-section`, {}); setIndex(0); await refresh() } catch (e) { setError(e.message) }
    setBusy(false)
  }
  const endBreak = async () => {
    setBusy(true)
    try { await adminApiPost(`/api/mocks/attempts/${run.attempt.id}/end-break`, {}); setIndex(0); await refresh() } catch (e) { setError(e.message) }
    setBusy(false)
  }
  const attemptId = run?.attempt?.id
  const saveEssays = useCallback((essays) => adminApiPut(`/api/mocks/attempts/${attemptId}/essays`, essays).catch(() => refresh()), [attemptId, refresh])
  const onZero = useCallback(async () => { await save.flush(); setIndex(0); refresh() }, [save, refresh])

  if (error && !run) return <div style={{ padding: 24, fontFamily: FONT_B }}><div role="alert" style={note('danger')}>{error}</div><button type="button" style={{ ...btn('secondary'), marginTop: 10 }} onClick={onExit}>Back to mocks</button></div>
  if (!run) return <div style={{ padding: 24, ...ui.hint }}>Loading…</div>
  const deadline = state.sections[section]?.deadline

  const header = (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 18px', borderBottom: '1px solid var(--t-border)', background: 'var(--t-bgSubtle)' }}>
      <div style={{ fontWeight: 700, color: 'var(--t-text)' }}>{SECTION_NAME[section]}</div>
      {deadline && <Countdown deadline={deadline} offset={run.offset} onZero={onZero} />}
    </div>
  )

  if (section === 'writing') {
    return (
      <div style={{ fontFamily: FONT_B }}>{header}
        {error && <div role="alert" style={{ ...note('danger'), margin: '12px 18px 0' }}>{error}</div>}
        <MockWriting attempt={run.attempt} tasks={run.content.tasks || []} onSave={saveEssays}
          onSubmit={async () => {
            if (!(await confirmDialog("Submit both writing tasks? You can't change them afterwards.", { title: 'Submit writing?', confirm: 'Submit' }))) return
            try { await adminApiPost(`/api/mocks/attempts/${run.attempt.id}/submit-section`, {}); await refresh() } catch (e) { setError(e.message) }
          }} />
      </div>
    )
  }

  if (section === 'break') {
    return (
      <div style={{ fontFamily: FONT_B }}>{header}
        <div style={{ maxWidth: 560, margin: '48px auto', textAlign: 'center' }}>
          <h2 style={{ color: 'var(--t-text)' }}>Section 1 is submitted</h2>
          <p style={ui.hint}>Take your break. Section 3 starts automatically when the break ends, or you can start it now.</p>
          <button type="button" style={btn('primary', busy)} disabled={busy} onClick={endBreak}>End break and start Section 3</button>
        </div>
      </div>
    )
  }

  const nav = navigatorItems(questions, answers)
  if (reviewing) {
    return (
      <div style={{ fontFamily: FONT_B }}>{header}
        <div style={{ maxWidth: 760, margin: '24px auto', padding: '0 16px' }}>
          <h2 style={{ color: 'var(--t-text)' }}>Review this section</h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 16 }}>
            {nav.map((n, i) => (
              <button key={n.id} type="button" onClick={() => { setIndex(i); setReviewing(false) }}
                aria-label={`Question ${n.number}${n.answered ? ', answered' : ', unanswered'}${n.flagged ? ', flagged' : ''}`}
                style={{ width: 44, height: 40, borderRadius: 6, fontWeight: 700, cursor: 'pointer', border: `1px solid ${n.flagged ? 'var(--t-goldText)' : 'var(--t-border)'}`, background: n.answered ? 'var(--t-bgSubtle)' : 'var(--t-bgCard)', color: 'var(--t-text)' }}>
                {n.number}{n.flagged ? '⚑' : ''}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={btn('secondary')} onClick={() => setReviewing(false)}>Back to questions</button>
            <button type="button" style={btn('primary', busy)} disabled={busy} onClick={submitSection}>Submit section</button>
          </div>
        </div>
      </div>
    )
  }

  const q = questions[Math.min(index, questions.length - 1)]
  if (!q) return <div style={{ fontFamily: FONT_B }}>{header}<div style={{ padding: 24, ...ui.hint }}>This section has no questions.</div></div>
  const passage = q.mock_passage_id ? passages.get(q.mock_passage_id) : null
  const a = answers[q.id] || {}
  return (
    <div style={{ fontFamily: FONT_B, display: 'flex', flexDirection: 'column', minHeight: '100%' }}>
      {header}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 18px', borderBottom: '1px solid var(--t-border)', position: 'relative' }}>
        <button type="button" aria-expanded={navOpen} onClick={() => setNavOpen(o => !o)} style={{ ...btn('secondary'), fontWeight: 700 }}>Question {index + 1} ▾</button>
        <span style={ui.hint}>of {questions.length}</span>
        {navOpen && (
          <div role="menu" style={{ position: 'absolute', top: 44, left: 18, zIndex: 10, ...ui.card, padding: 8, display: 'grid', gridTemplateColumns: 'repeat(8, 40px)', gap: 4 }}>
            {nav.map((n, i) => (
              <button key={n.id} type="button" role="menuitem" onClick={() => { setIndex(i); setNavOpen(false) }}
                style={{ height: 32, borderRadius: 4, border: `1px solid ${n.flagged ? 'var(--t-goldText)' : 'var(--t-border)'}`, background: i === index ? 'var(--t-text)' : n.answered ? 'var(--t-bgSubtle)' : 'var(--t-bgCard)', color: i === index ? 'var(--t-bg)' : 'var(--t-text)', cursor: 'pointer', fontSize: 12 }}>
                {n.number}{n.flagged ? '⚑' : ''}
              </button>
            ))}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, padding: 18, flex: 1 }}>
        <div style={{ flex: '1 1 420px', minWidth: 0 }}>
          <div style={{ fontWeight: 700, marginBottom: 10, color: 'var(--t-text)' }}>{unitHeader(q.unit_size || 1)}</div>
          {passage && <PassageView passage={passage} theme={theme} position={q.set_position} />}
        </div>
        <div style={{ flex: '1 1 340px', minWidth: 0, ...ui.card, padding: 16, alignSelf: 'flex-start' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ fontSize: 14.5, color: 'var(--t-text)' }}><MathText text={q.question || ''} /></div>
            <button type="button" aria-pressed={!!a.flagged} title="Flag for review" onClick={() => setAnswer(q.id, { flagged: !a.flagged })}
              style={{ ...btn('secondary'), padding: '4px 10px', color: a.flagged ? 'var(--t-goldText)' : 'var(--t-textMuted)' }}>{a.flagged ? '⚑ Flagged' : '⚐ Flag'}</button>
          </div>
          {isDrawableFigure(q.diagram?.figure) && <div style={{ marginTop: 10 }}><FigureView figure={q.diagram.figure} theme={theme} /></div>}
          <div role="radiogroup" aria-label="Options" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
            {(q.options || []).map((o, i) => (
              <label key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', border: `1px solid ${a.choice === i ? 'var(--t-text)' : 'var(--t-border)'}`, borderRadius: 8, cursor: 'pointer' }}>
                <input type="radio" name={`q-${q.id}`} checked={a.choice === i} onChange={() => setAnswer(q.id, { choice: i })} />
                <span style={{ fontSize: 14, color: 'var(--t-text)' }}><MathText text={o} /></span>
              </label>
            ))}
          </div>
        </div>
      </div>
      {error && <div role="alert" style={{ ...note('danger'), margin: '0 18px' }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8, padding: '10px 18px', borderTop: '1px solid var(--t-border)' }}>
        <button type="button" style={btn('secondary', index === 0)} disabled={index === 0} onClick={() => setIndex(i => i - 1)}>Previous</button>
        <button type="button" style={btn('secondary', index >= questions.length - 1)} disabled={index >= questions.length - 1} onClick={() => setIndex(i => i + 1)}>Next</button>
        <button type="button" style={{ ...btn('primary'), marginLeft: 'auto' }} onClick={async () => { await save.flush(); setReviewing(true) }}>Review and submit</button>
      </div>
    </div>
  )
}
