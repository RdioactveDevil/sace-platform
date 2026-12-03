// Renders a 1080 × 1920 reel (any *.html here exposing render(t) and DURATION) to MP4.
//   node render.cjs 01-comes-back.html out/01-comes-back.mp4
//   node render.cjs all            (every reel into out/)
// Needs Playwright's Chromium and ffmpeg. Fonts load from Google Fonts.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const FPS = 30;

async function renderOne(browser, file, out) {
  const p = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  p.on('pageerror', e => console.log('ERR', file, e.message));
  await p.goto('file://' + path.resolve(__dirname, file), { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  const dur = await p.evaluate(() => window.DURATION);
  const ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
    // Silent track so platforms that dislike video-only uploads accept it; add music in the app.
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-shortest',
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

(async () => {
  const arg = process.argv[2];
  const files = arg === 'all' || !arg ? fs.readdirSync(__dirname).filter(f => /^\d\d-.*\.html$/.test(f)).sort() : [arg];
  const browser = await chromium.launch();
  for (const f of files) {
    const out = arg && arg !== 'all' && process.argv[3] ? process.argv[3] : path.join(__dirname, 'out', f.replace(/\.html$/, '.mp4'));
    await renderOne(browser, f, out);
  }
  await browser.close();
})();
