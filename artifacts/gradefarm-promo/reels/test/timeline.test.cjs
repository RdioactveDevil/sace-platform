// Reel 05: beat-aligned cuts, Titan's marks inside their section, the right words on screen,
// and on-screen text inside the platforms' safe zone.
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('path')
const { chromium } = require('playwright')

const SCENE = 'file://' + path.resolve(__dirname, '..', '05-solve-this.html')
let browser
test.before(async () => { browser = await chromium.launch() })
test.after(async () => { await browser.close() })

async function open(v) {
  const p = await browser.newPage({ viewport: { width: 1080, height: 1920 } })
  const errors = []
  p.on('pageerror', e => errors.push(e.message))
  await p.goto(`${SCENE}?v=${v}`, { waitUntil: 'networkidle' })
  await p.evaluate(() => window.ready && window.ready())
  await p.evaluate(() => document.fonts.ready)
  return { p, errors }
}

// Every visible text box on screen at time t: [{ text, top, bottom, url }].
const textBoxes = (p, t) => p.evaluate(t => {
  window.render(t)
  const seen = el => {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const s = getComputedStyle(e)
      if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity < 0.02) return false
    }
    return true
  }
  const out = []
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.textContent.trim() || !seen(n.parentElement) || n.parentElement.closest('script,style')) continue
    const r = document.createRange(); r.selectNodeContents(n)
    const b = r.getBoundingClientRect()
    if (b.width && b.height) out.push({ text: n.textContent.trim(), top: b.top, bottom: b.bottom, url: !!n.parentElement.closest('[data-url]') })
  }
  return out
}, t)

for (const v of ['sace', 'vce']) {
  test(`${v}: cuts on the beat and Titan's marks between 12.6 s and 19.6 s`, async () => {
    const { p, errors } = await open(v)
    const tl = await p.evaluate(() => window.TIMELINE)
    assert.deepEqual(tl.cuts.map(c => +c.toFixed(3)), [2, 12, 21.333, 26])
    assert.equal(tl.marks.length, v === 'sace' ? 3 : 2)
    for (const m of tl.marks) assert.ok(m.start >= 12.6 && m.end > m.start, JSON.stringify(m))
    assert.ok(tl.marks.at(-1).end <= 19.6)
    assert.equal(await p.evaluate(() => window.DURATION), 30)
    assert.deepEqual(errors, [])
    await p.close()
  })

  test(`${v}: the right words at the right time`, async () => {
    const { p } = await open(v)
    const at = async t => (await textBoxes(p, t)).map(b => b.text).join(' ').replace(/\s+/g, ' ')
    assert.match(await at(1.5), /Can you solve this Methods question\?/)
    const seven = await at(7)
    assert.doesNotMatch(seven, /Can you solve/)
    assert.match(seven, /Comment your answer/)
    assert.doesNotMatch(seven, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, 'no emoji')
    assert.match(await at(16), /Titan's Advice\. Titan, the AI tutor, marks up the question in red pen: what each part is asking and where to start\./)
    assert.match(await at(25), /That's one question\. gradefarm\. never runs out\. When you're down to your last few questions, it writes 10 more automatically, so you never reach the last question\./)
    assert.match(await at(26.9), /A\+ students already study this way\./)
    const end = await at(29.5)
    assert.match(end, /Study like it matters\. Because it does\./)
    assert.match(end, /www\.gradefarm\.com\.au/)
    assert.doesNotMatch(end, /Built for|SACE|VCE/)
    await p.close()
  })

  test(`${v}: text stays inside the safe zone`, async () => {
    const { p } = await open(v)
    for (const t of [1, 1.9, 7, 11.5, 13, 16, 19, 22, 25, 26.9, 28, 29.9]) {
      for (const b of await textBoxes(p, t)) {
        const [lo, hi] = b.url ? [220, 1700] : [220, 1520]
        assert.ok(b.top >= lo && b.bottom <= hi, `t=${t} "${b.text}" at ${Math.round(b.top)}–${Math.round(b.bottom)}`)
      }
    }
    await p.close()
  })
}
