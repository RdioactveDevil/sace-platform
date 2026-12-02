import SpotCheck from './SpotCheck'
import { useLocation, useNavigate } from 'react-router-dom'
import GamsatBankBoard from './GamsatBankBoard'
import GamsatUnitReview from './GamsatUnitReview'
import ThemeReview from './ThemeReview'
import MockAdmin from './MockAdmin'

const extraTabs = (profile) => [
  { id: 'section2', label: 'GAMSAT Section 2 themes', render: () => <ThemeReview /> },
  { id: 'mocks', label: 'Mock papers', render: () => <MockAdmin profile={profile} /> },
  { id: 'spotcheck', label: 'Spot-check', render: () => <SpotCheck profile={profile} /> },
]
import { btn, FONT_B } from '../lib/adminUi'

// /review: the GAMSAT bank board and unit review, for GAMSAT reviewers (and
// admins). Only GAMSAT subjects appear; everything else stays in Admin.
export default function ReviewScreen({ profile, theme }) {
  const location = useLocation()
  const navigate = useNavigate()
  const reviewing = new URLSearchParams(location.search).get('subject')
  return (
    <div style={{ padding: '18px 28px', maxWidth: 1320, margin: '0 auto', width: '100%', boxSizing: 'border-box', fontFamily: FONT_B }}>
      <h1 style={{ fontSize: 22, fontWeight: 800, margin: '0 0 14px', color: 'var(--t-text)' }}>GAMSAT review</h1>
      {reviewing ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div><button type="button" style={btn('secondary')} onClick={() => navigate('/review')}>← Back to the GAMSAT bank</button></div>
          <GamsatUnitReview subject={reviewing} theme={theme} />
        </div>
      ) : (
        <GamsatBankBoard profile={profile} theme={theme} extraTabs={extraTabs(profile)} onReviewUnits={(subject) => navigate(`/review?subject=${encodeURIComponent(subject)}`)} />
      )}
    </div>
  )
}
