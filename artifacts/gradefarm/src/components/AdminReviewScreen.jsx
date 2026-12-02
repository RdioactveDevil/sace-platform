import { useState, useEffect, useCallback } from 'react'
import { getDraftQuestions, upsertDraftQuestion, approveDraftQuestion, rejectDraftQuestion, countLiveQuestionsForPassage } from '../lib/adminDb'
import { getVariantCountsByConceptTags } from '../lib/db'
import { getTopicsBySubject } from '../lib/adminTopics'
import MathText from './MathText'
import PassageView from './PassageView'
import FigureView, { isDrawableFigure } from './FigureView'
import GraphEditor from './GraphEditor'
import { adminApiPost } from '../lib/adminApi'
import { confirmDialog } from '../lib/dialog'
import { liveWarning, needsRecheck, afterRecheck, withStimulusDiagram } from '../lib/graphEditor'
import { isGamsatDraft, decideInQueue } from '../lib/reviewAccess'
import { clearStaleCheck, disputed } from '../lib/unitReview'
import { skillListForSubject } from '../lib/gamsatSkills'
import { toggleSkill, MAX_SKILLS } from '../lib/skillChips'
import { Check, X } from 'lucide-react'
import { ui, chip, btn, note, FONT_B } from '../lib/adminUi'
const OPTION_LABELS = ['A', 'B', 'C', 'D']

function StatusBadge({ status }) {
  const key = String(status || 'pending').trim().toLowerCase()
  const map = {
    pending:      ['Waiting', 'var(--t-textMuted)'],
    needs_review: ['No clear topic', 'var(--t-goldText)'],
    approved:     ['Approved', 'var(--t-success)'],
    rejected:     ['Rejected', 'var(--t-textFaint)'],
  }
  const [label, color] = map[key] || map.pending
  return <span style={{ fontSize: 12, fontWeight: 600, color }}>{label}</span>
}

/** The graph editor with its Apply / Cancel buttons. Apply waits for a drawable graph. */
function GraphPanel({ graphEdit, setGraphEdit, onApply, saving, theme, applyLabel }) {
  return (
    <div style={{ ...ui.card, padding: 12, marginTop: 8 }}>
      <GraphEditor figure={graphEdit.figure} theme={theme} onChange={(f) => setGraphEdit(prev => (prev ? { ...prev, figure: f } : prev))} />
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <button type="button" style={btn('primary', saving || !graphEdit.figure)} disabled={saving || !graphEdit.figure} onClick={onApply}>{applyLabel}</button>
        <button type="button" style={btn('secondary')} onClick={() => setGraphEdit(null)}>Cancel</button>
      </div>
    </div>
  )
}

const VERDICT_TEXT = { correct: 'Answer still right', wrong_answer: 'Answer looks wrong', wrong_question: 'Question looks broken', error: "Couldn't check" }

function RecheckResults({ results, currentId }) {
  if (!results.length) return <div style={{ ...note('info'), marginTop: 8 }}>No waiting questions use this stimulus.</div>
  return (
    <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
      {results.map((r, i) => (
        <div key={r.id} style={note(r.verdict === 'correct' ? 'success' : 'danger')}>
          <strong>Question {i + 1}{String(r.id) === String(currentId) ? ' (this one)' : ''}: {VERDICT_TEXT[r.verdict] || r.verdict}</strong>
          {r.verdict === 'wrong_answer' && r.correct_index != null && <> — the checker picks {OPTION_LABELS[r.correct_index] || r.correct_index + 1}</>}
          {r.explanation && <div style={{ marginTop: 4, fontSize: 12.5 }}>{r.explanation}</div>}
        </div>
      ))}
    </div>
  )
}

