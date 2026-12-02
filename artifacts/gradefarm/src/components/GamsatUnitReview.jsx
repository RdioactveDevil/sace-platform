import { useCallback, useEffect, useMemo, useState } from 'react'
import { getDraftQuestions, updatePendingDraft } from '../lib/adminDb'
import { adminApiGet, adminApiPost } from '../lib/adminApi'
import { destinationOptions, sectionOf } from '../lib/mockAdmin'
import { confirmDialog } from '../lib/dialog'
import { groupUnits, sortUnits, questionFlags, bulkApprovable, editPatch, readyToPublish, disputed, FLAG_LABEL } from '../lib/unitReview'
import { skillListForSubject } from '../lib/gamsatSkills'
import { toggleSkill, MAX_SKILLS } from '../lib/skillChips'
import { ui, chip, btn, note, FONT_B } from '../lib/adminUi'
import MathText from './MathText'
import PassageView from './PassageView'

// Review GAMSAT drafts a unit at a time: the stimulus, every question with its
// answer and exam-likeness checks, and approve/reject per question or for the
// whole unit. A unit is published (server-side) once every question in it is
// decided; "Approve unit" never approves a question the answer checker
// disputes. Keys: a approves the unit, r rejects the first undecided question,
// j / k move between units. Graph editing stays in the full review queue.

const LETTERS = ['A', 'B', 'C', 'D', 'E']
const DISPUTED = "The answer checker disputes this answer, or hasn't checked it. Approve it anyway?"

function Checks({ q }) {
  const a = q.checks?.answer, e = q.checks?.exam
  const flags = questionFlags(q)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
      <div>
        <strong>Answer check:</strong>{' '}
        {a ? <span style={{ color: a.verdict === 'correct' ? 'var(--t-success)' : 'var(--t-danger)' }}>{a.verdict === 'correct' ? 'agrees with the key' : FLAG_LABEL[a.verdict] || a.verdict}</span> : <span style={{ color: 'var(--t-textMuted)' }}>Not checked</span>}
        {a?.explanation ? <span style={{ color: 'var(--t-textMuted)' }}> · {a.explanation}</span> : null}
      </div>
      <div>
        <strong>Exam-likeness:</strong>{' '}
        {e ? <span>{e.score}/5{e.note ? <span style={{ color: 'var(--t-textMuted)' }}> · {e.note}</span> : null}</span> : <span style={{ color: 'var(--t-textMuted)' }}>Not checked</span>}
      </div>
      {flags.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {flags.map(f => <span key={f} style={{ padding: '2px 8px', borderRadius: 999, background: 'var(--t-dangerBg, var(--t-bgSubtle))', color: 'var(--t-danger)', fontWeight: 700 }}>{FLAG_LABEL[f] || f}</span>)}
        </div>
      )}
    </div>
  )
}

function QuestionEditor({ q, onSave, onCancel }) {
  const [d, setD] = useState({ ...q, options: [...(q.options || [])] })
  const skills = skillListForSubject(q.subject)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <textarea aria-label="Question" rows={3} style={{ ...ui.input, width: '100%' }} value={d.question || ''} onChange={e => setD({ ...d, question: e.target.value })} />
      {d.options.map((o, i) => (
        <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button type="button" aria-pressed={d.answer_index === i} title="The right answer" style={chip(d.answer_index === i)} onClick={() => setD({ ...d, answer_index: i })}>{LETTERS[i]}</button>
          <input aria-label={`Option ${LETTERS[i]}`} style={{ ...ui.input, flex: 1 }} value={o} onChange={e => { const opts = [...d.options]; opts[i] = e.target.value; setD({ ...d, options: opts }) }} />
        </div>
      ))}
      <textarea aria-label="Worked solution" rows={3} style={{ ...ui.input, width: '100%' }} value={d.solution || ''} onChange={e => setD({ ...d, solution: e.target.value })} />
      {skills && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {skills.map(sk => <button key={sk.id} type="button" aria-pressed={(d.skills || []).includes(sk.id)} style={chip((d.skills || []).includes(sk.id))} onClick={() => setD({ ...d, skills: toggleSkill(d.skills, sk.id) })}>{sk.name}</button>)}
          <span style={ui.hint}>1–{MAX_SKILLS} skills</span>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" style={btn('primary')} onClick={() => onSave(d)}>Save</button>
        <button type="button" style={btn('secondary')} onClick={onCancel}>Cancel</button>
      </div>
      <div style={ui.hint}>Changing the question, options or right answer clears its answer check: use "Re-check answers" on the unit afterwards.</div>
    </div>
  )
}

