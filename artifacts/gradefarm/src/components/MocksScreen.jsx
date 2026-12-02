import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { adminApiGet } from '../lib/adminApi'
import { confirmDialog } from '../lib/dialog'
import { ui, btn, note, FONT_B } from '../lib/adminUi'
import MockSitting from './MockSitting'

// /mocks: the GAMSAT mock papers and where you are in each sitting.
// /mocks/:paperId/:sitting: sit (or resume) one sitting.

const SITTING_LABEL = { writing: 'Writing sitting · Section 2 (65 min)', reasoning: 'Reasoning sitting · Sections 1 and 3 (100 + 150 min, 30 min break)' }

function SittingRow({ mock, sitting, onOpen }) {
  const s = mock.sittings[sitting]
  const action = s.status === 'not_started' ? 'Start' : s.status === 'in_progress' ? 'Resume' : 'Results'
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', padding: '10px 0', borderTop: '1px solid var(--t-border)' }}>
      <div>
        <div style={{ fontWeight: 700, color: 'var(--t-text)' }}>{SITTING_LABEL[sitting]}</div>
        <div style={ui.hint}>{s.status === 'not_started' ? 'Not started' : s.status === 'in_progress' ? 'In progress: the clock is running' : 'Finished'}</div>
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" style={btn(s.status === 'done' ? 'secondary' : 'primary')} onClick={() => onOpen(mock, sitting, s)}>{action}</button>
        {s.status === 'done' && <button type="button" style={btn('secondary')} onClick={() => onOpen(mock, sitting, s, true)}>Retake</button>}
      </div>
    </div>
  )
}

export default function MocksScreen({ theme = 'dark' }) {
  const navigate = useNavigate()
  const { paperId, sitting } = useParams()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try { setData(await adminApiGet('/api/mocks')) } catch (e) { setError(e.message) }
  }, [])
  useEffect(() => { if (!paperId) load() }, [load, paperId])

  if (paperId && sitting) {
    return <MockSitting paperId={paperId} sitting={sitting} retake={new URLSearchParams(window.location.search).get('retake') === '1'} theme={theme}
      onDone={(attemptId) => navigate(attemptId ? `/mocks/attempts/${attemptId}` : '/mocks', { replace: true })} onExit={() => navigate('/mocks')}
      onRetakeStarted={() => navigate(`/mocks/${paperId}/${sitting}`, { replace: true })} />
  }

  const open = async (mock, which, s, retake = false) => {
    if (s.status === 'done' && !retake) { navigate(`/mocks/attempts/${s.attemptId}`); return }
    if (s.status === 'not_started' || retake) {
      const msg = retake
        ? "A retake uses the same questions you've already seen, so its score isn't counted against other candidates. Start the retake?"
        : `${mock.name} ${which === 'writing' ? 'Writing' : 'Reasoning'} sitting runs to the real GAMSAT timing and the clock can't be paused. Start now?`
      if (!(await confirmDialog(msg, { title: retake ? 'Retake this sitting?' : 'Start the sitting?', confirm: 'Start' }))) return
    }
    navigate(`/mocks/${mock.id}/${which}${retake ? '?retake=1' : ''}`)
  }

  return (
    <div style={{ padding: '18px 28px', maxWidth: 960, margin: '0 auto', fontFamily: FONT_B }}>
      <h1 style={{ fontSize: 22, fontWeight: 800, margin: '0 0 6px', color: 'var(--t-text)' }}>GAMSAT mocks</h1>
      <p style={{ ...ui.hint, marginTop: 0 }}>Full papers sat like test day. Scores are estimates, not official ACER results. Sit the Writing sitting first, as on test day, then the Reasoning sitting.</p>
      {error && <div role="alert" style={note('danger')}>{error}</div>}
      {!data && !error && <div style={ui.hint}>Loading…</div>}
      {data && !data.eligible && <div style={ui.empty}>Mocks need access to both GAMSAT Section 1 and Section 3.</div>}
      {data?.eligible && !data.mocks.length && <div style={ui.empty}>No mocks are available yet.</div>}
      {data?.mocks?.map(m => (
        <section key={m.id} style={{ ...ui.card, padding: 16, marginBottom: 14 }}>
          <div style={{ ...ui.heading, marginBottom: 6 }}>{m.name}</div>
          <SittingRow mock={m} sitting="writing" onOpen={open} />
          <SittingRow mock={m} sitting="reasoning" onOpen={open} />
        </section>
      ))}
    </div>
  )
}