/** `subject`: inside a subject's page in Admin, only that subject's drafts. */
export default function AdminReviewScreen({ profile, onChange, subject: fixedSubject = '', theme = 'dark' }) {

  // ── Drafts tab state ─────────────────────────────────────────────────────────
  const [drafts,         setDrafts]         = useState([])
  const [loading,        setLoading]        = useState(true)
  const [filterStatus,   setFilterStatus]   = useState('pending')
  const [selected,       setSelected]       = useState(null)
  const [editState,      setEditState]      = useState(null)
  const [saving,         setSaving]         = useState(false)
  const [checked,        setChecked]        = useState(new Set())
  const [actionError,    setActionError]    = useState(null)
  // Graph editing: which graph is open, the figure the editor last produced,
  // whether a graph changed since the answers were last re-checked, and the re-check.
  const [graphEdit,      setGraphEdit]      = useState(null)   // { target: 'question'|'stimulus', figure }
  const [changedGraphs,  setChangedGraphs]  = useState(() => new Set())   // see needsRecheck
  const [recheck,        setRecheck]        = useState(null)   // { loading } | { results } | { error }
  const [actionOk,       setActionOk]       = useState(null)

  // null  = counts not yet loaded / unavailable (hide badge rather than show false 0)
  // {}    = loaded but no variants found for any draft
  // {...} = loaded with real per-conceptTag counts
  const [variantCounts,       setVariantCounts]       = useState(null)
  // map from draft.id → derived conceptTag, built alongside variantCounts
  const [draftConceptTagMap,  setDraftConceptTagMap]  = useState({})

  /** Mirror the concept_tag formula used in approveDraftQuestion */
  const deriveConceptTag = (draft) => {
    if (!draft.subject || !draft.topic) return null
    return `${draft.subject}|${draft.topic}|${draft.subtopic || draft.topic}`.toLowerCase()
  }

  const load = useCallback(async (opts = {}) => {
    const { skipLoading } = opts
    if (!skipLoading) setLoading(true)
    try {
      const data = await getDraftQuestions({
        subject: fixedSubject || undefined,
        status: filterStatus === 'all' ? undefined : filterStatus,
      })
      setDrafts(data)

      if (data.length > 0) {
        // Build draft-id → conceptTag map so the render can look up counts
        const ctMap = {}
        data.forEach(d => {
          const ct = deriveConceptTag(d)
          if (ct) ctMap[d.id] = ct
        })
        setDraftConceptTagMap(ctMap)

        try {
          const uniqueTags = [...new Set(Object.values(ctMap))]
          const counts = await getVariantCountsByConceptTags(uniqueTags)
          setVariantCounts(counts)
        } catch (e) {
          console.warn('Could not load variant counts:', e)
          setVariantCounts(null)   // explicitly unavailable — don't show false zeros
        }
      } else {
        setDraftConceptTagMap({})
        setVariantCounts({})
      }
    } catch (e) {
      console.error(e)
    } finally {
      if (!skipLoading) setLoading(false)
    }
  }, [filterStatus])

  useEffect(() => { load() }, [load])


  useEffect(() => {
    setActionError(null)
    setActionOk(null)
  }, [filterStatus])

  // Closing the editor or moving to another question keeps the record of changed graphs.
  const resetGraph = () => { setGraphEdit(null); setRecheck(null) }
  const markChanged = (key) => setChangedGraphs(prev => new Set(prev).add(key))

  const openDraft = (draft) => {
    resetGraph()
    setSelected(draft)
    setEditState({ ...draft, options: [...(draft.options || ['', '', '', ''])] })
  }

  const closePanel = () => { setSelected(null); setEditState(null); resetGraph() }

  // Apply the graph editor's figure: a question's graph goes into the draft
  // (saved with the draft); a stimulus's graph is saved now through the API,
  // after a warning when live questions already use that stimulus.
  const applyGraph = async () => {
    if (!graphEdit?.figure || !editState) return
    setActionError(null)
    if (graphEdit.target === 'question') {
      setEditState(prev => ({ ...prev, diagram: { ...(prev.diagram || {}), figure: graphEdit.figure } }))
      setGraphEdit(null)
      markChanged(`d:${editState.id}`)
      return
    }
    const passage = editState.passage
    setSaving(true)
    try {
      const live = await countLiveQuestionsForPassage(passage.id)
      if (live > 0 && !(await confirmDialog(liveWarning(live), { title: 'Change this graph?', confirm: 'Save graph' }))) return
      const r = await adminApiPost(`/api/admin/passages/${passage.id}/diagram`, { figure: graphEdit.figure, caption: passage.diagram?.caption })
      setEditState(prev => ({ ...prev, passage: { ...prev.passage, diagram: r.diagram } }))
      setDrafts(prev => withStimulusDiagram(prev, passage.id, r.diagram))
      setSelected(prev => (prev ? withStimulusDiagram([prev], passage.id, r.diagram)[0] : prev))
      setGraphEdit(null)
      markChanged(`p:${passage.id}`)
    } catch (e) {
      setActionError(`Couldn't save the graph: ${e?.message || 'unknown error'}`)
    } finally {
      setSaving(false)
    }
  }

  // Save the question first, so the checker sees the graph as it is now, then
  // re-check the whole unit (or just this question when it has no stimulus).
  const runRecheck = async () => {
    if (!editState) return
    setRecheck({ loading: true })
    try {
      await upsertDraftQuestion(editState)
      const passageId = editState.passage?.id || null
      const r = await adminApiPost(passageId ? `/api/admin/passages/${passageId}/recheck` : `/api/admin/drafts/${editState.id}/recheck`, {})
      const results = r.results || []
      setRecheck({ results })
      setChangedGraphs(prev => afterRecheck(prev, { passageId, ids: [editState.id, ...results.map(x => x.id)] }))
    } catch (e) {
      setRecheck({ error: e?.message || 'Re-check failed' })
    }
  }

  const handleSave = async () => {
    if (!editState) return
    setSaving(true)
    try {
      await upsertDraftQuestion(clearStaleCheck(selected, editState))
      const updatedDrafts = drafts.map(d => (String(d.id) === String(editState.id) ? { ...editState } : d))
      setDrafts(updatedDrafts)
      setSelected({ ...editState })

      // Recompute concept tag map in case subject/topic/subtopic changed, then
      // re-fetch counts so the badge reflects the new concept's variants immediately.
      const newCtMap = {}
      updatedDrafts.forEach(d => {
        const ct = deriveConceptTag(d)
        if (ct) newCtMap[d.id] = ct
      })
      setDraftConceptTagMap(newCtMap)
      try {
        const uniqueTags = [...new Set(Object.values(newCtMap))]
        const counts = await getVariantCountsByConceptTags(uniqueTags)
        setVariantCounts(counts)
      } catch (e) {
        console.warn('Could not refresh variant counts after save:', e)
        setVariantCounts(null)
      }
    } catch (e) {
      console.error(e)
      setActionError(`Couldn't save: ${e?.message || 'unknown error'}`)
    }
    finally { setSaving(false) }
  }

  const bumpDraftListAfterStatusChange = (draftId, newStatus) => {
    const id = String(draftId)
    if (filterStatus === 'all') {
      setDrafts(prev => prev.map(d => (String(d.id) === id ? { ...d, status: newStatus } : d)))
    } else {
      setDrafts(prev => prev.filter(d => String(d.id) !== id))
    }
  }

  const handleApprove = async (draftId) => {
    const target = (editState && String(editState.id) === String(draftId)) ? editState : drafts.find(d => String(d.id) === String(draftId))
    if (target && needsRecheck(changedGraphs, { id: target.id, passage_id: target.passage_id || target.passage?.id }) && !(await confirmDialog("You changed a graph and haven't re-checked the answers. Approve anyway?", { title: 'Approve without re-checking?', confirm: 'Approve anyway' }))) return
    setSaving(true)
    setActionError(null)
    setActionOk(null)
    try {
      let saved = target
      if (editState && String(editState.id) === String(draftId)) {
        saved = clearStaleCheck(selected, editState)
        await upsertDraftQuestion(saved)
      }
      // GAMSAT drafts go through the server, which publishes a unit only once all its questions are decided.
      if (target && isGamsatDraft(target)) {
        if (disputed(saved) && !(await confirmDialog("The answer checker disputes this answer, or hasn't checked it. Approve it anyway?", { title: 'Approve a disputed answer?', confirm: 'Approve anyway' }))) return
        const message = await decideInQueue(target, 'approve', adminApiPost)
        closePanel()
        setActionOk(message)
        await load({ skipLoading: true })
        onChange?.()
        return
      }
      await approveDraftQuestion(draftId, profile.id)
      setChecked(prev => {
        const next = new Set(prev)
        next.delete(draftId)
        return next
      })
      closePanel()
      setActionOk('Question published to the live bank.')
      bumpDraftListAfterStatusChange(draftId, 'approved')
      await load({ skipLoading: true })
      onChange?.()
    } catch (e) {
      console.error(e)
      setActionError(e.message || 'Could not approve — check console or Supabase RLS / questions table.')
    } finally {
      setSaving(false)
    }
  }

  const handleReject = async (draftId) => {
    setSaving(true)
    setActionError(null)
    setActionOk(null)
    try {
      const target = drafts.find(d => String(d.id) === String(draftId))
      if (target && isGamsatDraft(target)) {
        const message = await decideInQueue(target, 'reject', adminApiPost)
        closePanel()
        setActionOk(message)
        await load({ skipLoading: true })
        onChange?.()
        return
      }
      await rejectDraftQuestion(draftId, profile.id)
      setChecked(prev => {
        const next = new Set(prev)
        next.delete(draftId)
        return next
      })
      closePanel()
      setActionOk('Draft marked as rejected (still in database for audit).')
      bumpDraftListAfterStatusChange(draftId, 'rejected')
      await load({ skipLoading: true })
      onChange?.()
    } catch (e) {
      console.error(e)
      setActionError(e.message || 'Could not reject this draft.')
    } finally {
      setSaving(false)
    }
  }

  const handleBulkApprove = async () => {
    const ids = [...checked]
    const total = ids.length
    if (total === 0) return
    setSaving(true)
    setActionError(null)
    setActionOk(null)
    let failed = 0
    // GAMSAT drafts are approved in the GAMSAT bank's unit review, never in bulk here.
    const gamsat = new Set(drafts.filter(d => isGamsatDraft(d)).map(d => String(d.id)))
    const skipped = ids.filter(id => gamsat.has(String(id))).length
    for (const id of ids.filter(i => !gamsat.has(String(i)))) {
      try {
        await approveDraftQuestion(id, profile.id)
      } catch (e) {
        console.error(e)
        failed += 1
      }
    }
    setChecked(new Set())
    setSaving(false)
    if (failed > 0) {
      setActionError(
        `${failed} of ${total} could not be approved. Open the browser console for details, or check Supabase RLS on the questions table.`
      )
    } else if (skipped) {
      setActionOk(`Published ${total - skipped} question(s). ${skipped} GAMSAT question(s) skipped: approve those in Questions › GAMSAT bank, a unit at a time.`)
    } else {
      setActionOk(`Published ${total} question(s) to the live bank.`)
    }
    await load({ skipLoading: true })
    onChange?.()
  }

  const toggleCheck = (id, e) => {
    e.stopPropagation()
    setChecked(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  const handleSelectAll = () => {
    const allIds = drafts.map(d => d.id)
    const allChecked = allIds.length > 0 && allIds.every(id => checked.has(id))
    if (allChecked) {
      setChecked(new Set())
    } else {
      setChecked(new Set(allIds))
    }
  }

  const allChecked = drafts.length > 0 && drafts.every(d => checked.has(d.id))

  const topicsForSubject = (subject) => getTopicsBySubject(subject)

  const inputStyle = { ...ui.input, width: '100%' }
  const fieldLabel = { ...ui.label, fontSize: 12 }

  // How many stored variants a draft's concept has, or null when unknown.
  const variantsFor = (id) => {
    if (variantCounts === null) return null
    const ct = draftConceptTagMap[id]
    return ct ? (variantCounts[ct] ?? 0) : null
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontFamily: FONT_B }}>
      <style>{`
        .rv-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: start; }
        .rv-layout.has-panel { grid-template-columns: minmax(0, 1fr) 400px; }
        .rv-panel { position: sticky; top: 0; max-height: calc(100vh - 200px); overflow-y: auto; }
        .rv-row:hover { background: var(--t-bgHover); }
        @media (max-width: 1100px) { .rv-layout.has-panel { grid-template-columns: minmax(0, 1fr); } .rv-panel { position: static; max-height: none; } }
      `}</style>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div role="group" aria-label="Show" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {[['pending', 'Waiting'], ['needs_review', 'No clear topic'], ['all', 'All']].map(([s, label]) => (
            <button key={s} type="button" aria-pressed={filterStatus === s} onClick={() => { setFilterStatus(s); setChecked(new Set()) }} style={chip(filterStatus === s)}>{label}</button>
          ))}
        </div>
        {!loading && <span style={{ fontSize: 12.5, color: 'var(--t-textMuted)' }}>{drafts.length} question{drafts.length === 1 ? '' : 's'}</span>}
        <div style={{ display: 'flex', gap: 8, marginLeft: 'auto', flexWrap: 'wrap' }}>
          {drafts.length > 0 && (
            <button type="button" onClick={handleSelectAll} disabled={saving} style={btn('secondary', saving)}>
              {allChecked ? 'Clear selection' : 'Select all'}
            </button>
          )}
          {checked.size > 0 && (
            <button type="button" onClick={handleBulkApprove} disabled={saving} style={btn('primary', saving)}>
              Approve {checked.size}
            </button>
          )}
        </div>
      </div>

      {actionOk && <div role="status" style={note('success')}>{actionOk}</div>}
      {actionError && <div role="alert" style={note('danger')}>{actionError}</div>}

      <div className={`rv-layout${editState ? ' has-panel' : ''}`}>
      {/* Left: the queue */}
      <div style={{ minWidth: 0 }}>
        {loading ? (
          <div style={{ color: 'var(--t-textMuted)', fontSize: 13 }}>Loading…</div>
        ) : drafts.length === 0 ? (
          <div style={ui.empty}>
            {filterStatus === 'pending' ? 'Nothing waiting for review. New questions from Add questions land here.' : 'No questions here.'}
          </div>
        ) : (
          <div style={{ ...ui.card, overflow: 'hidden' }}>
            {drafts.map(draft => {
              const on = selected?.id === draft.id
              const vc = variantsFor(draft.id)
              return (
                <div
                  key={draft.id}
                  className="rv-row"
                  role="button"
                  tabIndex={0}
                  onClick={() => openDraft(draft)}
                  onKeyDown={e => { if (e.key === 'Enter') openDraft(draft) }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '10px 14px', borderBottom: '1px solid var(--t-border)',
                    background: on ? 'var(--t-bgSubtle)' : 'transparent', boxShadow: on ? 'inset 2px 0 0 var(--t-text)' : 'none',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    aria-label="Select for approval"
                    checked={checked.has(draft.id)}
                    onChange={e => toggleCheck(draft.id, e)}
                    onClick={e => e.stopPropagation()}
                    style={{ cursor: 'pointer', flexShrink: 0, accentColor: 'var(--t-text)' }}
                  />
                  <span style={{ fontSize: 12, color: 'var(--t-textMuted)', fontWeight: 700, width: 36, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                    {draft.topic_code || '—'}
                  </span>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: 'var(--t-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <MathText text={draft.question} style={{ whiteSpace: 'nowrap' }} />
                  </span>
                  <span style={{ fontSize: 12, color: 'var(--t-textMuted)', flexShrink: 0 }} title="Difficulty">Level {draft.difficulty ?? '?'}</span>
                  {vc != null && (
                    <span style={{ fontSize: 12, flexShrink: 0, color: vc === 0 ? 'var(--t-danger)' : 'var(--t-textMuted)' }}>
                      {vc} variant{vc !== 1 ? 's' : ''}
                    </span>
                  )}
                  {filterStatus === 'all' && <span style={{ flexShrink: 0 }}><StatusBadge status={draft.status} /></span>}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Right: edit panel */}
      {editState && (
        <div className="rv-panel" style={{ ...ui.card, padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={ui.heading}>Check this question</span>
            <button type="button" onClick={closePanel} aria-label="Close" style={{ background: 'none', border: 'none', color: 'var(--t-textMuted)', cursor: 'pointer', display: 'flex', padding: 2 }}><X size={16} aria-hidden="true" /></button>
          </div>

          {/* Variant count info */}
          {(() => {
            const vc = variantsFor(editState.id)
            if (variantCounts === null) return <div style={ui.hint}>Stored variants: couldn’t load.</div>
            if (vc == null) return null
            return (
              <div style={{ ...ui.hint, color: vc === 0 ? 'var(--t-danger)' : 'var(--t-textMuted)' }}>
                {vc === 0 ? 'No stored variants for this concept yet. Students who miss it won’t get a similar question.' : `${vc} stored variant${vc === 1 ? '' : 's'} for this concept.`}
              </div>
            )
          })()}

          {/* Topic */}
          <div>
            <label htmlFor="rv-topic" style={fieldLabel}>Topic</label>
            <select
              id="rv-topic"
              value={editState.topic_code || ''}
              onChange={e => {
                const t = topicsForSubject(editState.subject).find(x => x.code === e.target.value)
                setEditState(prev => ({ ...prev, topic_code: e.target.value || null, topic: t?.name || prev.topic }))
              }}
              style={inputStyle}
            >
              <option value="">No clear topic</option>
              {topicsForSubject(editState.subject).map(t => (
                <option key={t.code} value={t.code}>{t.code} · {t.name}</option>
              ))}
            </select>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 90px', gap: 10 }}>
            <div>
              <label htmlFor="rv-subtopic" style={fieldLabel}>Subtopic</label>
              <input
                id="rv-subtopic"
                style={inputStyle}
                value={editState.subtopic || ''}
                onChange={e => setEditState(prev => ({ ...prev, subtopic: e.target.value }))}
                placeholder="e.g. Le Chatelier's principle"
              />
            </div>
            <div>
              <label htmlFor="rv-level" style={fieldLabel}>Level (1–5)</label>
              <input
                id="rv-level"
                type="number" min={1} max={5}
                style={inputStyle}
                value={editState.difficulty ?? ''}
                onChange={e => setEditState(prev => ({ ...prev, difficulty: parseInt(e.target.value, 10) || null }))}
              />
            </div>
          </div>

          {/* The stimulus the question belongs to, as students will see it */}
          {editState.passage && (
            <div>
              <span style={fieldLabel}>Stimulus{editState.set_position ? ` · question ${editState.set_position} of its unit` : ''}</span>
              <PassageView passage={editState.passage} theme={theme} position={editState.set_position} />
              {isDrawableFigure(editState.passage.diagram?.figure) && graphEdit?.target !== 'stimulus' && (
                <button type="button" style={{ ...btn('secondary', saving), marginTop: 8 }} disabled={saving}
                  onClick={() => setGraphEdit({ target: 'stimulus', figure: editState.passage.diagram.figure })}>Edit graph</button>
              )}
              {graphEdit?.target === 'stimulus' && (
                <GraphPanel graphEdit={graphEdit} setGraphEdit={setGraphEdit} onApply={applyGraph} saving={saving} theme={theme}
                  applyLabel="Save stimulus graph" />
              )}
            </div>
          )}

          {/* The question's own graph */}
          {isDrawableFigure(editState.diagram?.figure) && (
            <div>
              <span style={fieldLabel}>Graph</span>
              {graphEdit?.target === 'question' ? (
                <GraphPanel graphEdit={graphEdit} setGraphEdit={setGraphEdit} onApply={applyGraph} saving={saving} theme={theme}
                  applyLabel="Use this graph" />
              ) : (
                <>
                  <FigureView figure={editState.diagram.figure} theme={theme} />
                  <button type="button" style={{ ...btn('secondary'), marginTop: 8 }}
                    onClick={() => setGraphEdit({ target: 'question', figure: editState.diagram.figure })}>Edit graph</button>
                </>
              )}
            </div>
          )}

          {/* Re-check the answers against the graphs as they are now */}
          {(isDrawableFigure(editState.passage?.diagram?.figure) || isDrawableFigure(editState.diagram?.figure)) && (
            <div>
              {needsRecheck(changedGraphs, { id: editState.id, passage_id: editState.passage_id || editState.passage?.id }) && (
                <div style={{ ...note('info'), marginBottom: 6 }}>A graph changed. Re-check the answers before approving.</div>
              )}
              <button type="button" style={btn('secondary', !!recheck?.loading || saving)} disabled={!!recheck?.loading || saving} onClick={runRecheck}>
                {recheck?.loading ? 'Re-checking…' : editState.passage ? 'Re-check answers in this unit' : 'Re-check answer'}
              </button>
              {recheck?.error && <div role="alert" style={{ ...note('danger'), marginTop: 6 }}>{recheck.error}</div>}
              {recheck?.results && <RecheckResults results={recheck.results} currentId={editState.id} />}
            </div>
          )}

          {/* Skills the question tests (GAMSAT subjects) */}
          {skillListForSubject(editState.subject) && (
            <div>
              <span style={fieldLabel}>Skills <span style={{ fontWeight: 500, color: 'var(--t-textMuted)' }}>· 1–{MAX_SKILLS} skills</span></span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {skillListForSubject(editState.subject).map(sk => {
                  const on = (editState.skills || []).includes(sk.id)
                  return (
                    <button key={sk.id} type="button" aria-pressed={on} style={chip(on)}
                      onClick={() => setEditState(prev => ({ ...prev, skills: toggleSkill(prev.skills, sk.id) }))}>
                      {sk.name}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* Question */}
          <div>
            <label htmlFor="rv-question" style={fieldLabel}>Question</label>
            <textarea
              id="rv-question"
              rows={4}
              style={{ ...inputStyle, resize: 'vertical' }}
              value={editState.question || ''}
              onChange={e => setEditState(prev => ({ ...prev, question: e.target.value }))}
            />
            {editState.question && (
              <div style={{ marginTop: 6, padding: '8px 10px', borderRadius: 9, background: 'var(--t-bgSubtle)', fontSize: 13.5, color: 'var(--t-text)' }}>
                <MathText text={editState.question} />
              </div>
            )}
          </div>

          {/* Options */}
          <div>
            <span style={fieldLabel}>Options <span style={{ fontWeight: 500, color: 'var(--t-textMuted)' }}>· tick the right one</span></span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {(editState.options || []).map((opt, i) => {
                const right = editState.answer_index === i
                return (
                  <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span style={{ width: 14, fontSize: 12.5, fontWeight: 800, color: 'var(--t-textMuted)' }}>{OPTION_LABELS[i]}</span>
                    <input
                      aria-label={`Option ${OPTION_LABELS[i]}`}
                      style={{ ...inputStyle, borderColor: right ? 'var(--t-success)' : 'var(--t-border)' }}
                      value={opt}
                      onChange={e => setEditState(prev => {
                        const opts = [...prev.options]
                        opts[i] = e.target.value
                        return { ...prev, options: opts }
                      })}
                    />
                    <button
                      type="button"
                      onClick={() => setEditState(prev => ({ ...prev, answer_index: i }))}
                      aria-pressed={right}
                      aria-label={`Option ${OPTION_LABELS[i]} is the right answer`}
                      title="The right answer"
                      style={{
                        flexShrink: 0, width: 32, height: 32, borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center',
                        border: `1px solid ${right ? 'var(--t-success)' : 'var(--t-border)'}`,
                        background: right ? 'var(--t-successBg)' : 'var(--t-bgCard)',
                        color: right ? 'var(--t-success)' : 'var(--t-textFaint)',
                        cursor: 'pointer',
                      }}
                    >
                      <Check size={15} strokeWidth={3} aria-hidden="true" />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Solution */}
          <div>
            <label htmlFor="rv-solution" style={fieldLabel}>Worked solution</label>
            <textarea
              id="rv-solution"
              rows={4}
              style={{ ...inputStyle, resize: 'vertical' }}
              value={editState.solution || ''}
              onChange={e => setEditState(prev => ({ ...prev, solution: e.target.value }))}
            />
          </div>

          {/* Actions */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" onClick={() => handleApprove(editState.id)} disabled={saving} style={btn('primary', saving)}>
              Approve
            </button>
            <button type="button" onClick={handleSave} disabled={saving} style={btn('secondary', saving)}>
              {saving ? 'Saving…' : 'Save changes'}
            </button>
            <button type="button" onClick={() => handleReject(editState.id)} disabled={saving} style={{ ...btn('danger', saving), marginLeft: 'auto' }}>
              Reject
            </button>
          </div>
          <div style={ui.hint}>Approving puts the question in the live bank, where students can get it.</div>
        </div>
      )}
      </div>
    </div>
  )
}
