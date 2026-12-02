# GAMSAT auto-generation and comeback: design

Follows the five-piece GAMSAT plan (skill tags, graph builder, filling the
banks, mocks, feedback). Approved in conversation on 2026-12-02. The owner
chose option B (auto-checked sets go live in practice before review; mocks
stay human-reviewed) and confirmed the numbers below.

## Intent

GAMSAT practice should fill itself the way VCE and SACE do, so students never
run out and the bank doesn't wait on a person reviewing every set. Mocks and
the scores built on them stay human-reviewed.

Today:
- **VCE/SACE:**
  - When a student has 8 or fewer unseen questions in a topic, the quiz
    silently generates 6 more (10 on a retry). Their answers are checked by a
    second AI pass, and they go straight into the bank (`QuizScreen.jsx`
    background prefetch, `PREFETCH_LOW_WATER = 8`, `fetchAndPersistMoreQuestions`
    → `/api/generate-questions` with `autoApprove`).
  - Comeback mode serves a same-subtopic bank question after a wrong answer,
    then stored variants, then on-the-spot AI variants (`lib/remediation.js`,
    `routes/remediation.ts`).
- **GAMSAT:**
  - Every set (a stimulus plus 2–6 questions) goes to the review queue.
  - Students can't trigger generation (`gamsatGate`).
  - Comeback is off for any question with a passage, which means all of
    GAMSAT (`QuizScreen.jsx`: `remediate = !isCorrect && !q.passage_id && …`).
  - A student who runs out sees "No new questions could be generated… try
    again in a moment", which never comes true.

## Goals

1. **Background top-up.**
   - **Trigger:** exactly as VCE/SACE *(my call)*. When the whole session has
     8 or fewer unseen questions left, or a difficulty gap opens, one top-up
     starts for the session's thinnest subtopic. One top-up per session runs
     at a time. The `topicCode` sent is the subtopic code (`T{n}.{m}`) that
     VCE/SACE prefetch already resolves. A whole-section session therefore
     never fires nine top-ups at once.
   - **Batch:** 2 sets per run, written in parallel, which takes about 1–2
     minutes.
   - **Visual:** the Visual topic tops up through the visual finder instead,
     with 3 real public-domain images per run, each with questions written on
     it.
2. **Safety limits.**
   - One run per topic (format, for example Prose) at a time, across all
     students.
   - At most 40 sets *attempted* per topic per UTC day, counting failed sets
     too, so failing runs still reach the limit.
   - At most 10 top-ups started per student per UTC day.
   - A run that dies is released after 5 minutes.
   - Seeding (Goal 10) is counted separately and doesn't use up the students'
     daily limit *(my call)*.
3. **Quality gates.** Every gate must pass before a set goes live:
   1. **Answer check:** every question is independently solved by the
      existing verifier, which sees the image for visual sets. Questions it
      disagrees with are dropped.
   2. **Exam-likeness:** (the exam check must report its own failure rather than
      return all-null, so "failed" can be told apart from "no flags"; Visual
      sets get the image and a Visual format description)
      - A question with exam score below 3 is dropped.
      - So is a question with any of these flags: `below_reference_level`,
        `too_easy_for_level`, `answer_in_question`, `ambiguous_best_answer`,
        `stimulus_not_needed`, `recall_not_reasoning`, `giveaway_distractor`.
      - `too_wordy` and `off_format` alone don't drop a question.
      - If the exam check itself fails (an error, not a low score), the set
        doesn't go live. It goes to the review queue.
   3. **Figure:**
      - A stimulus's chart, table or diagram must pass the existing sanitisers
        (`sanitizeStimulus`, `sanitizeGraph`, figure schema).
      - A Section 3 set must have one.
      - A Social science data set must have its table or chart.
      - A Diagrams set must have its SVG.
   4. **Duplicates:** a set whose stimulus title, or the first 300 characters of
      its body, closely matches an existing GAMSAT passage (live, draft or in a
      mock, meaning `passages` and `mock_passages`) is
      dropped. "Closely" means normalised-text equality, or token overlap of at
      least 0.8.
   5. **Enough left:** after the drops, the set must still have its format's
      minimum number of questions (`keepUnit`). Otherwise it fails as a whole.
