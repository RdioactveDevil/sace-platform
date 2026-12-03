# Reel 1 "Can you solve this Methods question?" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two 30-second 9:16 MP4s, one SACE and one VCE, built from real gradefarm. screens with Titan's real pen marks, on a 90 BPM beat.

**Architecture:**
- **Capture:** Playwright, signed in as the demo student Mia, captures stills and mark positions from the live site.
- **Compose:** an HTML scene (`render(t)`) composes those stills with a keyframed camera, captions and an end card.
- **Render:** the existing `render.cjs` turns the scene into frames and pipes them into ffmpeg. A generated beat is mixed in.

**Tech Stack:** Node 24, Playwright (pre-installed Chromium), ffmpeg, Python 3 + numpy (beat), Supabase (one-off SQL).

**Spec:** `docs/superpowers/specs/2026-12-03-reel-solve-this-methods-design.md`

## Global Constraints

- The output is 1080×1920 at 30 fps, H.264 yuv420p with faststart, `DURATION = 30`.
- 90 BPM, so one beat is 0.6667 s. Every cut falls on a beat: 2.0, 12.0, 21.333 and 26.0 s.
- The hook is exactly **"Can you solve this Methods question?"** in both versions. It has no year and no SACE or VCE.
- The countdown line is exactly **"Comment your answer"**, with no emoji.
- The Titan caption is exactly: **"Titan's Advice."** Titan, the AI tutor, marks up the question in red pen: what each part is asking and where to start.
- The question-bank caption is exactly: **"That's one question. gradefarm. never runs out."** When you're down to your last few questions, it writes 10 more automatically, so you never reach the last question.
- The end card reads, in order: **"A+ students already study this way."** → logo (navy "grade", gold "farm.", no box) → **"Study like it matters. Because it does."** → `www.gradefarm.com.au` plain, with no box and no "Built for…".
- Background is light `#f8f9ff` with soft gold glows. There are no navy backgrounds or boxes, and no parents or tutors.
- Text stays inside the safe zone, y 220–1520 px.
- SACE uses question `ai_marked_1794739144770_roc7db` (answer x = 4). VCE uses question `ai_marked_1795424257915_959fr5` (answer a = 7/3).
- Demo account:
  - Email `adhyayanverma1234+mia@gmail.com`, first name Mia, Year 12, born 2008, so she is not under 15.
  - `hide_from_leaderboard = true`.
- Nothing goes into the repo that holds Mia's password. It is kept in the scratchpad only.

## Review Focus

1. **The generation endpoints are reached during capture.** The question pool is filtered to one question, so the app tries to write more for real. These requests must be aborted. Task 3 asserts that no request to any `/api/` path outside the allowlist completes.
2. **Saved advice might not be used.** If `/api/marked/advice` returns `cached: false`, Titan wrote new marks that differ from the spec. Task 3 fails if it does.
3. **Mark positions shift after fonts or KaTeX load.** The camera would point at the wrong place. Task 3 waits for `document.fonts.ready`, then for the KaTeX nodes, and only then measures.
4. **The VCE notes are shorter.** VCE has 2 marks, not 3, so the Titan section has leftover time. Task 4 spreads the section from the mark count, and its test checks the last mark finishes by 19.6 s in both versions.
5. **Music drifts from the picture.** Task 5 checks the beat file's length is exactly 30.000 s and that the whoosh peaks land within ±1 frame of each cut.

---

### Task 1: Move the beat and renderer into the reels folder

**Files:**
- Create: `artifacts/gradefarm-promo/reels/beat.py`, copied from the scratchpad `spike-c/beat.py`
- Modify: `artifacts/gradefarm-promo/reels/render.cjs`
- Test: `artifacts/gradefarm-promo/reels/test/render-args.test.cjs`

**Interfaces:**
- Produces:
  - `python3 beat.py <out.wav> <dur> <cuts-comma-list> <bpm>` writes a 44.1 kHz stereo WAV of exactly `dur` seconds.
  - `node render.cjs <scene.html[?query]> <out.mp4> [--music <wav>]` renders the scene. It loads `scene.html?query` and muxes the WAV in as AAC, or a silent track when no WAV is given.
  - `parseArgs(argv) -> { scene: string, query: string, out: string, music: string|null }` is exported from `render.cjs`.

- [ ] **Step 1: Write the failing test.** Use `node:test`:
  - `parseArgs(['05-solve-this.html?v=vce', 'out/x.mp4', '--music', 'b.wav'])` deep-equals `{scene:'05-solve-this.html', query:'v=vce', out:'out/x.mp4', music:'b.wav'}`.
  - With no `--music`, `music === null`.
- [ ] **Step 2: Run it.** Command: `node --test test/`. It should fail because `parseArgs` isn't exported.
- [ ] **Step 3: Make it pass.**
  - Add `parseArgs` and the `--music` and query support in `render.cjs`.
  - Keep `node render.cjs all` working for reels 01–04.
  - Guard the CLI entry with `require.main === module`.
