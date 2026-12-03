# Reel 1: "Can you solve this Methods question?" (design)

Date: 2026-12-03
Status: draft, waiting for approval
Branch: `claude/australia-viral-marketing-jb7ppm`

## Goal

A 30-second 9:16 reel for TikTok, Instagram Reels and YouTube Shorts. It has
two versions, one for SACE and one for VCE. It has three jobs:

1. **Stop the scroll with a challenge.** Students who see a real exam-style
   Methods question try it. Then they comment their answer, which drives reach.
2. **Show Titan's Advice on a real screen.** The camera follows Titan's red-pen
   marks in order, so the viewer follows how Titan reads the question.
3. **Explain one more feature properly.** The question bank writes more
   questions on its own, so it never runs out.

Each version uses screens from the real app and the course name on screen
("SACE Mathematical Methods Stage 2" or "VCE Mathematical Methods Units 1/2").
SA students see it's built for SACE. VIC students see it's built for VCE.

## Not in scope

- Reels 2 and 3 ("stuck on 4-mark questions?" and "the class nerd…"). They're
  shaped after this one.
- Voiceover. The reel works muted, and captions carry the meaning.
- Paid-ad setup. The README for the existing reels already covers it.

## The questions

The questions are real and come from the live bank. Titan's Advice is already
saved on each question, so the pen marks are the ones Titan really made.

**SACE: SACE Mathematical Methods Stage 2, question `ai_marked_1794739144770_roc7db`, 3 marks.**

> Solve 9ˣ = 27ˣ⁻¹ ÷ 3 for x. Give your answer as an exact value.

- Answer: x = 4. A strong student solves it in under 10 seconds: write
  everything in base 3, so 3²ˣ = 3³ˣ⁻⁴, so 2x = 3x − 4.
- Titan's marks on screen:
  1. A circle round the equation: "9, 27, 3 are all powers of 3: use base 3".
  2. A box round "Solve": "Find x: equate indices once bases match".
  3. An underline under "exact value": "Leave as integer or fraction, no decimals".

**VCE: VCE Mathematical Methods Units 1/2, question `ai_marked_1795424257915_959fr5`, 2 marks.**
This choice is provisional (see open question 1).

> 3x − a = a(x − 2) + 5, where a is a real constant. Given that x = 4 is a
> solution, find the value of a. Give your answer as an exact value.

- Answer: a = 7/3.
- Titan's marks on screen:
  1. A box round the equation: "Equation has x and a; a is the unknown to find".
  2. An underline under "exact value": "Leave as a fraction, not a decimal".

## Storyboard

The reel runs 30 seconds at 90 BPM, so one beat is 0.667 s. Every cut falls on
a beat.

| Time | Picture | On-screen text |
|---|---|---|
| 0–2.0 | Giant type on the light home-page background. Then a fast zoom into a phone. | **Can you solve this Year 12 Methods question?** (see open question 1) |
| 2.0–12.0 | The real quiz screen. The course name sits at the top, then the camera pushes in on the question. A large 10-second countdown ticks once a beat and a half. In the last 3 seconds the countdown turns red with a pulse. | **Comment your answer** (no emoji) |
| 12.0–21.3 | The countdown hits 0 and the screen flashes. The real "Show Titan's Advice on the question" button is tapped, and "Titan is annotating…" shows. The camera then follows each pen mark as it draws: zoom to the mark, hold on the note, whip to the next one. It ends on the answer from the worked solution (x = 4 / a = 7/3). | **Titan's Advice.** Titan, the AI tutor, marks up the question in red pen: what each part is asking and where to start. |
| 21.3–26.0 | The real Infinite Questions demo from gradefarm.com.au/features. The pool runs low, the "Only 2 left at ★★★. Writing 10 more." status shows, and 10 new questions stack in. | **That's one question. gradefarm. never runs out.** When you're down to your last few questions, it writes 10 more automatically, so you never reach the last question. |
| 26.0–30.0 | A white flash into the end card. | **A+ students already study this way.** Then the logo, **Study like it matters. Because it does.** and www.gradefarm.com.au |

Notes on the wording:

- **"never runs out" instead of "has unlimited".** Free accounts get 20
  questions a day. Saying "unlimited" in an ad could read as a claim about the
  free plan. "Never runs out" describes the bank itself, which is true for
  every plan.
- **"A+ students already study this way."** This is backed by current users
  (confirmed by the owner).

## Look