4. **Where a set goes.**
   - **Passes:** it is published straight into the live practice bank as a
     unit (`passages` + `questions`), marked `auto_checked` and not reviewed.
     Students in that topic get it on their next question pick. The running
     session adds it the way VCE/SACE top-ups add theirs (`onBankQuestionsAdded`).
   - **Fails:** it goes to the review queue as drafts, as today, so a reviewer
     can fix or reject it rather than it being lost. The drafts carry the gate
     reasons. (Today `produceUnit` throws away a unit under its minimum before
     the exam check. The pipeline must keep the whole produced unit with
     per-question gate results, then decide live or queue.)
5. **Spot-check tab.**
   - A new "Spot-check" tab on the bank board (beside the review queue, for
     admins and GAMSAT reviewers in their subjects) lists live auto-checked
     sets, newest first.
   - Each set shows its stimulus, questions, gate results and any student
     reports, with three actions *(fix key is my addition)*:
     - **Looks good:** marks it reviewed.
     - **Fix answer key:** for one question, choose the right option and edit
       its solution. This is open to admins and GAMSAT reviewers in their
       subjects; the set stays live and is marked reviewed.
     - **Retire:** hides it from practice. Its questions go into
       `curriculum_hidden_questions` with reason `retired_spot_check`.
   - A count of unreviewed live sets shows on the tab.
6. **Automatic pull-back.** A live auto-checked set that **nobody has reviewed
   yet** is hidden and sent to the Spot-check tab, flagged "Pulled", when
   either:
   - its questions get 3 or more student reports between them
     (`question_reports`, counted since the set went live);
   - any of its questions has 20 or more first answers and one wrong option
     was chosen more often than the keyed answer (a sign the key is wrong).

   It is hidden with reason `pulled_back`. "Looks good" or "Fix answer key"
   on a pulled set restores it.
   - A reviewed set is never pulled back automatically *(my call)*. Later
     reports still appear on it in Spot-check, but it stays live.
   - **Reports on GAMSAT questions get automatic fixes too** (owner's request),
     adapted so they never break a set:
     - **The check sees the whole stimulus:** the report check gets the
       passage's text, parts, image, table, chart and diagram, through the
       same verifier the generator uses, which sees images.
     - **Key looks right:** the report is dismissed, as now.
     - **Key looks wrong:** `answer_index` and the solution are rewritten on
       the live question, as now.
     - **Question looks bad:** that one question is *hidden*, not deleted
       (`curriculum_hidden_questions`, reason `auto_removed`), so the set keeps
       its `set_position`s. If hiding it would leave the set under its format's
       minimum, or a part's `from_position` points at it, the whole set is
       pulled back instead (hidden, reason `pulled_back`, and sent to
       Spot-check).
     - **No single-question regeneration** for questions with a passage: the
       background top-up writes new whole sets instead.
     - Every automatic fix is recorded on the set and shown in Spot-check as
       "Auto-fixed", with what changed: the old and new key, or the hidden
       question. A reviewer can undo it there by restoring the old key or
       unhiding the question.
     - Fixes apply to live practice questions only, never to mock questions,
       which live in separate tables.
     - Pull-back still counts every report since the set went live, whatever
       its outcome, so an unreviewed set that keeps drawing reports is pulled
       even if each report was auto-dismissed.
   - **Hidden means hidden on the server too:** a hidden question is refused
     where questions are served (for example `/answers/present`), so a
     session already open can't keep serving a pulled set.
7. **Mocks never take auto-checked sets.** Mock papers keep filling only from
   the review queue (piece 4). Nothing changes there.
8. **Comeback for GAMSAT** *(shape is my call)*. When a student answers a
   GAMSAT question wrong:
   - They see the explanation, as now, and **finish the set they're in**: a
     comeback never interrupts a passage halfway.
   - **One comeback per set:** when a set ends with at least one miss, one
     comeback is offered, built on the skills of every question missed in that
     set (the skill missed most is tried first).
   - If there's an unseen live set (reviewed or auto-checked) testing that
     skill, the comeback serves that one whole set. "Unseen" uses the same
     rules as "Practise this skill": never answered first, then answered
     wrong; the same section; never the set just missed.
   - **Done when that set is finished,** whatever the score. There's no streak
     chase, no further sets, and no concept-builder question (which would be
     single-question generation).
   - **Bonus:** the usual comeback completion bonus, earned when at least half
     the comeback set is right.
   - If there isn't one, a top-up for that topic starts (within the limits
     above) and the waiting screen offers a game (Goal 9).
   - There is never on-the-spot generation of a single question without its
     passage.
   - The flow for single questions (VCE/SACE) is unchanged.
