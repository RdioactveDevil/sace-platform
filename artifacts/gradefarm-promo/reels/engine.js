// Timing helpers shared by the reels. Each reel defines render(t) for t in seconds.
const $ = (id) => document.getElementById(id)
const cl = (x) => Math.max(0, Math.min(1, x))
const seg = (t, a, b) => cl((t - a) / (b - a))
const ease = (x) => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
const out = (x) => 1 - Math.pow(1 - x, 3)
const lerp = (a, b, x) => a + (b - a) * x
// Visible between a and d, fading in over a→b and out over c→d.
const vis = (t, a, b, c, d) => t < a || t > d ? 0 : t < b ? ease(seg(t, a, b)) : t > c ? 1 - ease(seg(t, c, d)) : 1
function show(el, o, dy = 0, sc = 1) { el.style.opacity = o; el.style.transform = `translateY(${(1 - o) * dy}px) scale(${sc})`; el.style.visibility = o > 0.001 ? 'visible' : 'hidden' }
// Words appear one at a time, like auto-captions. `html` may contain <em>…</em> (one word each).
function words(el, html, t, a, perWord = 0.09) {
  if (el.dataset.src !== html) {
    el.dataset.src = html
    el.innerHTML = html.replace(/(<em>[^<]*<\/em>[^\s<]*|<small>.*?<\/small>|[^\s<]+)/g, (w) => w.startsWith('<small>') ? w : `<span class="w">${w}</span>`)
  }
  ;[...el.querySelectorAll('.w')].forEach((w, i) => { const o = ease(seg(t, a + i * perWord, a + i * perWord + 0.18)); w.style.opacity = o; w.style.display = 'inline-block'; w.style.transform = `translateY(${(1 - o) * 18}px)`; w.style.marginRight = '0.22em' })
  const sm = el.querySelector('small'); if (sm) sm.style.opacity = ease(seg(t, a + el.querySelectorAll('.w').length * perWord + 0.2, a + el.querySelectorAll('.w').length * perWord + 0.6))
}
function typeText(el, text, t, a, cps = 38) { const n = Math.max(0, Math.floor((t - a) * cps)); el.textContent = text.slice(0, n) }
// Standard end card: <div class="ab end" id="end"> … </div>
function endCard(t, a) { show($('end'), vis(t, a, a + 0.8, 999, 1000), 40) }
