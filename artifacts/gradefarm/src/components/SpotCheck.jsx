import { useCallback, useEffect, useState } from 'react'
import { adminApiGet, adminApiPost } from '../lib/adminApi'
import { confirmDialog } from '../lib/dialog'
import { gateSummary, fixSummary, seedJobLine } from '../lib/spotCheck'
import { ui, btn, note, chip, FONT_B } from '../lib/adminUi'
import PassageView from './PassageView'
import MathText from './MathText'

// The bank board's Spot-check tab: live GAMSAT sets that went in through the
// automated checks and nobody has reviewed yet (pulled sets first), each with
// its gate results, student reports and automatic fixes. Reviewers mark a set
// "Looks good", fix an answer key, retire it, or undo an automatic fix. Admins
// can also seed a subject's practice bank.

const SUBJECTS = ['GAMSAT Section 1', 'GAMSAT Section 3']
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']
const UNDOABLE = new Set(['key', 'hidden', 'pulled'])

function KeyFixer({ q, onSaved }) {
  const [open, setOpen] = useState(false)
  const [answer, setAnswer] = useState(q.answer_index)
  const [solution, setSolution] = useState(q.solution || '')
  const [msg, setMsg] = useState('')
  if (!open) return <button type="button" style={btn('secondary')} onClick={() => setOpen(true)}>Fix answer key</button>
  const save = async () => {
    if (!(await confirmDialog(`Set the answer to ${LETTERS[answer]}? The set counts as reviewed.`, { title: 'Fix answer key?', confirm: 'Save' }))) return
    try { await adminApiPost(`/api/admin/gamsat/spot-check/questions/${encodeURIComponent(q.id)}/key`, { answerIndex: answer, solution }); setOpen(false); onSaved() } catch (e) { setMsg(e.message) }
  }
  return (
    <div style={{ ...ui.card, padding: 10, marginTop: 6 }}>
      <div role="radiogroup" aria-label="Right answer" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {(q.options || []).map((_, i) => <button key={i} type="button" role="radio" aria-checked={answer === i} style={chip(answer === i)} onClick={() => setAnswer(i)}>{LETTERS[i]}</button>)}
      </div>
      <textarea aria-label="Worked solution" value={solution} onChange={e => setSolution(e.target.value)} rows={3} style={{ ...ui.input, width: '100%', marginTop: 6 }} />
      {msg && <div role="alert" style={note('danger')}>{msg}</div>}
      <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
        <button type="button" style={btn('primary', !solution.trim())} disabled={!solution.trim()} onClick={save}>Save key</button>
        <button type="button" style={btn('secondary')} onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  )
}

