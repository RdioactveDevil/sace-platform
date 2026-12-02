import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { adminApiGet } from '../lib/adminApi'
import { scoreLabel, skillRows, formatDuration, ordinal } from '../lib/mockResults'
import { skillName } from '../lib/gamsatSkills'
import { ui, btn, note, FONT_B } from '../lib/adminUi'
import MathText from './MathText'
import PassageView from './PassageView'
import FigureView, { isDrawableFigure } from './FigureView'

// /mocks/attempts/:attemptId — a sitting's results: estimated section scores,
// the overall score once both sittings are done, results per skill, time used,
// essay feedback, and a review of every submitted question.

const SECTION = { s1: 'Section 1', s2: 'Section 2', s3: 'Section 3' }
const LETTERS = ['A', 'B', 'C', 'D', 'E']

function ScoreTile({ title, value, sub }) {
  return (
    <div style={{ ...ui.card, padding: 14, flex: '1 1 160px' }}>
      <div style={ui.hint}>{title}</div>
      <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--t-text)', margin: '4px 0' }}>{value}</div>
      {sub && <div style={ui.hint}>{sub}</div>}
    </div>
  )
}

export default function MockResults({ theme = 'dark' }) {
  const { attemptId } = useParams()
  const navigate = useNavigate()
  const [r, setR] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try { setR(await adminApiGet(`/api/mocks/attempts/${attemptId}/result`)) } catch (e) { setError(e.message) }
  }, [attemptId])
  useEffect(() => { load() }, [load])
  const passages = useMemo(() => new Map((r?.passages || []).map(p => [p.id, p])), [r])

  if (error) return <div style={{ padding: 24 }}><div role="alert" style={note('danger')}>{error}</div></div>
  if (!r) return <div style={{ padding: 24, ...ui.hint }}>Loading…</div>
  const scores = r.scores || {}
  const essaysPending = r.essays && Object.values(r.essays).some(e => e.pending)
  let lastPassage = null

  return (
    <div style={{ padding: '18px 28px', maxWidth: 1100, margin: '0 auto', fontFamily: FONT_B }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" style={btn('secondary')} onClick={() => navigate('/mocks')}>← GAMSAT mocks</button>
        <button type="button" style={btn('secondary')} onClick={() => navigate('/my-stats')}>See your GAMSAT feedback</button>
      </div>
      <h1 style={{ fontSize: 22, fontWeight: 800, margin: '12px 0 4px', color: 'var(--t-text)' }}>
        {r.attempt.sitting === 'writing' ? 'Writing sitting results' : 'Reasoning sitting results'}{r.retake ? ' (retake)' : ''}
      </h1>
      <p style={{ ...ui.hint, marginTop: 0 }}>{r.label}.{r.retake ? " This retake uses questions you'd already seen, so it isn't compared with other candidates." : ''}</p>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', margin: '14px 0' }}>
        {['s1', 's2', 's3'].filter(k => scores[k]).map(k => (
          <ScoreTile key={k} title={SECTION[k]} value={scoreLabel(scores[k])}
            sub={k === 's2' ? null : `${scores[k].correct} of ${scores[k].total} correct${scores[k].percentile != null ? ` · ${ordinal(scores[k].percentile)} percentile` : ''}`} />
        ))}
        {r.overall?.score != null && <ScoreTile title="Overall (S1 + S2 + 2 × S3) ÷ 4" value={`~${r.overall.rounded}`} sub="Estimated overall score" />}
        {r.overall?.pending && <ScoreTile title="Overall" value="Pending" sub="Waiting on essay marking" />}
        {!r.overall && !r.retake && <ScoreTile title="Overall" value="—" sub="Appears once both sittings are finished" />}
      </div>

      {Object.keys(r.times || {}).length > 0 && (
        <div style={{ ...ui.hint, marginBottom: 14 }}>Time used: {Object.entries(r.times).filter(([k]) => k !== 'break').map(([k, s]) => `${SECTION[k] || 'Writing'} ${formatDuration(s)}`).join(' · ')}</div>
      )}

      {r.skills && Object.keys(r.skills).length > 0 && (
        <section style={{ ...ui.card, padding: 14, marginBottom: 16 }}>
          <div style={{ ...ui.heading, marginBottom: 8 }}>By skill (weakest first)</div>
          {skillRows(r.skills, (id) => skillName(id) || id).map(s => (
            <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '6px 0' }}>
              <span style={{ width: 220, fontSize: 13, color: 'var(--t-text)' }}>{s.name}</span>
              <div aria-hidden="true" style={{ flex: 1, height: 8, background: 'var(--t-bgSubtle)', borderRadius: 4 }}><div style={{ width: `${s.pct}%`, height: 8, borderRadius: 4, background: 'var(--t-text)' }} /></div>
              <span style={{ width: 90, textAlign: 'right', fontSize: 13 }}>{s.correct}/{s.total} · {s.pct}%</span>
            </div>
          ))}
        </section>
      )}

      {r.essays && (
        <section style={{ marginBottom: 16 }}>
          {essaysPending && <div style={note('info')}>Essay marking in progress. Check back in a minute.</div>}
          {['A', 'B'].map(t => {
            const e = r.essays[t]
            return (
              <div key={t} style={{ ...ui.card, padding: 14, marginTop: 10 }}>
                <div style={ui.heading}>Task {t}{typeof e.band === 'number' ? ` · ~${e.band} (AI-marked estimate)` : ''}</div>
                {e.feedback?.overallImpression && <p style={{ color: 'var(--t-text)' }}>{e.feedback.overallImpression}</p>}
                {(e.feedback?.criteriaScores || []).map(c => <div key={c.name} style={{ fontSize: 13, margin: '4px 0' }}><strong>{c.name}</strong> {c.score}/10. {c.comment}</div>)}
                {Array.isArray(e.feedback?.improvements) && e.feedback.improvements.length > 0 && (
                  <ul style={{ fontSize: 13 }}>{e.feedback.improvements.map((x, i) => <li key={i}>{String(x)}</li>)}</ul>
                )}
              </div>
            )
          })}
        </section>
      )}

      {Array.isArray(r.review) && r.review.length > 0 && (
        <section>
          <div style={{ ...ui.heading, margin: '8px 0' }}>Review</div>
          {r.review.map((q, i) => {
            const passage = q.mock_passage_id && q.mock_passage_id !== lastPassage ? passages.get(q.mock_passage_id) : null
            lastPassage = q.mock_passage_id
            return (
              <div key={q.id}>
                {passage && <div style={{ margin: '14px 0 8px' }}><PassageView passage={passage} theme={theme} /></div>}
                <div style={{ ...ui.card, padding: 14, marginBottom: 10, borderLeft: `4px solid ${q.voided ? 'var(--t-border)' : q.correct ? 'var(--t-success)' : 'var(--t-danger)'}` }}>
                  <div style={ui.hint}>{SECTION[q.section]} · question {i + 1}{q.voided ? ' · not counted' : ''}{q.flagged ? ' · flagged' : ''}</div>
                  <div style={{ margin: '6px 0', color: 'var(--t-text)' }}><MathText text={q.question} /></div>
                  {isDrawableFigure(q.diagram?.figure) && <FigureView figure={q.diagram.figure} theme={theme} />}
                  <ol type="A" style={{ margin: '6px 0 6px 18px', padding: 0, fontSize: 13.5 }}>
                    {q.options.map((o, j) => (
                      <li key={j} style={{ fontWeight: j === q.answer_index ? 800 : 400, color: j === q.answer_index ? 'var(--t-success)' : j === q.your_choice ? 'var(--t-danger)' : undefined }}>
                        <MathText text={o} />{j === q.answer_index ? ' ✓' : ''}{j === q.your_choice && j !== q.answer_index ? ' (your answer)' : ''}
                      </li>
                    ))}
                  </ol>
                  {q.your_choice == null && <div style={ui.hint}>Not answered. The answer is {LETTERS[q.answer_index]}.</div>}
                  {q.solution && <div style={{ fontSize: 13, color: 'var(--t-textSub)' }}><MathText text={q.solution} /></div>}
                </div>
              </div>
            )
          })}
        </section>
      )}
    </div>
  )
}
