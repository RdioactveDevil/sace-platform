// Captures real gradefarm. screens for reel 05, signed in as the demo student Mia.
//   MIA_PASSWORD=… node capture/capture.cjs sace|vce
//   node capture/capture.cjs iq            (the public /features Infinite Questions demo)
//
// Writes PNG stills (390 × 844 at 3×) and marks.json into capture/<version>/.
// Every box in marks.json is in CSS pixels of the screenshot it belongs to.
//
// Mia's question list is cut down to the one question in the reel, so the app
// would try to write more questions. Every request that writes anything other
// than the answer and Titan's marking is blocked, and no ad pixel ever loads.
const { chromium } = require('playwright')
const fs = require('fs')
const path = require('path')

const SITE = 'https://www.gradefarm.com.au'
const EMAIL = 'adhyayanverma1234+mia@gmail.com'
const VP = { w: 390, h: 844, dpr: 3 }
const VERSIONS = {
  sace: {
    course: 'SACE Mathematical Methods Stage 2',
    id: 'ai_marked_1794739144770_roc7db',
    check: /Give your answer as an exact value\. \(3 marks\)/,
    answer: /x\s*=\s*4/,
    // Mia's working, one line each. ['k', key] presses a key. (No powers: the maths
    // field ends a one-digit power by itself, so typed powers come out wrong.)
    working: [['t', '2x=3x-4'], ['k', 'Enter'], ['t', 'x=4']],
  },
  vce: {
    course: 'VCE Mathematical Methods Units 1/2',
    id: 'ai_marked_1795424257915_959fr5',
    check: /is a real constant/,
    answer: /a\s*=\s*7\s*\/?\s*3|a=\\frac\{7\}\{3\}|a\s*=\s*73/,
    working: [['t', '3(4)-a=a(4-2)+5'], ['k', 'Enter'], ['t', '12-a=2a+5'], ['k', 'Enter'], ['t', '7=3a'], ['k', 'Enter'], ['t', 'a=7/3']],
  },
}
// Requests that may write: presenting and answering the question, and Titan's marking.
const ALLOWED_WRITES = /\/api\/(marked\/(mark|advice)\b|answers\/|subject-question-counts)/
const PIXELS = /connect\.facebook\.net|facebook\.com\/tr|analytics\.tiktok\.com|tiktok\.com\/api/

const box = r => r && { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }
const union = rs => {
  const x = Math.min(...rs.map(r => r.x)), y = Math.min(...rs.map(r => r.y))
  return { x, y, width: Math.max(...rs.map(r => r.x + r.width)) - x, height: Math.max(...rs.map(r => r.y + r.height)) - y }
}

async function context(browser, onlyId) {
  const ctx = await browser.newContext({ viewport: { width: VP.w, height: VP.h }, deviceScaleFactor: VP.dpr, colorScheme: 'light' })
  await ctx.route(PIXELS, r => r.abort())
  const blocked = []
  await ctx.route(/\/api\//, r => {
    const q = r.request()
    if (q.method() !== 'GET' && !ALLOWED_WRITES.test(q.url())) { blocked.push(`${q.method()} ${q.url()}`); return r.abort() }
    return r.continue()
  })
  if (onlyId) {
    // No other questions: no variants of earlier questions either.
    await ctx.route(/\/rest\/v1\/question_variants_student/, r => r.request().method() === 'GET'
      ? r.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': '*/0' }, body: '[]' }) : r.continue())
    // Ask the database for the one question instead of the whole bank. The bank is
    // fetched in pages; only the first page gets the question, later pages are empty.
    await ctx.route(/\/rest\/v1\/questions_student/, async r => {
      const q = r.request()
      if (q.method() !== 'GET') return r.continue()
      const url = new URL(q.url())
      const headers = { ...q.headers() }
      const range = headers.range || headers.Range
      const first = (!range || /^0-/.test(range)) && !(+url.searchParams.get('offset') > 0)
      if (!first) return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': '*/1' }, body: '[]' })
      url.searchParams.set('id', `eq.${onlyId}`)  // also replaces a held question's id
      return r.continue({ url: url.toString() })
    })
  }
  return { ctx, blocked }
}

async function dismissTour(p) {
  for (let i = 0; i < 8; i++) {
    const b = p.getByRole('button', { name: /^(Got it|Next|Done|Skip)$/ })
    if (!(await b.count())) return
    await b.first().click(); await p.waitForTimeout(400)
  }
}