- [ ] **Step 4: Check the code.**
  - Run `node --test test/`. It should pass.
  - Run `python3 beat.py /tmp/b.wav 30 2,12,21.333,26 90 && ffprobe -v error -show_entries format=duration -of csv=p=0 /tmp/b.wav`. It should print `30.000000`.
- [ ] **Step 5: Commit.** `git commit -m "Reels: beat generator and music option for render.cjs"`

### Task 2: Set up the demo account Mia (production)

**Files:**
- None in the repo. The password goes in `<scratchpad>/mia.txt`.

**Interfaces:**
- Produces: Mia's `user_id`, which later steps read from SQL, and her password in the scratchpad file, which Task 3 reads through env `MIA_PASSWORD`.

- [ ] **Step 1: Sign Mia up.** Use Playwright on `https://www.gradefarm.com.au/auth` with the demo email and a random 20-character password.
- [ ] **Step 2: Confirm the email.**
  - Find the confirmation email for the `+mia` address in Gmail. Search only for that email, using the Gmail connector.
  - Open its link.
  - If the connector can't find it, ask the owner to click the link.
  - Check: `select email_confirmed_at is not null from auth.users where email = '<demo email>'` returns `true`.
- [ ] **Step 3: Complete onboarding as a student.** First name Mia, Year 12, date of birth 2008-05-14, state SA.
- [ ] **Step 4: Hide Mia from leaderboards.** Turn on My Account → "Hide from leaderboard". Check: `select hide_from_leaderboard, onboarding_completed from profiles where id = '<id>'` returns `true, true`.
- [ ] **Step 5: Give Mia the two subjects.** Insert one row per curriculum into `user_subscriptions`:
  - Fields: `user_id`, `subject_name` (= `curricula.name`), `stage` (= `curricula.stage`), `source='admin'`, `active=true`.
  - Curricula: SACE Mathematical Methods Stage 2 and VCE Mathematical Methods Units 1/2.
  - Check: selecting them back returns 2 active rows.

### Task 3: Capture the real screens and mark positions

**Files:**
- Create: `artifacts/gradefarm-promo/reels/capture/capture.cjs`
- Create: `artifacts/gradefarm-promo/reels/capture/sace/` and `capture/vce/`. Each holds PNG stills and `marks.json`.
- Test: `artifacts/gradefarm-promo/reels/test/marks.test.cjs`

**Interfaces:**
- Produces: `capture/<v>/marks.json` with this shape:

  ```
  { course: string, viewport: {w:390,h:844,dpr:3},
    stills: { question: 'question.png', bare: 'answer-bare.png', annotating: 'annotating.png',
              marks: ['mark-1.png', ...], solution: 'solution.png' },
    marks: [{ kind: 'circle'|'box'|'underline'|'double_underline', note: string,
              mark: {x,y,w,h}, noteBox: {x,y,w,h} }],
    answer: {x,y,w,h} }
  ```

  - `mark-k.png` shows marks 1..k.
  - Every box is in CSS pixels of the 390×844 viewport.
- Run it with: `MIA_PASSWORD=… node capture/capture.cjs sace|vce`

- [ ] **Step 1: Write the failing test.** For each of `sace` and `vce`:
  - `marks.json` exists, and every file named under `stills` exists.
  - The `note` values equal the saved advice notes, in order:
    - sace:
      1. "9, 27, 3 are all powers of 3: use base 3"
      2. "Find x: equate indices once bases match"
      3. "Leave as integer or fraction, no decimals"
    - vce:
      1. "Equation has x and a; a is the unknown to find"
      2. "Leave as a fraction, not a decimal"
  - `course` is "SACE Mathematical Methods Stage 2" for sace and "VCE Mathematical Methods Units 1/2" for vce.
  - Every box lies inside 390×844.
- [ ] **Step 2: Run it.** Command: `node --test test/marks.test.cjs`. It should fail because the files are missing.
- [ ] **Step 3: Write `capture.cjs`.** It does the following:
  - Sign in as Mia at 390×844 with dpr 3, in the light theme.
  - Pick the subject.
  - Route `**/rest/v1/questions_student*`: fetch the real response and keep only the row whose `id` is the target.
  - Abort every `/api/` request except the allowlist: `/api/marked/*`, `/api/billing/subjects`, and auth or profile reads.
    - Log each aborted one.
    - Fail the run if a POST outside the allowlist was attempted *and* the app shows a generation error over the question.
  - Open `/quiz` and screenshot `question.png`.
  - Type the correct answer ("x = 4" or "a = 7/3") and submit for marking.
  - Once the answer is shown, screenshot `answer-bare.png`.
  - Click "Show Titan's Advice on the question" and screenshot "Titan is annotating…" as `annotating.png`.
  - Assert that the `/api/marked/advice` response has `cached: true`.
  - Wait for `document.fonts.ready`, the KaTeX nodes, and the `[data-tm-mark]` count to equal the note count.
  - Measure every `[data-tm-mark]` and `[data-tm-note]` with `getBoundingClientRect`.
  - Produce `mark-k.png` by hiding marks above k (`visibility:hidden` on the extra `[data-tm-mark]`/`[data-tm-note]`).
  - Scroll to the worked solution, screenshot `solution.png`, and measure the final answer line as `answer`.
  - Write `marks.json`.
