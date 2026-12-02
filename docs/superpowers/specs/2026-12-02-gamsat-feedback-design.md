# GAMSAT feedback dashboard: design

Piece 5 of the GAMSAT plan (1 skill tags, 2 graph builder, 3 filling the banks,
4 full mocks, 5 this). Approved in conversation on 2026-12-02.

## Intent

A GAMSAT student learns content elsewhere and does all their practice, mocks
and feedback on GradeFarm. Feedback today is scattered:

- **Your Statistics** shows accuracy by *topic*, the same page for every subject.
- **Skill tags** have been on every GAMSAT question since piece 1, but nothing
  shows practice results by skill.
- **Mock results** are shown one sitting at a time.
- **Essays** live in Writing History with criteria marks out of 10 and no
  score.

This page brings practice, mocks and essays together. When a student opens it,
they should come away knowing two things:

- **Where they stand:** an estimated score per section and overall, against a
  target they set (the owner chose "both", option C).
- **What to practise next:** their weakest skills, each with a button that
  starts practice on that skill.

Tutors see the same page for the students they teach. Parents come later.

## Goals

1. **The header: estimates and target.**
   - It shows an estimated Section 1, Section 2, Section 3 and overall score,
     each with a "~", what it is based on (for example "mock + 240 practice
     answers"), and a trend arrow against 30 days ago.
   - The student sets a target overall score from 0 to 100, and the header
     shows the gap to it.
   - An estimate with too little behind it shows "Not enough yet", saying how
     many more answers or essays are needed. It is never a number.
2. **Weakest skills.**
   - Every GAMSAT skill with at least 10 answers in the last 60 days is listed,
     weakest first. Practice and mock answers count alike.
   - Each skill shows its accuracy, how many answers it rests on, and a
     **Practise this skill** button.
   - The strongest skills sit below, collapsed.
3. **Practise this skill.** The button starts an ordinary practice session of
   about 10 questions that test that skill.
   - Questions the student hasn't answered come first, then ones they got
     wrong.
   - A stimulus unit is always served whole.
4. **Mocks.**
   - One line per mock the student finished, from first attempts only: S1, S2,
     S3, overall, and percentiles once the cohort is big enough.
   - For the student, each line links to that sitting's results page. Tutors
    and admins see the line without the link. The results page stays
    owner-only: opening it triggers essay marking and shows the full answer
    review. *(My call.)*
   - This adds the two items left over from piece 4:
     - **Section 2 percentile:** among finished first Writing sittings with a
       mark.
     - **Overall percentile:** among students who finished both first
       sittings.
   - Both use the piece 4 rules: at least 50 attempts, staff excluded.
5. **Essays.**
   - The last 5 GAMSAT essays (practice and mock), each with its score.
   - The average of each criterion over those essays, weakest criterion first.
6. **GAMSAT practice essays are saved and scored** (owner's choice, option A).
   - **Today:** Essay Marker (`/essay-lab`, `/api/writing/feedback`) marks
     GAMSAT Task A/B essays but never saves them. Writing History only covers
     the Year 5–10 types.
   - **What happens now:** when a GAMSAT essay is marked, the server saves it:
     - the essay as a `writing_attempts` row (subject `GAMSAT Section 2`,
       essay type `gamsat_argument` / `gamsat_reflective`, prompt, text and
       feedback);
     - its 0–100 band, asked for as mock marking does, in a new
       server-written table (below), so a student can't edit the score their
       tutor sees.
   - **If the model leaves out the band**, practice marking still succeeds:
     the essay is saved without a score and doesn't count toward the
     Section 2 estimate. Unlike mocks, practice never throws on a missing
     band.
   - **Side benefit:** the saved prompts give `pickTheme`'s
     "prefer unseen themes" rule data to work with.
   - **Writing History** gets no GAMSAT view in this piece. The feedback page's
     Essays section is where GAMSAT essays are listed, each opening its saved
     feedback.
7. **Tutors.** A tutor opens the same page, read-only, for any student linked
   to them in `tutor_students`. Admins can open it for anyone. A student can
   open only their own. There is no target editing and no Practise button for
   anyone but the student.
8. **Admin: reset a first attempt** (left over from piece 4).
   - On a student's page, an admin sees "Reset first attempt" next to each mock
     sitting.
   - Reset marks that attempt as no longer the first. It is kept, and treated
     like a retake from then on.
   - The student's next start of that sitting becomes their first attempt.

## Non-goals

- Parents' view. That comes later.
- Emails, notifications or reminders.
- A generated study plan or schedule.
- Other subjects. They keep Your Statistics as it is.
- Any claim to predict the official ACER score. Every number is labelled an
  estimate.

## Anti-goals (failure even if it "works")

- A number shown without what it is based on, or from too little data.
- Anything that reveals mock answers before a section is submitted. Answers in
  an open mock section never count.
- A tutor seeing a student they don't teach, or a student seeing anyone else.
- A page that takes seconds to load for a student with thousands of answers.

## Approaches considered

- **A. Work it out in the browser**, as Your Statistics does. Least new server
  code, but it downloads thousands of answers, splits the maths between browser
  and server (mocks are server-side), and the tutor view repeats it.
- **B. One server endpoint returns a ready-made summary.** *Chosen.* One copy
  of the maths, reusing the mock scoring curve. The page stays small and fast,
  and the access check sits in one place.
- **C. Running totals kept in the database by triggers.** Fastest at scale, but
  it needs triggers, a backfill, and a rebuild whenever the maths changes.
  Overkill now; B can move to it later.

## Design

### Data

- **Practice answers:** `answer_log` (user_id, question_id, correct,
  answered_at) joined to `questions` (subject, skills, difficulty,
  passage_id).
  - A question belongs to Section 1 or 3 by its subject name, using the same
    rule as `sectionOf`.
  - Only the last 60 days are read (90 for the trend), selecting only the
    columns needed and joining questions in chunks.
- **Mock answers:**
  - Reasoning: `mock_attempts` with `mock_questions`. Only submitted sections
    count; abandoned sections count once settled, as in piece 4.
  - Writing: `essays` on writing attempts, with bands from mock marking.
- **Practice essays:** `writing_attempts` rows saved by the server (Goal 6),
  joined to `gamsat_essay_marks`.
- **Essay scores.** New table `gamsat_essay_marks`:
  - columns: attempt_id, the `writing_attempts` id (primary key); user_id;
    task 'A'/'B'; band int 0–100; marked_at;
  - written only by the service role;
  - RLS on, with select for the student's own rows only.

  The Section 2 estimate reads bands from this table and from mock attempts,
  never from `writing_attempts.feedback`, which students can update.
- **Target score.** New table `gamsat_targets` (user_id primary key, target int
  0–100, updated_at).
  - Written only through the API.
  - RLS on, with the student allowed to read their own row.
  - It is kept off `profiles` on purpose: the piece 3 security fix locked down
    profile updates.

### Estimates (my calls, all labelled estimates)

- **Section 1 and Section 3 from practice.**
  - Over the window, find the accuracy in each difficulty band (easy 1–2,
    medium 3, hard 4–5).
  - Combine the bands using the mock difficulty mix (`DIFFICULTY_TARGET`:
    25 / 45 / 30). A band with fewer than 5 answers uses the section's overall
    accuracy instead.
  - Put the result through the piece 4 curve (`estimatedScore`).
  - Needs at least 60 answers in the section.
- **Repeated practice answers.** Only a student's *first* answer to each
  question inside the window counts, for the estimates and for skills. Redos
  in review mode and Practise this skill re-serving a missed question don't
  inflate accuracy. *(My call.)*
- **Blending with a mock** *(my calls)*.
  - **Which mock counts:** the latest first attempt finished in the last 56
    days. If there is none, the latest retake from those 56 days.
  - **Weight:** a first attempt has weight w = 0.6. A retake has w = 0.3,
    because repeated content inflates it.
  - **When a practice estimate also exists** (60 or more answers):
    estimate = w × mock + (1 − w) × practice.
  - **When there is no practice estimate:** a first attempt is shown on its
    own. A retake is shown on its own and labelled "from a retake".
  - **When there is no recent mock:** practice alone.
- **Section 2.**
  - The mean band of the student's last 4 marked GAMSAT essays, practice or
    mock.
  - Needs at least 2. If both tasks are represented, they are averaged evenly.
- **Overall.** (S1 + S2 + 2 × S3) ÷ 4, only when all three exist. The gap to
  the target is shown against it.
- **Trend.** The same estimate worked out over the window ending 30 days ago.
  The arrow is shown only when both exist and differ by at least 1.

### Skills

- Each answer adds to every skill its question carries: the first practice
  answer per question in the last 60 days, plus answers in submitted mock
  sections from the same window.
- Accuracy is correct ÷ answered, with untagged questions ignored. Names come
  from `gamsat-skills.ts`, with the id as fallback.
- Only skills with at least 10 answers are listed: weakest first, ties by more
  answers.

### Practise this skill

- `GET /api/gamsat/feedback/practice?skill=<id>` returns up to about 10
  question ids from the live bank that carry the skill.
  - Whole units come first: a passage set brings all its questions.
  - Units the student hasn't answered come first, then units with a wrong
    answer. Recently-correct units are left out.
- The app starts the existing practice "review" mode with those ids. That mode
  already runs a session from a given list of question ids, so no new quiz
  mode is needed.
- If the bank has nothing left for the skill, the button says so.

### API

All endpoints use `requireUser`.

- `GET /api/gamsat/feedback?student=<id>`
  - `student` defaults to the caller.
  - Another student needs the caller to be an admin, or a tutor with a
    `tutor_students` row for that student. Otherwise 403.
  - Returns `{ estimates, target, skills, mocks, essays, viewer: { canEdit,
    isAdmin } }`.
- `PUT /api/gamsat/feedback/target { target }`: the caller's own only.
- `GET /api/gamsat/feedback/practice?skill=`: the caller's own only.
- `POST /api/admin/mocks/attempts/:id/reset-first`: admins only.

### Screens

- **Student:** when the current subject's stage is GAMSAT, Progress → Your
  Statistics (`/my-stats`) shows this page. Mock results link to it.
- **Tutor:** the tutor's student detail gets a "GAMSAT feedback" panel, shown
  when the student has a GAMSAT subject. It is the same component, read-only.
- **Admin:** the same panel in admin's student view, with "Reset first
  attempt".
- **Layout:**
  - A header row of four score tiles plus the target.
  - Weakest skills as bars with buttons.
  - A mocks table.
  - An essays list with criteria averages.
  - It must work at phone width.

## Constraints

- Vercel functions are limited to 300 s, and the endpoint must answer in under
  2 s for a heavy user. It reads only the window and only the needed columns.
- The skill list stays in sync between app and API: the existing test
  enforces it.
- The piece 4 rules hold: no mock answers from open sections, and staff are
  excluded from cohorts.
- Migrations are applied to production only with the owner's go-ahead.

## Left to the builder

- Exact copy, chart styling, and how the collapsed strongest skills look.
- How to pick between equally ranked units for Practise this skill.
- Whether the endpoint caches per request (no cross-request cache is needed).
- The admin "student view" entry point, if admin has none today: use the
  closest existing student detail screen.