export default function GamsatUnitReview({ subject, theme = 'dark' }) {
  const [drafts, setDrafts] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [messages, setMessages] = useState({})   // unit key → { tone, text }
  const [editing, setEditing] = useState(null)
  const [focus, setFocus] = useState(0)
  const [mocks, setMocks] = useState([])        // draft mock papers a unit can be published into
  const [dest, setDest] = useState({})          // unit key → 'bank' or a mock paper id
  const loadMocks = useCallback(() => adminApiGet('/api/admin/mocks').then(r => setMocks(r.mocks || [])).catch(() => setMocks([])), [])
  useEffect(() => { loadMocks() }, [loadMocks])

  const load = useCallback(async () => {
    setError('')
    try { setDrafts(await getDraftQuestions({ status: 'pending', subject })) } catch (e) { setError(e.message || "Couldn't load the review queue") }
  }, [subject])
  useEffect(() => { load() }, [load])

  const units = useMemo(() => (drafts ? sortUnits(groupUnits(drafts)) : []), [drafts])
  const say = (key, tone, text) => setMessages(m => ({ ...m, [key]: { tone, text } }))
  // Where a unit goes when published: the chosen option, else the first offered (the suggested mock, or the bank).
  const optionsFor = (unit) => destinationOptions(mocks, sectionOf(subject), unit.questions[0]?.topic, unit.questions.filter(q => q.decision !== 'reject').length)
  const destinationFor = (unit) => {
    const options = optionsFor(unit)
    return options.some(o => o.value === dest[unit.key]) ? dest[unit.key] : options[0].value
  }
  const published = (unit, r) => {
    const where = r.destination ? (mocks.find(m => m.id === r.destination)?.name || 'the mock') : 'the live bank'
    say(unit.key, 'success', `Published ${r.published} question${r.published === 1 ? '' : 's'} to ${where}.`)
    if (r.destination) loadMocks()
  }

  // Record decisions; once every question in a unit is decided, publish it.
  const decide = async (unit, ids, decision) => {
    setBusy(unit.key)
    try {
      const destination = destinationFor(unit)
      for (const id of ids) {
        const r = await adminApiPost(`/api/admin/gamsat/drafts/${id}/decision`, { decision, ...(unit.passageId ? {} : { destination }) })
        if (!unit.passageId && decision === 'approve') published(unit, r)
      }
      const decided = new Map(unit.questions.map(q => [q.id, q.decision || null]))
      ids.forEach(id => decided.set(id, decision))
      if (unit.passageId && [...decided.values()].every(Boolean)) {
        try {
          published(unit, await adminApiPost(`/api/admin/gamsat/units/${unit.passageId}/publish`, { destination }))
        } catch (e) { say(unit.key, 'danger', e.message) }
      }
      await load()
    } catch (e) {
      say(unit.key, 'danger', e.message)
    }
    setBusy('')
  }

  const approveUnit = async (unit) => {
    const { approve, held } = bulkApprovable(unit)
    if (!approve.length) { say(unit.key, 'info', 'Nothing here can be approved in bulk: approve each held question on its own.'); return }
    await decide(unit, approve, 'approve')
    if (held.length) say(unit.key, 'info', `${approve.length} approved. ${held.length} held because the answer checker disputes or hasn't checked them: approve each on its own.`)
  }

  const approveOne = async (unit, q) => {
    if (disputed(q) && !(await confirmDialog(DISPUTED, { title: 'Approve a disputed answer?', confirm: 'Approve anyway' }))) return
    await decide(unit, [q.id], 'approve')
  }

  const recheck = async (unit) => {
    setBusy(unit.key)
    try {
      const path = unit.passageId ? `/api/admin/passages/${unit.passageId}/recheck` : `/api/admin/drafts/${unit.questions[0].id}/recheck`
      const r = await adminApiPost(path, {})
      say(unit.key, 'info', `Re-checked ${r.results?.length ?? 0} question(s).`)
      await load()
    } catch (e) { say(unit.key, 'danger', e.message) }
    setBusy('')
  }

  // Only changed fields are saved; changing the stem, options or key clears the answer check (re-check it).
  const saveEdit = async (original, d) => {
    try { await updatePendingDraft(original.id, editPatch(original, d)); setEditing(null); await load() } catch (e) { setError(`Couldn't save: ${e.message}`) }
  }

  const publish = async (unit) => {
    setBusy(unit.key)
    try {
      published(unit, await adminApiPost(`/api/admin/gamsat/units/${unit.passageId}/publish`, { destination: destinationFor(unit) }))
      await load()
    } catch (e) { say(unit.key, 'danger', e.message) }
    setBusy('')
  }

  // Keyboard: a approve unit, r reject first undecided question, j/k next/previous unit.
  useEffect(() => {
    const onKey = (e) => {
      if (e.target?.closest?.('input, textarea, select, [contenteditable="true"]') || e.metaKey || e.ctrlKey || e.altKey) return
      const unit = units[focus]
      if (e.key === 'j') { setFocus(f => Math.min(units.length - 1, f + 1)); e.preventDefault() }
      else if (e.key === 'k') { setFocus(f => Math.max(0, f - 1)); e.preventDefault() }
      else if (e.key === 'a' && unit && !busy) { approveUnit(unit); e.preventDefault() }
      else if (e.key === 'r' && unit && !busy) {
        const q = unit.questions.find(x => !x.decision)
        if (q) { decide(unit, [q.id], 'reject'); e.preventDefault() }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  useEffect(() => { document.getElementById(`unit-${units[focus]?.key}`)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }) }, [focus, units])

  if (error && !drafts) return <div role="alert" style={note('danger')}>{error}</div>
  if (!drafts) return <div style={ui.hint}>Loading…</div>
  if (!units.length) return <div style={ui.empty}>Nothing waiting for review in {subject}.</div>

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, fontFamily: FONT_B }}>
      <div style={ui.hint}>{units.length} unit{units.length === 1 ? '' : 's'} waiting · flagged units first · keys: <strong>a</strong> approve unit, <strong>r</strong> reject next question, <strong>j</strong>/<strong>k</strong> move</div>
      {error && <div role="alert" style={note('danger')}>{error}</div>}
      {units.map((unit, ui_) => {
        const msg = messages[unit.key]
        const focused = ui_ === focus
        return (
          <section key={unit.key} id={`unit-${unit.key}`} onClick={() => setFocus(ui_)} aria-label={`Unit ${ui_ + 1}`}
            style={{ ...ui.card, padding: 16, display: 'flex', flexDirection: 'column', gap: 12, outline: focused ? '2px solid var(--t-text)' : 'none' }}>
            {unit.passage && <PassageView passage={unit.passage} theme={theme} />}
            {unit.questions.map((q, i) => (
              <div key={q.id} style={{ borderTop: '1px solid var(--t-border)', paddingTop: 12, opacity: q.decision === 'reject' ? 0.55 : 1 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', marginBottom: 6 }}>
                  <strong>Question {q.set_position ?? i + 1}</strong>
                  <span style={ui.hint}>difficulty {q.difficulty ?? 3}</span>
                  {q.decision && <span style={{ fontWeight: 700, color: q.decision === 'approve' ? 'var(--t-success)' : 'var(--t-danger)' }}>{q.decision === 'approve' ? 'Approved' : 'Rejected'}</span>}
                </div>
                {editing === q.id ? (
                  <QuestionEditor q={q} onSave={(d) => saveEdit(q, d)} onCancel={() => setEditing(null)} />
                ) : (
                  <>
                    <div style={{ fontSize: 14, marginBottom: 6 }}><MathText text={q.question || ''} /></div>
                    <ol type="A" style={{ margin: '0 0 6px 18px', padding: 0, fontSize: 13.5 }}>
                      {(q.options || []).map((o, j) => <li key={j} style={{ fontWeight: j === q.answer_index ? 800 : 400, color: j === q.answer_index ? 'var(--t-success)' : undefined }}><MathText text={o} />{j === q.answer_index ? ' ✓' : ''}</li>)}
                    </ol>
                    {q.solution && <div style={{ ...ui.hint, marginBottom: 6 }}><MathText text={q.solution} /></div>}
                    <div style={{ ...ui.hint, marginBottom: 6 }}>Skills: {(q.skills || []).map(id => (skillListForSubject(q.subject) || []).find(sk => sk.id === id)?.name || id).join(', ') || <span style={{ color: 'var(--t-danger)' }}>none yet (needed before it goes live)</span>}</div>
                    <Checks q={q} />
                  </>
                )}
                {editing !== q.id && (
                  <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                    {!q.decision && <button type="button" style={btn('secondary', !!busy)} disabled={!!busy} onClick={() => approveOne(unit, q)}>Approve</button>}
                    {!q.decision && <button type="button" style={btn('danger', !!busy)} disabled={!!busy} onClick={() => decide(unit, [q.id], 'reject')}>Reject</button>}
                    {q.decision && <button type="button" style={btn('secondary', !!busy)} disabled={!!busy} onClick={() => decide(unit, [q.id], null)}>Undo</button>}
                    {!q.decision && <button type="button" style={btn('secondary')} onClick={() => setEditing(q.id)}>Edit</button>}
                  </div>
                )}
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', borderTop: '1px solid var(--t-border)', paddingTop: 12 }}>
              <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
                Publish to
                <select aria-label="Publish to" value={destinationFor(unit)} onChange={e => setDest(d => ({ ...d, [unit.key]: e.target.value }))} style={{ ...ui.input, padding: '6px 8px' }}>
                  {optionsFor(unit).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>
              {readyToPublish(unit)
                ? <button type="button" style={btn('primary', !!busy)} disabled={!!busy} onClick={() => publish(unit)}>Publish unit</button>
                : <button type="button" style={btn('primary', !!busy)} disabled={!!busy} onClick={() => approveUnit(unit)}>Approve unit</button>}
              <button type="button" style={btn('secondary', !!busy)} disabled={!!busy} onClick={() => recheck(unit)}>{busy === unit.key ? 'Working…' : 'Re-check answers'}</button>
              <button type="button" style={{ ...btn('danger', !!busy), marginLeft: 'auto' }} disabled={!!busy}
                onClick={() => decide(unit, unit.questions.filter(q => !q.decision).map(q => q.id), 'reject')}>Reject unit</button>
            </div>
            {msg && <div role="status" style={note(msg.tone)}>{msg.text}</div>}
          </section>
        )
      })}
    </div>
  )
}