9. **Play while you wait.** When a student actually has to wait for questions
   (the topic has run out, or a comeback has nothing left), the screen says:
   "Your next set is being written, about 1–2 minutes."
   - It offers **Play a game**, using the existing break games (Colour Flood,
     Orbit Dodge, Pair Up, Stack Drop), and **Skip**.
   - The game ends by itself when the new questions arrive, showing "Your
     questions are ready" with a button back to the quiz.
   - Games earn no XP and don't count toward the 30-answer break.
   - If the daily limits stop a top-up, or it fails, the message says so
     honestly: "No new questions on this topic today. Try another topic or a
     mixed session." It never says "try again in a moment".
   - VCE/SACE's "Generating more questions…" spinner gets the same screen.
10. **Seeding.**
    - An admin action, "Seed GAMSAT practice", on the bank board runs the same
      pipeline topic by topic until a topic has 30 live sets (reviewed and
      auto-checked together) *(my call)*. A topic already at 30 is skipped.
    - It runs in batches inside the 300 s limit. It is resumable and shows
      progress per topic.
    - It obeys the per-topic lock, but its sets aren't counted toward the
      daily caps.
    - Visual is seeded through the finder by running each image kind
      (artwork, cartoon, photo, poster) with a rotating theme list. An
      automatic run picks the kind itself; today a person picks it and clicks
      "Use".
    - Sets that pass go live as auto-checked.

11. **Estimates leave out hidden questions** *(my call)*. The feedback page's
    practice estimates and skill results ignore answers to retired or pulled
    questions, so a wrong key doesn't stay in a student's score. Unreviewed
    auto-checked questions that are still live do count.

## Non-goals

- Changing VCE/SACE generation, apart from the shared waiting screen (Goal 9).
- Auto-generated Section 2 essay themes. Themes stay human-approved, because
  their quotations must be genuine.
- Putting auto-checked sets into mocks.
- On-the-spot single-question variants for GAMSAT comebacks.

## Anti-goals (failure even if it "works")

- A student sees a set that failed any gate.
- A runaway: many students, or one student, triggering unbounded generation
  and AI spend.
- A student told questions are coming when none will.
- A retired or pulled set still served in practice.
- Mock content or mock-held themes reachable through any of this.

## Approaches considered

- **A. Fully like VCE/SACE.** No review at all. Rejected: there would be no way
  to catch what the gates miss.
- **B. Auto-checked sets live in practice, with spot-checks and automatic
  pull-back, and mocks kept human-reviewed.** *Chosen by the owner.*
- **C. Auto-fill the review queue only.** It keeps the review bottleneck, so
  practice can still run dry.

## Design

### Data (new migration)

- **`passages`:**
  - `auto_checked boolean not null default false`
  - `reviewed_at timestamptz`
  - `reviewed_by uuid`
  - `pulled_at timestamptz`
  - `gate_report jsonb`: per-question gate results, shown in Spot-check.
