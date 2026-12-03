// Where a visitor came from (ad UTMs, click ids) and who referred them.
//
// The first page a visitor lands on is read once, before the router starts:
// `?utm_source=…` and friends, ad click ids (fbclid, ttclid, gclid), and a
// referral code from `?ref=CODE` or a `/r/CODE` link. It's kept in
// localStorage until they're signed in, then App hands it to the
// record_acquisition() RPC (migration 20261203000000_referrals.sql) once per
// account, which saves it and links the referral.
//
// UTMs are first touch (the ad that first brought them keeps the credit); a
// referral code is kept from the first link too, unless none was saved yet.

const KEY = 'gf-attribution'
const MAX_AGE_DAYS = 30
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'ttclid', 'gclid']

/** A referral code as the database stores it, or null: 4–16 letters and digits, upper case. */
export function cleanRefCode(raw) {
  const code = String(raw || '').trim().toUpperCase()
  return /^[A-Z0-9]{4,16}$/.test(code) ? code : null
}

/**
 * What a landing URL says about where the visitor came from.
 * → { ref, utm: { utm_source, … }, landing } — ref null and utm {} when it says nothing.
 */
export function parseLanding(pathname = '/', search = '') {
  const params = new URLSearchParams(search)
  const utm = {}
  for (const k of UTM_KEYS) {
    const v = params.get(k)
    if (v && v.trim()) utm[k] = v.trim().slice(0, 200)
  }
  const fromPath = /^\/r\/([^/?#]+)/.exec(pathname || '')
  const ref = cleanRefCode(fromPath ? fromPath[1] : params.get('ref'))
  return { ref, utm, landing: String(pathname || '/').slice(0, 200) }
}

/**
 * Merge a new landing into what was saved. UTMs and landing page are first
 * touch; a referral code fills in if there wasn't one. Saved data older than
 * 30 days is dropped first. Returns the record to save, or null for nothing.
 */
export function mergeAttribution(saved, landing, now = Date.now()) {
  const fresh = saved && typeof saved === 'object' && typeof saved.firstSeen === 'number'
    && now - saved.firstSeen < MAX_AGE_DAYS * 86400000
  const prev = fresh ? saved : null
  const hasUtm = Object.keys(landing.utm || {}).length > 0
  if (!prev) {
    if (!landing.ref && !hasUtm) return null
    return { ref: landing.ref || null, utm: landing.utm || {}, landing: landing.landing, firstSeen: now }
  }
  return {
    ...prev,
    ref: prev.ref || landing.ref || null,
    utm: Object.keys(prev.utm || {}).length ? prev.utm : (landing.utm || {}),
  }
}

function read() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null }
}

function write(value) {
  try {
    if (value) localStorage.setItem(KEY, JSON.stringify(value))
    else localStorage.removeItem(KEY)
  } catch {}
}

/** Read the current URL once at startup (main.tsx) and remember anything useful. */
export function captureAttribution(loc = typeof window !== 'undefined' ? window.location : null) {
  if (!loc) return null
  const next = mergeAttribution(read(), parseLanding(loc.pathname, loc.search))
  if (next) write(next)
  return next
}

/** What's waiting to be recorded for the next sign-in, or null. */
export function pendingAttribution(now = Date.now()) {
  const saved = read()
  if (!saved || typeof saved.firstSeen !== 'number' || now - saved.firstSeen >= MAX_AGE_DAYS * 86400000) return null
  return saved
}

/** The referral code from the link they arrived on, if any (for the landing page's banner). */
export function pendingRefCode() {
  return pendingAttribution()?.ref || null
}

export function clearAttribution() { write(null) }

/** Has this account already been through record_acquisition() on this browser? */
export function acquisitionDone(userId) {
  try { return localStorage.getItem(`gf-acq-${userId}`) === '1' } catch { return false }
}

export function markAcquisitionDone(userId) {
  try { localStorage.setItem(`gf-acq-${userId}`, '1') } catch {}
}

/** The link a student shares: https://www.gradefarm.com.au/r/CODE */
export function referralLink(code, origin = 'https://www.gradefarm.com.au') {
  return `${origin}/r/${code}`
}