- **Background:** the home page's light palette, `#f8f9ff` with soft gold
  glows. Navy backgrounds and boxes aren't used. The phone screens are captured
  in the app's light theme. A dark-theme variant is possible later.
- **Logo:** navy "grade" and gold "farm.", with no box.
- **Captions:** Plus Jakarta Sans 800. The feature name is in bold, followed by
  one plain sentence. Captions sit in the platform safe zone (y 220–1520).
- **Motion:**
  - The camera uses keyframes (scale and focus point), the same system as the
    approved spike.
  - Cuts are white flashes or whip-pans timed to the beat.
  - Zoom-ins use ease-out and settles use ease-in-out.
- **Music:** the generated 90 BPM bed (`beat.py`) that the owner approved in
  the half-speed sample. It adds whooshes before cuts and a riser into the end
  card. Because it's generated, nobody holds a licence on it, so it's safe for
  paid ads. For organic posts, a trending sound can be laid over it in
  TikTok or CapCut.

## How the screens are captured

Approach A, which the owner chose, uses a demo student "Mia" on the live site.

1. **Create Mia.** Mia signs up through the normal sign-up on
   www.gradefarm.com.au and gets a confirmed email. Her Year level is 12 and
   she is not under 15, so Titan is available.
2. **Unlock the subjects.** Insert one `user_subscriptions` row each for SACE
   Methods Stage 2 and VCE Methods Units 1/2, with source `admin`. This is a
   production write.
3. **Keep Mia off the leaderboards.** Set Mia's "hide from leaderboard" option.
   The league code skips hidden students (`engagement.sql`, the
   `v_eligible` rule), so practice answers never put her in a real student's
   weekly league. No made-up practice history is needed for this reel.
4. **Capture with Playwright.**
   - Open the quiz on the chosen question at phone size (390×844, pixel density 3)
     and take stills of each state: question, answer shown, Titan annotating,
     each pen mark drawn, worked solution.
   - Record the bounding boxes of `[data-tm-mark]` and `[data-tm-note]` so the
     camera can find each mark.
   - Titan's Advice is already saved on both questions. Showing it loads the
     saved version, so it costs no new AI call.
5. **Capture the Infinite Questions demo** from the public /features page.
   It's a real page on the site and needs no sign-in.
6. **Make the pen marks draw.** The captured stills are layered: a still
   without marks, then each mark revealed in order. Each mark is drawn on with a
   path mask so it looks like it's being drawn. The marks themselves are the
   app's real marks at their real positions. Only their timing is animated.

## Files

- `artifacts/gradefarm-promo/reels/capture/` holds the Playwright capture
  scripts and the captured stills, plus a JSON file with each mark's position.
- `artifacts/gradefarm-promo/reels/05-solve-this.html` is the scene. Its course
  label, question and timings are switched by `?v=sace` or `?v=vce`.
- `beat.py` moves out of the scratchpad into `reels/`. `render.cjs` gains a
  music step and a query-string option.
- The rendered videos are `out/05-solve-this-sace.mp4` and
  `out/05-solve-this-vce.mp4`.
- `README.md` gets captions, hashtags and UTM links:
  - `utm_content=05-solve-this-sace`
  - `utm_content=05-solve-this-vce`

## Checks before it's called done

- Watch the frames at 2, 7, 11.5, 13, 16, 19, 22, 25 and 28 s for both
  versions. Check that nothing overlaps, the text stays inside the safe zone,
  and the countdown is readable.
- Check every pen-mark note on screen word for word against the saved advice.
- Check both answers by hand (done: x = 4, a = 7/3).
- Make sure the music cuts land on the picture cuts (within ±1 frame).
- Send the owner both MP4s, and only post after they approve.

## Open questions for the owner

1. **The VCE "Year 12" problem.** The bank has no VCE Methods Units 3/4
   (Year 12) yet, only Units 1/2 (Year 11). Options:
   - (a) Recommended. Name the curriculum instead of the year: "Can you solve
     this **SACE** Methods question?" and "…this **VCE** Methods question?".
     This calls each state's students directly. The VCE version uses the real
     Units 1/2 question above.
   - (b) Keep "Year 12" for SACE and use "Year 11" for VCE.
   - (c) Make the SACE version now and the VCE version once Units 3/4 is in the
     bank.
2. **The demo account's email.** It needs an inbox you can open to confirm the
   account. A plus address on your own email works.
3. **OK for the production writes.** These are the sign-up for Mia, the two
   admin subscription rows, and turning on hide-from-leaderboard.