function SetCard({ set, onChanged }) {
  const [msg, setMsg] = useState('')
  const p = set.passage
  const act = async (action) => {
    const retire = action === 'retire'
    if (!(await confirmDialog(retire ? 'Retire this set? Its questions leave practice for good.' : 'Mark this set as reviewed? It stays in practice.', { title: retire ? 'Retire set?' : 'Looks good?', confirm: retire ? 'Retire' : 'Looks good', danger: retire }))) return
    try { await adminApiPost(`/api/admin/gamsat/spot-check/${encodeURIComponent(p.id)}`, { action }); onChanged() } catch (e) { setMsg(e.message) }
  }
  const undo = async (i) => {
    if (!(await confirmDialog('Undo this automatic change?', { title: 'Undo fix?', confirm: 'Undo' }))) return
    try { await adminApiPost(`/api/admin/gamsat/spot-check/${encodeURIComponent(p.id)}/undo`, { fixIndex: i }); onChanged() } catch (e) { setMsg(e.message) }
  }
  const gates = gateSummary(set.gateReport)
  return (
    <section style={{ ...ui.card, padding: 14, marginBottom: 14, borderLeft: set.pulled ? '4px solid var(--t-danger)' : undefined }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <span style={ui.heading}>{p.title || 'Untitled set'}</span>
        {set.pulled && <span style={{ ...ui.hint, color: 'var(--t-danger)', fontWeight: 700 }}>Pulled from practice</span>}
        <span style={ui.hint}>{set.reports.length} report{set.reports.length === 1 ? '' : 's'}</span>
      </div>
      <div style={{ margin: '10px 0' }}><PassageView passage={p} /></div>
      {set.questions.map((q, i) => (
        <div key={q.id} style={{ padding: '8px 0', borderTop: '1px solid var(--t-border)', opacity: q.hidden ? 0.55 : 1 }}>
          <div style={{ fontSize: 13.5, color: 'var(--t-text)' }}><strong>{i + 1}.</strong> <MathText text={q.question} />{q.hidden ? ' (hidden)' : ''}</div>
          <ol type="A" style={{ margin: '4px 0 4px 18px', padding: 0, fontSize: 13 }}>
            {(q.options || []).map((o, j) => <li key={j} style={{ fontWeight: j === q.answer_index ? 800 : 400 }}><MathText text={o} />{j === q.answer_index ? ' ✓' : ''}</li>)}
          </ol>
          <KeyFixer q={q} onSaved={onChanged} />
        </div>
      ))}
      {gates.length > 0 && <ul style={{ ...ui.hint, margin: '8px 0 0 18px' }}>{gates.map(g => <li key={g}>{g}</li>)}</ul>}
      {set.reports.length > 0 && <div style={{ ...ui.hint, marginTop: 6 }}>Reports: {set.reports.map(r => r.ai_status || 'open').join(', ')}</div>}
      {(set.fixLog || []).length > 0 && (
        <div style={{ marginTop: 8 }}>
          {set.fixLog.map((f, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              <span>Auto-fixed: {fixSummary(f)}</span>
              {UNDOABLE.has(f.kind) && !f.undone && <button type="button" style={btn('secondary')} onClick={() => undo(i)}>Undo</button>}
            </div>
          ))}
        </div>
      )}
      {msg && <div role="alert" style={{ ...note('danger'), marginTop: 8 }}>{msg}</div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        <button type="button" style={btn('primary')} onClick={() => act('ok')}>Looks good</button>
        <button type="button" style={btn('secondary')} onClick={() => act('retire')}>Retire</button>
      </div>
    </section>
  )
}

// Seeding runs on the server: Start or Stop it here, and the tab shows its
// progress (checked every 15 s). The tab can be closed; seeding carries on.
function SeedControl({ curriculumId, subject, onProgress }) {
  const [job, setJob] = useState(null)
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    if (!curriculumId) return
    try { setJob(await adminApiGet(`/api/admin/gamsat/seed?curriculumId=${encodeURIComponent(curriculumId)}`)) } catch (e) { setMsg(e.message) }
  }, [curriculumId])
  useEffect(() => {
    load()
    const id = setInterval(() => { load(); onProgress?.() }, 15_000)
    return () => clearInterval(id)
  }, [load, onProgress])
  const start = async () => {
    if (!(await confirmDialog(`Seed ${subject} until each topic has 30 live sets? It runs on the server, so you can close this tab. Sets go live as auto-checked and appear here for spot-checks.`, { title: 'Seed GAMSAT practice?', confirm: 'Start' }))) return
    try { await adminApiPost('/api/admin/gamsat/seed', { curriculumId, action: 'start' }); setMsg(''); load() } catch (e) { setMsg(e.message) }
  }
  const stop = async () => {
    try { await adminApiPost('/api/admin/gamsat/seed', { curriculumId, action: 'stop' }); load() } catch (e) { setMsg(e.message) }
  }
  const running = job?.active && !job?.stalled
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '8px 0 14px' }}>
      {running
        ? <button type="button" style={btn('secondary')} onClick={stop}>Stop seeding</button>
        : <button type="button" style={btn('secondary', !curriculumId)} disabled={!curriculumId} onClick={start}>{job?.stalled ? 'Resume seeding' : 'Seed GAMSAT practice'}</button>}
      {seedJobLine(job) && <span role="status" style={ui.hint}>{seedJobLine(job)}</span>}
      {msg && <span role="alert" style={{ ...ui.hint, color: 'var(--t-danger)' }}>{msg}</span>}
    </div>
  )
}

export default function SpotCheck({ profile }) {
  const [subject, setSubject] = useState(SUBJECTS[0])
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try { setData(await adminApiGet(`/api/admin/gamsat/spot-check?subject=${encodeURIComponent(subject)}`)); setError('') } catch (e) { setError(e.message) }
  }, [subject])
  useEffect(() => { setData(null); load() }, [load])
  const sets = [...(data?.sets || [])].sort((a, b) => Number(b.pulled) - Number(a.pulled))
  return (
    <div style={{ fontFamily: FONT_B }}>
      <p style={ui.hint}>Sets that passed the automated checks and went straight into practice. Pulled sets were taken out after student reports or a disputed key.</p>
      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        {SUBJECTS.map(s => <button key={s} type="button" style={chip(s === subject)} aria-pressed={s === subject} onClick={() => setSubject(s)}>{s}{s === subject && data ? ` (${data.count})` : ''}</button>)}
      </div>
      {profile?.is_admin && <SeedControl curriculumId={data?.curriculumId} subject={subject} onProgress={load} />}
      {error && <div role="alert" style={note('danger')}>{error}</div>}
      {!data && !error && <div style={ui.hint}>Loading…</div>}
      {data && !sets.length && <div style={ui.empty}>Nothing to spot-check in {subject}.</div>}
      {sets.map(s => <SetCard key={s.passage.id} set={s} onChanged={load} />)}
    </div>
  )
}
