import { useEffect, useState } from 'react'
import { Copy, Check, Share2, Gift } from 'lucide-react'
import { THEMES } from '../lib/theme'
import { needsParentConsent } from '../lib/parentConsent'
import { getMyReferral } from '../lib/db'
import { referralLink } from '../lib/attribution'
import { storyCardImage, shareOrSave } from '../lib/shareCard'

const FONT_B = "'Plus Jakarta Sans', sans-serif"

/** "Tue 10 Dec" in Adelaide time. */
function shortDate(iso) {
  try {
    return new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso))
  } catch { return '' }
}

/**
 * Progress → "Invite a mate": the student's referral link (copy, share, or as
 * a Story image) and how it's going. A mate who signs up through it and
 * answers 20 questions gets them both a free week (migration
 * 20261203000000_referrals.sql). Not shown to tutors or students under 15.
 */
export default function InviteMatesCard({ theme = 'dark', profile }) {
  const t = THEMES[theme]
  const hidden = !profile || profile.is_tutor || profile.is_admin || needsParentConsent(profile.dob, profile.year_level)
  const [ref, setRef] = useState(null)
  const [copied, setCopied] = useState(false)
  const [note, setNote] = useState('')

  useEffect(() => {
    if (hidden) return
    let cancelled = false
    getMyReferral().then(r => { if (!cancelled) setRef(r) }).catch(() => { if (!cancelled) setRef(null) })
    return () => { cancelled = true }
  }, [hidden, profile?.id])

  if (hidden || !ref?.code) return null
  const link = referralLink(ref.code)
  const boostOn = ref.boost_until && Date.parse(ref.boost_until) > Date.now()
  const firstName = String(profile.display_name || '').trim().split(/\s+/)[0] || ''

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch { setNote(link) }
  }
  const shareLink = async () => {
    const text = 'I use gradefarm. to study. Sign up with my link and we both get a free week:'
    try {
      if (navigator.share) { await navigator.share({ title: 'gradefarm.', text, url: link }); return }
      await copy()
    } catch (e) { if (e?.name !== 'AbortError') copy() }
  }
  const shareStory = async () => {
    try {
      const blob = await storyCardImage({ firstName, code: ref.code })
      if (!blob) throw new Error('no image')
      const how = await shareOrSave(blob, 'gradefarm-invite.png', { title: 'gradefarm.', text: 'Free week on me:', url: link })
      if (how === 'saved') setNote('Saved as a Story-sized image. Post it to your Story.')
    } catch (e) { if (e?.name !== 'AbortError') setNote("Couldn't make the image just now.") }
  }

  const btn = { display: 'inline-flex', alignItems: 'center', gap: 7, minHeight: 38, padding: '0 14px', borderRadius: 10, border: `1px solid ${t.borderMid}`, background: 'transparent', color: t.text, fontFamily: FONT_B, fontSize: 13.5, fontWeight: 700, cursor: 'pointer' }

  return (
    <section aria-labelledby="gf-invite-h" style={{ background: t.bgCard, border: `1px solid ${t.border}`, borderRadius: 12, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, fontFamily: FONT_B, marginTop: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Gift size={17} color={t.accent} aria-hidden="true" />
        <h3 id="gf-invite-h" style={{ margin: 0, fontSize: 14, fontWeight: 800, color: t.text }}>Invite a mate, you both get a free week</h3>
      </div>
      <p style={{ margin: 0, fontSize: 13, color: t.textMuted, lineHeight: 1.55 }}>
        When a mate signs up with your link and answers 20 questions, you both get a week with no daily question limit and as much Titan as you like.
      </p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <code style={{ flex: '1 1 220px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', padding: '9px 12px', borderRadius: 10, background: t.bgHover, color: t.text, fontSize: 13.5 }}>{link.replace('https://www.', '')}</code>
        <button type="button" onClick={copy} style={btn} aria-label="Copy your invite link">
          {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />} {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" onClick={shareLink} style={btn}><Share2 size={15} aria-hidden="true" /> Share</button>
        <button type="button" onClick={shareStory} style={{ ...btn, background: t.accent, borderColor: t.accent, color: '#18181b' }}>Share to Story</button>
      </div>
      <div style={{ fontSize: 12.5, color: t.textMuted }}>
        {ref.joined > 0
          ? `${ref.joined} mate${ref.joined === 1 ? '' : 's'} joined · ${ref.rewarded} free week${ref.rewarded === 1 ? '' : 's'} earned`
          : 'No mates yet.'}
        {boostOn && <> · <strong style={{ color: t.text }}>Free week on until {shortDate(ref.boost_until)}</strong></>}
      </div>
      {note && <div role="status" style={{ fontSize: 12.5, color: t.textMuted, wordBreak: 'break-all' }}>{note}</div>}
    </section>
  )
}
