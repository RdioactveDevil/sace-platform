// A 1080 × 1920 image for Instagram / TikTok / Snapchat Stories: the student's
// first name and rank (or just an invite), their referral code and link.
// Nothing else about them goes on it.

const W = 1080
const H = 1920
const GOLD = '#e2b54c'
const INK = '#0f0f12'
const FONT = "'Plus Jakarta Sans', 'Segoe UI', sans-serif"

/** The words on a card. Pure, so it can be tested without a canvas. */
export function storyCardText({ rankName = '', firstName = '', code = '' } = {}) {
  const who = String(firstName || '').trim().split(/\s+/)[0].slice(0, 18)
  const headline = rankName
    ? (who ? `${who} just hit ${rankName}` : `Just hit ${rankName}`)
    : 'Study with me'
  return {
    kicker: rankName ? 'RANK UP' : 'FREE WEEK',
    headline,
    rank: rankName || '',
    pitch: ['The study app that keeps asking', "what you got wrong until you don't."],
    offer: code ? 'Use my link and we both get a free week' : 'Start free at gradefarm.com.au',
    link: code ? `gradefarm.com.au/r/${code}` : '',
    code: code || '',
  }
}

/** Break `text` into lines that fit `maxWidth` at the context's current font. */
function wrap(c, text, maxWidth) {
  const words = String(text).split(/\s+/)
  const lines = []
  let line = ''
  for (const w of words) {
    const tryLine = line ? `${line} ${w}` : w
    if (c.measureText(tryLine).width > maxWidth && line) { lines.push(line); line = w } else line = tryLine
  }
  if (line) lines.push(line)
  return lines
}

function roundRect(c, x, y, w, h, r) {
  c.beginPath()
  c.moveTo(x + r, y)
  c.arcTo(x + w, y, x + w, y + h, r)
  c.arcTo(x + w, y + h, x, y + h, r)
  c.arcTo(x, y + h, x, y, r)
  c.arcTo(x, y, x + w, y, r)
  c.closePath()
}

/**
 * Draw the card and resolve to a PNG blob.
 * `metal`: the rank's [light, dark] colours (RankUpModal's METALS), or none for an invite card.
 */
export async function storyCardImage({ rankName = '', firstName = '', code = '', metal = null } = {}) {
  try { await document.fonts?.load?.(`800 80px ${FONT}`) } catch (_) {}
  const text = storyCardText({ rankName, firstName, code })
  const [light, dark] = metal || ['#fde68a', '#b7791f']
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const c = canvas.getContext('2d')

  // Background: near-black with a warm glow behind the medal and a field of "squares" turning gold.
  c.fillStyle = INK
  c.fillRect(0, 0, W, H)
  const glow = c.createRadialGradient(W / 2, 720, 40, W / 2, 720, 760)
  glow.addColorStop(0, 'rgba(226,181,76,0.34)')
  glow.addColorStop(1, 'rgba(226,181,76,0)')
  c.fillStyle = glow
  c.fillRect(0, 0, W, H)
  const cell = 54
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 18; col++) {
      const x = 32 + col * (cell + 4) + ((row % 2) * 6)
      const y = H - 290 + row * (cell + 4)
      if (x > W) continue
      const gold = (col * 7 + row * 3) % 5 < 2 + Math.floor(row / 2)
      c.fillStyle = gold ? `rgba(226,181,76,${0.18 + row * 0.08})` : 'rgba(255,255,255,0.05)'
      roundRect(c, x, y, cell, cell, 10)
      c.fill()
    }
  }
  const fade = c.createLinearGradient(0, H - 300, 0, H - 60)
  fade.addColorStop(0, INK)
  fade.addColorStop(1, 'rgba(15,15,18,0)')
  c.fillStyle = fade
  c.fillRect(0, H - 300, W, 240)

  c.textAlign = 'center'
  c.textBaseline = 'alphabetic'

  // Wordmark
  c.fillStyle = '#ececef'
  c.font = `800 64px ${FONT}`
  c.fillText('gradefarm.', W / 2, 200)

  // Kicker
  c.fillStyle = GOLD
  c.font = `800 34px ${FONT}`
  if ('letterSpacing' in c) c.letterSpacing = '8px'
  c.fillText(text.kicker, W / 2, 330)
  if ('letterSpacing' in c) c.letterSpacing = '0px'

  // Medal
  const cx = W / 2, cy = 680, R = 230
  const ring = c.createLinearGradient(cx - R, cy - R, cx + R, cy + R)
  ring.addColorStop(0, light); ring.addColorStop(0.5, dark); ring.addColorStop(1, light)
  c.fillStyle = ring
  c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fill()
  const face = c.createLinearGradient(cx, cy - R, cx, cy + R)
  face.addColorStop(0, '#ffffff'); face.addColorStop(1, light)
  c.fillStyle = face
  c.beginPath(); c.arc(cx, cy, R * 0.8, 0, Math.PI * 2); c.fill()
  c.fillStyle = dark
  c.font = `800 220px ${FONT}`
  c.textBaseline = 'middle'
  c.fillText(text.rank ? '★' : '✦', cx, cy + 8)
  c.textBaseline = 'alphabetic'

  // Headline
  c.fillStyle = '#ffffff'
  c.font = `800 92px ${FONT}`
  const lines = wrap(c, text.headline, W - 160)
  let y = 1060
  for (const l of lines.slice(0, 2)) { c.fillText(l, W / 2, y); y += 108 }

  // Pitch
  c.fillStyle = '#a1a1aa'
  c.font = `600 44px ${FONT}`
  y += 20
  for (const l of text.pitch) { c.fillText(l, W / 2, y); y += 62 }

  // Offer pill
  const pillY = Math.max(y + 40, 1360)
  c.font = `700 40px ${FONT}`
  const offerW = Math.min(W - 120, c.measureText(text.offer).width + 96)
  c.fillStyle = 'rgba(226,181,76,0.14)'
  roundRect(c, (W - offerW) / 2, pillY, offerW, 92, 46)
  c.fill()
  c.strokeStyle = GOLD
  c.lineWidth = 3
  c.stroke()
  c.fillStyle = GOLD
  c.textBaseline = 'middle'
  c.fillText(text.offer, W / 2, pillY + 47)
  c.textBaseline = 'alphabetic'

  if (text.link) {
    c.fillStyle = '#ffffff'
    c.font = `800 54px ${FONT}`
    c.fillText(text.link, W / 2, pillY + 180)
  }

  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
}

/**
 * Share the image (phone share sheet: Instagram, TikTok, Snapchat…) or, where
 * a browser can't share files, download it. Resolves to 'shared' | 'saved'.
 * Throws AbortError if the student closes the share sheet.
 */
export async function shareOrSave(blob, fileName, { title = 'gradefarm.', text = '', url = '' } = {}) {
  const file = new File([blob], fileName, { type: 'image/png' })
  if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title, text: [text, url].filter(Boolean).join(' ') })
    return 'shared'
  }
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
  return 'saved'
}
