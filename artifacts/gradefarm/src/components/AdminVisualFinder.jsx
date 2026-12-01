import { useMemo, useState } from 'react'
import { adminApiPost } from '../lib/adminApi'
import { ui, chip, btn, note } from '../lib/adminUi'
import { licenceLabel, subtopicChoices, runFindTen, FIND_TEN } from '../lib/visualFinder'

const KINDS = [
  { id: 'cartoon', label: 'Cartoon' },
  { id: 'poster', label: 'Poster' },
  { id: 'artwork', label: 'Artwork' },
  { id: 'photo', label: 'Photo' },
]

/**
 * Admin → a GAMSAT subject → Visual finder. Searches public-domain
 * collections for images (screened by Claude on the server), and turns the
 * ones you pick into Section 1 units in the review queue.
 */
export default function AdminVisualFinder({ curriculumId, topics }) {
  const choices = useMemo(() => subtopicChoices(topics), [topics])
  const [kind, setKind] = useState('cartoon')
  const [theme, setTheme] = useState('')
  const [subtopicId, setSubtopicId] = useState('')
  const [busy, setBusy] = useState('')           // '' | 'search' | 'find'
  const [candidates, setCandidates] = useState([])
  const [skipped, setSkipped] = useState([])
  const [status, setStatus] = useState({})       // sourceUrl -> { state: 'working' | 'done' | 'failed', text }
  const [message, setMessage] = useState(null)   // { tone, text }
  const target = subtopicId || choices[0]?.id || ''

  const search = (limit) => adminApiPost('/api/admin/visual-stimuli/search', { kind, theme, limit })
  const use = (c) => adminApiPost('/api/admin/visual-stimuli/use', {
    candidate: c, verdict: c.verdict, curriculumId, subtopicId: target,
  })

  const onSearch = async () => {
    setBusy('search'); setMessage(null); setStatus({})
    try {
      const r = await search(12)
      setCandidates(r.candidates || []); setSkipped(r.skipped || [])
      if (!r.candidates?.length) setMessage({ tone: 'info', text: 'Nothing usable came back. Try another kind or theme.' })
    } catch (e) {
      setMessage({ tone: 'danger', text: e.message })
    }
    setBusy('')
  }

  const onUse = async (c) => {
    setStatus(s => ({ ...s, [c.sourceUrl]: { state: 'working', text: 'Writing questions…' } }))
    try {
      const r = await use(c)
      setStatus(s => ({ ...s, [c.sourceUrl]: r.ok
        ? { state: 'done', text: `Added ${r.questions} question${r.questions === 1 ? '' : 's'} to the review queue` }
        : { state: 'failed', text: r.reason } }))
    } catch (e) {
      setStatus(s => ({ ...s, [c.sourceUrl]: { state: 'failed', text: e.message } }))
    }
  }

  const onFindTen = async () => {
    setBusy('find'); setCandidates([]); setSkipped([]); setStatus({})
    setMessage({ tone: 'info', text: 'Searching and screening images…' })
    try {
      const r = await runFindTen({
        search: () => search(30),
        use,
        onProgress: ({ tried, added }) => setMessage({ tone: 'info', text: `Writing units: ${added} of ${FIND_TEN} added (${tried} images tried)…` }),
      })
      setSkipped(r.skipped)
      setMessage({ tone: r.added ? 'success' : 'info', text: `Added ${r.added} unit${r.added === 1 ? '' : 's'} (${r.questions} questions) to the review queue · skipped ${r.skipped.length}` })
    } catch (e) {
      setMessage({ tone: 'danger', text: e.message })
    }
    setBusy('')
  }

  if (!choices.length) {
    return <div style={ui.empty}>Add a topic and subtopic for visual stimuli first (for example Visual › Cartoons), then come back here.</div>
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ ...ui.card, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={ui.heading}>Find public-domain images</div>
        <div style={ui.hint}>
          Searches the Library of Congress, Wikimedia Commons and the Art Institute of Chicago. Only public-domain,
          CC0 and no-known-restriction images are shown, after Claude screens out caricature, gore and illegible images.
          Each image you use becomes a unit of 1–4 questions in the review queue, with its credit under the image.
        </div>
        <div>
          <span style={ui.label}>Kind</span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {KINDS.map(k => <button key={k.id} type="button" style={chip(kind === k.id, !!busy)} disabled={!!busy} onClick={() => setKind(k.id)}>{k.label}</button>)}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <label style={{ flex: '1 1 200px' }}>
            <span style={ui.label}>Theme (optional)</span>
            <input style={{ ...ui.input, width: '100%' }} value={theme} maxLength={80} placeholder="e.g. progress, work, war" onChange={e => setTheme(e.target.value)} />
          </label>
          <label style={{ flex: '1 1 240px' }}>
            <span style={ui.label}>Add units to</span>
            <select style={{ ...ui.input, width: '100%' }} value={target} onChange={e => setSubtopicId(e.target.value)}>
              {choices.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={btn('secondary', !!busy)} disabled={!!busy} onClick={onSearch}>{busy === 'search' ? 'Searching…' : 'Search'}</button>
          <button type="button" style={btn('primary', !!busy)} disabled={!!busy} onClick={onFindTen}>{busy === 'find' ? 'Working…' : `Find ${FIND_TEN}`}</button>
        </div>
        {message && <div style={note(message.tone)} role="status">{message.text}</div>}
      </div>

      {candidates.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
          {candidates.map(c => {
            const s = status[c.sourceUrl]
            return (
              <div key={c.sourceUrl} style={{ ...ui.card, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <a href={c.sourceUrl} target="_blank" rel="noreferrer">
                  <img src={c.thumbUrl} alt={c.verdict?.alt_text || c.title} style={{ width: '100%', height: 160, objectFit: 'contain', background: 'var(--t-bgSubtle)', borderRadius: 8 }} />
                </a>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--t-text)' }}>{c.title}</div>
                <div style={ui.hint}>{[c.creator, c.date].filter(Boolean).join(' · ')}</div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: 'var(--t-successBg)', color: 'var(--t-success)' }}>{licenceLabel(c.licence)}</span>
                  <span style={ui.hint}>{c.verdict?.reason}</span>
                </div>
                {s && <div style={note(s.state === 'done' ? 'success' : s.state === 'failed' ? 'danger' : 'info')}>{s.text}</div>}
                <button type="button" style={btn('secondary', !!busy || s?.state === 'working' || s?.state === 'done')}
                  disabled={!!busy || s?.state === 'working' || s?.state === 'done'} onClick={() => onUse(c)}>
                  {s?.state === 'done' ? 'Used' : 'Use'}
                </button>
              </div>
            )
          })}
        </div>
      )}

      {skipped.length > 0 && (
        <details style={{ ...ui.card, padding: 12 }}>
          <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 700, color: 'var(--t-textSub)' }}>Passed over ({skipped.length})</summary>
          <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
            {skipped.map((s, i) => (
              <li key={`${s.sourceUrl}-${i}`} style={{ fontSize: 12.5, color: 'var(--t-textMuted)', marginBottom: 4 }}>
                <a href={s.sourceUrl} target="_blank" rel="noreferrer" style={{ color: 'var(--t-textSub)' }}>{s.title || s.sourceUrl}</a> — {s.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
