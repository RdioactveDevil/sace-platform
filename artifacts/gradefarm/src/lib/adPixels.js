// Meta (Facebook/Instagram) and TikTok ad pixels, so paid ads can be measured
// and optimised for sign-ups rather than clicks.
//
// Off unless VITE_META_PIXEL_ID / VITE_TIKTOK_PIXEL_ID are set at build time.
// Off for browsers that send Global Privacy Control or Do Not Track.
// Page views are only sent from the public marketing pages, for visitors who
// aren't signed in: nothing a student does inside the app is sent. A handful
// of conversions (sign-up, readiness-check lead, subscription) are sent with
// no personal details: no name, email, age or answers.

function readEnv(key) {
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env) return import.meta.env[key]
  } catch (_) {}
  return undefined
}

/** Public pages a page view may be sent from (signed-out visitors only). */
const MARKETING_PATHS = ['/', '/home', '/features', '/pricing', '/year-6', '/readiness-check', '/auth', '/auth/tutor']

export function isMarketingPath(pathname) {
  const p = String(pathname || '/').replace(/\/+$/, '') || '/'
  return MARKETING_PATHS.includes(p) || /^\/r\/[^/]+$/.test(p)
}

/** The browser asked not to be tracked. */
export function optedOut(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!nav) return true
  return nav.globalPrivacyControl === true || nav.doNotTrack === '1' || nav.doNotTrack === 'yes'
}

/**
 * Our conversion names → each platform's standard event.
 * signup    – a new account (any kind: student, parent, tutor)
 * lead      – a parent finished the free readiness check
 * subscribe – a student or parent started a paid plan
 */
export const CONVERSIONS = {
  signup:    { meta: 'CompleteRegistration', tiktok: 'CompleteRegistration' },
  lead:      { meta: 'Lead',                 tiktok: 'SubmitForm' },
  subscribe: { meta: 'Subscribe',            tiktok: 'Subscribe' },
}

/** Only these parameters are ever sent with a conversion. */
export function conversionParams(params = {}) {
  const out = {}
  if (typeof params.value === 'number' && isFinite(params.value)) { out.value = params.value; out.currency = 'AUD' }
  if (typeof params.contentName === 'string' && params.contentName) out.content_name = params.contentName.slice(0, 60)
  return out
}

let loaded = { meta: false, tiktok: false }

function ids() {
  return { meta: readEnv('VITE_META_PIXEL_ID') || '', tiktok: readEnv('VITE_TIKTOK_PIXEL_ID') || '' }
}

function loadMeta(id) {
  if (loaded.meta || !id) return
  loaded.meta = true
  /* eslint-disable */
  !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
  /* eslint-enable */
  window.fbq('init', id)
}

function loadTikTok(id) {
  if (loaded.tiktok || !id) return
  loaded.tiktok = true
  const w = window
  w.TiktokAnalyticsObject = 'ttq'
  const ttq = (w.ttq = w.ttq || [])
  ttq.methods = ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once', 'ready', 'alias', 'group', 'enableCookie', 'disableCookie', 'holdConsent', 'revokeConsent', 'grantConsent']
  ttq.setAndDefer = (t, e) => { t[e] = function () { t.push([e].concat(Array.prototype.slice.call(arguments, 0))) } }
  for (const m of ttq.methods) ttq.setAndDefer(ttq, m)
  ttq.instance = (t) => { const e = ttq._i[t] || []; for (const m of ttq.methods) ttq.setAndDefer(e, m); return e }
  ttq.load = (e, n) => {
    const r = 'https://analytics.tiktok.com/i18n/pixel/events.js'
    ttq._i = ttq._i || {}; ttq._i[e] = []; ttq._i[e]._u = r
    ttq._t = ttq._t || {}; ttq._t[e] = +new Date()
    ttq._o = ttq._o || {}; ttq._o[e] = n || {}
    const o = document.createElement('script')
    o.type = 'text/javascript'; o.async = true; o.src = `${r}?sdkid=${e}&lib=ttq`
    const a = document.getElementsByTagName('script')[0]
    a.parentNode.insertBefore(o, a)
  }
  ttq.load(id)
}

function ensureLoaded() {
  if (typeof window === 'undefined' || optedOut()) return false
  const { meta, tiktok } = ids()
  if (!meta && !tiktok) return false
  try { loadMeta(meta) } catch (_) {}
  try { loadTikTok(tiktok) } catch (_) {}
  return true
}

/** A page view, sent only for signed-out visitors on a marketing page. */
export function pixelPageView(pathname, signedIn) {
  if (signedIn || !isMarketingPath(pathname)) return
  if (!ensureLoaded()) return
  try { if (window.fbq) window.fbq('track', 'PageView') } catch (_) {}
  try { if (window.ttq) window.ttq.page() } catch (_) {}
}

/** One conversion (see CONVERSIONS), with no personal details. */
export function pixelConversion(name, params = {}) {
  const ev = CONVERSIONS[name]
  if (!ev || !ensureLoaded()) return
  const p = conversionParams(params)
  try { if (window.fbq) window.fbq('track', ev.meta, p) } catch (_) {}
  try { if (window.ttq) window.ttq.track(ev.tiktok, p) } catch (_) {}
}
