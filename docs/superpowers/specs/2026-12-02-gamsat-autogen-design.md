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
   - **Trigger:** when a student in a GAMSAT practice session has 8 or fewer
     unseen questions in a topic (the same low-water mark as VCE/SACE), a
     top-up starts in the background. The student never waits on it.
   - **Batch:** 2 sets per run, written in parallel, which takes about 1–2
     minutes.
   - **Visual:** the Visual topic tops up through the visual finder instead,
     with 3 real public-domain images per run, each with questions written on
     it.
2. **Safety limits.**
   - One run per topic at a time, across all students.
   - At most 40 sets per topic per UTC day.
   - At most 10 top-ups started per student per UTC day.
   - A run that dies is released after 5 minutes.
3. **Quality gates.** Every gate must pass before a set goes live:
   1. **Answer check:** every question is independently solved by the
      existing verifier, which sees the image for visual sets. Questions it
      disagrees with are dropped.
   2. **Exam-likeness:**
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
      its body, closely matches an existing GAMSAT passage (live or draft) is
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
     reasons.
5. **Spot-check tab.**
   - A new "Spot-check" tab on the bank board (beside the review queue, for
     admins and GAMSAT reviewers in their subjects) lists live auto-checked
     sets, newest first.
   - Each set shows its stimulus, questions and gate results, with two actions:
     - **Looks good:** marks it reviewed.
     - **Retire:** hides it from practice. Its questions go into
       `curriculum_hidden_questions` with reason `retired_spot_check`.
   - A count of unreviewed live sets shows on the tab.
6. **Automatic pull-back.** A live auto-checked set is hidden and sent to the
   Spot-check tab, flagged "Pulled", when either:
   - its questions get 3 or more open student reports between them
     (`question_reports`);
   - any of its questions has 20 or more first answers and one wrong option
     was chosen more often than the keyed answer (a sign the key is wrong).

   It is hidden with reason `pulled_back`. "Looks good" on a pulled set
   restores it.
7. **Mocks never take auto-checked sets.** Mock papers keep filling only from
   the review queue (piece 4). Nothing changes there.
8. **Comeback for GAMSAT.** When a student answers a GAMSAT question wrong:
   - They see the explanation, as now.
   - If there's an unseen live set (reviewed or auto-checked) testing one of
     the missed question's skills, a comeback serves that one whole set.
     "Unseen" uses the same rules as "Practise this skill": never answered
     first, then answered wrong; the same section; never the set just missed.
   - If there isn't one, a top-up for that topic starts (within the limits
     above) and the waiting screen offers a game (Goal 9).
   - There is never on-the-spot generation of a single question without its
     passage.
   - The usual comeback rewards apply as for VCE/SACE comebacks.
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
      pipeline topic by topic, up to about 30 sets per topic.
    - It runs in batches inside the 300 s limit. It is resumable and shows
      progress per topic.
    - It obeys the per-topic lock but not the daily caps.
    - Sets that pass go live as auto-checked.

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

- `POST /api/gamsat/topup { topicCode, reason: "low" | "comeback" | "exhausted" }`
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
  - These use the GAMSAT reviewer subject scoping from piece 3.
- `POST /api/admin/gamsat/seed { curriculumId, topicId? }`
  - Admins only. Runs one batch and reports progress; the app repeats until
    each topic reaches its seed target.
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