- **`gamsat_generation_runs`:**
  - `id`, `curriculum_id`, `topic_id`, `subtopic_id`, `triggered_by uuid`,
    `kind` (`topup` | `comeback` | `seed`), `started_at`, `finished_at`,
    `sets_live int`, `sets_queued int`, `error text`.
  - RLS on, no student policies: only the server writes and reads it.
  - **Lock:** a unique partial index on (topic_id) where `finished_at is
    null`. A run older than 5 minutes is closed as stale before a new one is
    claimed.
  - **Caps:** counted from this table:
    - sets per topic per UTC day = sum of `sets_live + sets_queued`;
    - top-ups per student per UTC day = runs with `triggered_by` = the student
      and kind `topup` or `comeback`.
- Hiding reuses `curriculum_hidden_questions` with the reasons above.

### API

- `POST /api/gamsat/topup { topicCode (subtopic code), reason: "low" | "comeback" | "exhausted" }`
  - Requires `requireUser` and access to that GAMSAT subject.
  - Claims the lock and checks the caps.
  - Generates 2 sets, or 3 images for Visual.
  - Runs the gates and publishes or queues each set as it finishes.
  - Returns `{ status: "done", live: [question ids], queued: n }`, or
    `{ status: "busy" | "capped" | "failed" }`.
  - The app calls it without waiting, as VCE/SACE prefetch does. It completes
    within 300 s.
- `GET /api/gamsat/topup/status?topicCode=`
  - Says whether a run is in progress for the topic, and lists question ids
    that went live since a given time.
  - The waiting screen polls it every 10 s.
- `GET /api/gamsat/comeback?questionId=`
  - Returns the question ids of one unseen live set with a shared skill, plus
    its subject, or `{ ids: [] }`.
- **Spot-check:**
  - `GET /api/admin/gamsat/spot-check?subject=`
  - `POST /api/admin/gamsat/spot-check/:passageId { action: "ok" | "retire" }`
  - `POST /api/admin/gamsat/spot-check/questions/:id/key { answerIndex, solution }`
  - "ok", "retire" and "key" all close the set's open reports.
  - `POST /api/admin/gamsat/spot-check/:passageId/undo { fixId }` restores an
    automatic fix.
  - These use the GAMSAT reviewer subject scoping from piece 3.
- `POST /api/admin/gamsat/seed { curriculumId, topicId? }`
  - Admins only. Runs one batch and reports progress; the app repeats until
    each topic reaches its seed target.
- **Report route:** gets a branch for questions with a passage:
  - the check is given the full stimulus;
  - the key fix is as today;
  - "bad question" hides that question, or pulls the set back when hiding
    would break it;
  - there is no regeneration;
  - each fix is recorded in `passages.gate_report` (or a `fix_log` jsonb) for
    Spot-check, and Spot-check gets an "Undo fix" action.
- **Pull-back:** checked when a report is filed (report route) and when a
  first answer is recorded for an auto-checked question. The answer check is
  cheap: it runs only at the 20th answer and every 10th after that.

### App

- **QuizScreen, GAMSAT subjects:**
  - The background prefetch calls `/api/gamsat/topup` instead of
    `fetchAndPersistMoreQuestions`, at the same low-water mark.
  - Live question ids from a finished top-up are added to the session.
  - The comeback path for passage questions uses `/api/gamsat/comeback`.
- **Waiting screen:** a new `WaitWithGame` component reusing `BreakTime`'s
  games. It is shown wherever the quiz now shows the generating spinner, for
  GAMSAT and VCE/SACE alike.
- **Bank board:** a Spot-check tab, and a "Seed GAMSAT practice" control
  (admins only).

## Constraints

- Vercel functions are limited to 300 s. A top-up run must finish inside it:
  two sets in parallel, each with a per-step timeout.
- The verifier and exam check are reused, not duplicated.
- Every limit is enforced on the server. The client is never trusted for caps.
- Migrations are applied to production only with the owner's go-ahead.
- The piece 3 rule that reviewers act only within their subjects applies to
  Spot-check.

## Left to the builder

- Exact wording beyond what is quoted here.
- How the waiting screen hands back to the quiz.
- The Spot-check card layout. Reuse the review queue's unit view.
- How the duplicate check tokenises text, within the threshold above.
- How the seed control shows progress.