- [ ] **Step 4: Run both captures, then the test.** It should pass. Open `mark-3.png` (sace) and look at it to check the marks sit on the right words.
- [ ] **Step 5: Commit.** `git add capture test && git commit -m "Reels: capture real quiz screens and Titan's marks for reel 05"`

### Task 4: Capture the Infinite Questions demo

**Files:**
- Modify: `artifacts/gradefarm-promo/reels/capture/capture.cjs` (add the `iq` mode)
- Create: `capture/iq/frame-000.png … frame-NNN.png` and `capture/iq/index.json`

**Interfaces:**
- Produces:
  - `capture/iq/index.json` = `{ fps: 10, frames: number, events: { writing: number, added: number } }`.
  - `events` are the frame indices where the status first reads "Only … left at ★★★. Writing 10 more." and "10 new questions added at ★★★."

- [ ] **Step 1: Write the failing test.** In `marks.test.cjs`, add: `index.json` exists, `frames` ≥ 40, and `0 < events.writing < events.added < frames`.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Write the `iq` mode.**
  - Open `/features` signed out, at 390×844 with dpr 3, and scroll to the Infinite Questions panel.
  - Answer and press Next until a refill starts.
  - Screenshot the panel at 10 fps from the click before "Writing 10 more" until 1.5 s after "added".
- [ ] **Step 4: Run it and the test.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Reels: capture the Infinite Questions demo"`

### Task 5: Build the scene and render both versions

**Files:**
- Create: `artifacts/gradefarm-promo/reels/05-solve-this.html`
- Create: `artifacts/gradefarm-promo/reels/test/timeline.test.cjs`
- Modify: `artifacts/gradefarm-promo/reels/README.md`
- Output: `out/05-solve-this-sace.mp4`, `out/05-solve-this-vce.mp4`

**Interfaces:**
- Consumes: `marks.json` from Task 3, `iq/index.json` from Task 4, and `parseArgs` and `--music` from Task 1.
- Produces: `window.TIMELINE = { cuts: number[], marks: [{start,end}] }`, set by the scene, so the test can read it.

- [ ] **Step 1: Write the failing test.** Load `05-solve-this.html?v=sace` and `?v=vce` in Playwright and check:
  - `TIMELINE.cuts` deep-equals `[2, 12, 21.333, 26]` (rounded to 3 decimal places).
  - Each mark's `start` is ≥ 12.6, and the last `end` is ≤ 19.6.
  - At t = 7, the hook element is hidden and the text "Comment your answer" is visible.
  - At t = 1 and t = 28, no visible text node's box goes outside y 220–1520, except the end-card URL. Its box must still be inside y 220–1700.
- [ ] **Step 2: Run it.** Command: `node --test test/timeline.test.cjs`. Expected: FAIL.
- [ ] **Step 3: Write the scene.**
  - Reuse the camera keyframes, flash cuts and countdown from the approved spike (`spike-c/sample.html`, without its `SPEED` wrapper).
  - Lay the stills out as a phone screen scaled to 1.9× (390 → 741 px wide), centred.
  - Draw each mark on with a CSS `clip-path` inset sweeping left to right over the `mark` box of `mark-k.png`.
  - The camera frames each mark's `mark ∪ noteBox`.
  - Between 19.6 and 21.3 s, show `solution.png` zoomed on `answer`.
  - From 21.333 s, play the `iq` frames at 10 fps.
  - Show the captions and end card exactly as in Global Constraints.
- [ ] **Step 4: Run the test, then render both versions.**
  - `python3 beat.py out/beat-05.wav 30 2,12,21.333,26 90`
  - `node render.cjs "05-solve-this.html?v=sace" out/05-solve-this-sace.mp4 --music out/beat-05.wav`, and the same for vce.
  - Check with `ffprobe`: duration 30.0 s, 1080×1920, with an audio stream.
  - Extract frames at 2, 7, 11.5, 13, 16, 19, 22, 25 and 28 s from both videos and look at each.
- [ ] **Step 5: Update `README.md` and commit.**
  - Add a section "05 · Can you solve this Methods question?" with:
    - The caption: `drop your answer, no calculator #sace #vce #mathsmethods #year12 #studytok`.
    - Two tracked links with `utm_content=05-solve-this-sace` and `utm_content=05-solve-this-vce`.
  - `git commit -m "Reels: 05 Can you solve this Methods question? (SACE and VCE)"`, then push.
  - Send both MP4s to the owner.