async function captureQuiz(browser, v, out) {
  const V = VERSIONS[v]
  const password = process.env.MIA_PASSWORD
  if (!password) throw new Error('Set MIA_PASSWORD')
  const { ctx, blocked } = await context(browser, V.id)
  const p = await ctx.newPage()
  p.on('pageerror', e => console.log('pageerror', e.message))
  if (process.env.NETLOG) p.on('request', q => { if (/rest\/v1|\/api\//.test(q.url())) console.log('NET', q.method(), q.url().replace(/^https?:\/\/[^\/]+/, '').slice(0, 160)) })
  const shot = name => p.screenshot({ path: path.join(out, name) })
  const meta = { course: V.course, viewport: VP, stills: {}, marks: [] }
  try { await quizSteps(p, V, v, out, shot, meta, blocked) }
  catch (e) { await shot('fail.png').catch(() => {}); throw e }
  finally { await ctx.close() }
}

async function quizSteps(p, V, v, out, shot, meta, blocked) {
  const password = process.env.MIA_PASSWORD

  // Sign in and open the subject from Mia's home screen (the screen that names the course).
  await p.goto(SITE + '/auth', { waitUntil: 'networkidle' })
  await p.fill('#auth-email', EMAIL); await p.fill('#auth-pass', password)
  await p.getByRole('button', { name: 'Log in', exact: true }).last().click()
  await p.waitForURL(/subject-picker|home|question-bank|quiz/, { timeout: 30000 })
  await p.waitForLoadState('networkidle'); await p.evaluate(() => document.fonts.ready)
  const name = p.getByText(V.course, { exact: true }).first()
  await name.scrollIntoViewIfNeeded()
  const card = p.locator('div').filter({ has: name }).filter({ has: p.getByRole('button', { name: 'Continue' }) }).last()
  meta.courseBox = box(await card.boundingBox())
  await shot('home.png'); meta.stills.home = 'home.png'
  await card.getByRole('button', { name: 'Continue' }).first().click()

  // Question bank: new questions, every topic, start.
  await p.waitForURL(/question-bank|quiz/, { timeout: 30000 })
  await p.waitForTimeout(2500); await dismissTour(p)
  if (p.url().includes('question-bank')) {
    await p.getByRole('button', { name: 'New', exact: true }).click().catch(() => {})
    const all = p.getByRole('button', { name: /All topics/ })
    if (!/✓/.test(await all.innerText())) await all.click()
    await p.getByRole('button', { name: 'Start session' }).click()
  }
  await p.waitForURL(/quiz/, { timeout: 30000 })
  await p.waitForTimeout(4000); await dismissTour(p)
  await p.evaluate(() => document.fonts.ready)
  await p.getByRole('button', { name: 'Mark my answer' }).waitFor({ timeout: 30000 })
  const qCard = p.locator('div').filter({ has: p.locator('.katex').first() }).filter({ has: p.getByRole('button', { name: 'Mark my answer' }) }).last()
  // Stop before answering if the app put any other question on screen.
  const qText = (await qCard.innerText()).replace(/\s+/g, ' ')
  if (!V.check.test(qText)) throw new Error(`Wrong question on screen: ${qText.slice(0, 120)}`)
  meta.questionBox = box(await qCard.boundingBox())
  await shot('question.png'); meta.stills.question = 'question.png'

  // Mia writes her working and has it marked.
  const field = p.locator('[aria-label="Working, line 1 (maths)"]').first()
  await field.click(); await p.waitForTimeout(400)
  for (const [kind, s] of V.working) {
    if (kind === 'k') await p.keyboard.press(s); else await p.keyboard.type(s, { delay: 70 })
    await p.waitForTimeout(120)
  }
  const marked = p.waitForResponse(r => /\/api\/marked\/mark/.test(r.url()), { timeout: 90000 })
  await p.getByRole('button', { name: 'Mark my answer' }).click()
  const markRes = await (await marked).json()
  console.log(v, 'marked', `${markRes.awarded}/${markRes.total}`)
  await p.waitForTimeout(1500)
  await p.evaluate(() => window.scrollTo(0, 0))
  await shot('answer-bare.png'); meta.stills.bare = 'answer-bare.png'

  // Titan's pen marks. They're saved on the question, so this must not write new ones.
  const adviceRes = p.waitForResponse(r => /\/api\/marked\/advice/.test(r.url()), { timeout: 90000 })
  await p.getByRole('button', { name: "Show Titan's pen marks" }).click()
  await shot('annotating.png'); meta.stills.annotating = 'annotating.png'
  const advice = await (await adviceRes).json()
  if (advice.cached !== true) throw new Error(`Advice was not the saved version (cached: ${advice.cached})`)
  const n = advice.advice.notes.length
  await p.waitForFunction(k => document.querySelectorAll('[data-tm-mark]').length >= k && document.querySelectorAll('[data-tm-note]').length >= k, n, { timeout: 30000 })
  await p.evaluate(() => document.fonts.ready)
  await p.waitForTimeout(1500)
  await p.evaluate(() => window.scrollTo(0, 0))
  await p.waitForTimeout(300)

  const measured = await p.evaluate(count => {
    const R = r => ({ x: r.x, y: r.y, width: r.width, height: r.height })
    const out = []
    for (let i = 0; i < count; i++) {
      const m = [...document.querySelectorAll(`[data-tm-mark="${i}"]`)].flatMap(e => [...e.getClientRects()].map(R))
      const nt = document.querySelector(`[data-tm-note="${i}"]`)
      out.push({ mark: m, note: nt ? R(nt.getBoundingClientRect()) : null, text: nt ? nt.textContent : null })
    }
    return out
  }, n)
  advice.advice.notes.forEach((note, i) => {
    const m = measured[i]
    if (!m.note) throw new Error(`Note ${i} wasn't placed on the question`)
    meta.marks.push({ kind: note.mark, note: note.note, mark: box(union(m.mark)), noteBox: box(m.note) })
  })

  // One still per step: marks 1..k showing, the rest hidden (layout unchanged).
  // Keep each mark's own background so it can be put back.
  await p.evaluate(() => document.querySelectorAll('[data-tm-mark]').forEach(e => { e.dataset.orig = e.style.backgroundImage }))
  const restore = k => p.evaluate(k => {
    document.querySelectorAll('[data-tm-mark]').forEach(e => { e.style.backgroundImage = +e.dataset.tmMark < k ? e.dataset.orig : 'none' })
    document.querySelectorAll('[data-tm-note]').forEach(e => { e.style.visibility = +e.dataset.tmNote < k ? '' : 'hidden' })
  }, k)
  await restore(0); await shot('mark-0.png'); meta.stills.clean = 'mark-0.png'
  meta.stills.marks = []
  for (let k = 1; k <= n; k++) { await restore(k); await shot(`mark-${k}.png`); meta.stills.marks.push(`mark-${k}.png`) }

  // The worked solution, scrolled so its last line (the answer) is on screen.
  await p.getByRole('tab', { name: 'Model answer' }).click()
  await p.waitForTimeout(1200)
  const answerBox = await p.evaluate(src => {
    const re = new RegExp(src)
    const panel = document.getElementById('qz-help-panel') || document.body
    const cands = [...panel.querySelectorAll('.katex, p, div, span')].filter(e => re.test((e.textContent || '').replace(/\s+/g, '')) && e.getBoundingClientRect().width > 8 && e.getBoundingClientRect().height > 8)
    const el = cands.sort((a, b) => a.textContent.length - b.textContent.length)[0]
    if (!el) return null
    el.scrollIntoView({ block: 'center' })
    const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }
  }, V.answer.source)
  if (!answerBox) throw new Error('Could not find the answer line in the model answer')
  await p.waitForTimeout(400)
  const settled = await p.evaluate(src => {
    const re = new RegExp(src)
    const panel = document.getElementById('qz-help-panel') || document.body
    const el = [...panel.querySelectorAll('.katex, p, div, span')].filter(e => re.test((e.textContent || '').replace(/\s+/g, '')) && e.getBoundingClientRect().width > 8 && e.getBoundingClientRect().height > 8).sort((a, b) => a.textContent.length - b.textContent.length)[0]
    const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }
  }, V.answer.source)
  meta.answer = box(settled)
  await shot('solution.png'); meta.stills.solution = 'solution.png'

  fs.writeFileSync(path.join(out, 'marks.json'), JSON.stringify(meta, null, 2) + '\n')
  if (blocked.length) console.log(v, 'blocked (expected: the app tried to write more questions):\n  ' + blocked.join('\n  '))
}

async function captureIq(browser, out) {
  const { ctx } = await context(browser, null)
  const p = await ctx.newPage()
  await p.goto(SITE + '/features', { waitUntil: 'networkidle' })
  await p.evaluate(() => document.fonts.ready)
  const panel = p.locator('section, div').filter({ has: p.getByText('Infinite Questions', { exact: true }) }).filter({ has: p.getByRole('button') }).last()
  await panel.scrollIntoViewIfNeeded()
  const status = () => panel.innerText()
  let i = 0, writing = -1, added = -1, until = Infinity
  const grab = async () => { await panel.screenshot({ path: path.join(out, `frame-${String(i).padStart(3, '0')}.png`) }); i++ }
  // Answer, press Next, repeat until a refill starts; record at 10 fps from then on.
  for (let step = 0; step < 12 && writing < 0; step++) {
    const opts = panel.getByRole('button').filter({ hasNotText: /^(Next|Start again|Reset)/ })
    await opts.first().click(); await p.waitForTimeout(500)
    await grab()
    await panel.getByRole('button', { name: /^Next/ }).click()
    for (let f = 0; f < 6; f++) { await p.waitForTimeout(100); await grab(); if (writing < 0 && /Writing 10 more/.test(await status())) { writing = i - 1; break } }
  }
  if (writing < 0) throw new Error('The demo never started writing more questions')
  while (i < until && i < 400) {
    await p.waitForTimeout(100); await grab()
    if (added < 0 && /10 new questions added/.test(await status())) { added = i - 1; until = i + 15 }
  }
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ fps: 10, frames: i, events: { writing, added } }, null, 2) + '\n')
  await ctx.close()
}

async function main() {
  const v = process.argv[2]
  if (!['sace', 'vce', 'iq'].includes(v)) throw new Error('Usage: node capture/capture.cjs sace|vce|iq')
  const out = path.join(__dirname, v)
  fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true })
  const browser = await chromium.launch()
  try { if (v === 'iq') await captureIq(browser, out); else await captureQuiz(browser, v, out) }
  finally { await browser.close() }
  console.log('done', out)
}
main().catch(e => { console.error(e.message); process.exit(1) })
