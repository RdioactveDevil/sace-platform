// Renders a 1080 × 1920 reel (any *.html here exposing render(t) and DURATION) to MP4.
//   node render.cjs 01-comes-back.html out/01-comes-back.mp4
//   node render.cjs all            (every reel into out/)
//   node render.cjs "05-solve-this.html?v=vce" out/05-vce.mp4 --music out/beat-05.wav
// Needs Playwright's Chromium and ffmpeg. Fonts load from Google Fonts.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const FPS = 30;

// argv after the script name → { scene, query, out, music }
function parseArgs(argv) {
  const rest = [...argv];
  let music = null;
  const m = rest.indexOf('--music');
  if (m >= 0) { music = rest[m + 1] || null; rest.splice(m, 2); }
  const [target = 'all', out = null] = rest;
  const q = target.indexOf('?');
  return { scene: q >= 0 ? target.slice(0, q) : target, query: q >= 0 ? target.slice(q + 1) : '', out, music };
}

async function renderOne(browser, file, out, query = '', music = null) {
  const p = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  p.on('pageerror', e => console.log('ERR', file, e.message));
  await p.goto('file://' + path.resolve(__dirname, file) + (query ? '?' + query : ''), { waitUntil: 'networkidle' });
  if (await p.evaluate(() => typeof window.ready === 'function')) await p.evaluate(() => window.ready());
  await p.evaluate(() => document.fonts.ready);
  const dur = await p.evaluate(() => window.DURATION);
  const ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
    // Music if given; otherwise a silent track so platforms that dislike video-only uploads accept it.
    ...(music ? ['-i', path.resolve(music)] : ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo']), '-shortest',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', out]);
  ff.stderr.on('data', d => process.stderr.write(d));
  const n = Math.round(dur * FPS);
  for (let i = 0; i < n; i++) {
    await p.evaluate(t => window.render(t), i / FPS);
    const buf = await p.screenshot({ type: 'jpeg', quality: 92 });
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  await new Promise(r => ff.on('close', r));
  await p.close();
  console.log('done', out, `${dur}s`);
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const one = a.scene !== 'all';
  const files = one ? [a.scene] : fs.readdirSync(__dirname).filter(f => /^\d\d-.*\.html$/.test(f)).sort();
  const browser = await chromium.launch();
  for (const f of files) {
    const out = one && a.out ? a.out : path.join(__dirname, 'out', f.replace(/\.html$/, '.mp4'));
    await renderOne(browser, f, out, one ? a.query : '', one ? a.music : null);
  }
  await browser.close();
}

module.exports = { parseArgs };
if (require.main === module) main();
