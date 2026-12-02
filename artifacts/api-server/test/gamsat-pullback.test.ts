import { test } from "node:test";
import assert from "node:assert/strict";
import { HIDDEN_REASONS, hiddenIds, checkReportPullBack, checkAnswerPullBack, resolveGamsatReport, visibleTo } from "../src/lib/gamsat-pullback.ts";
import { gamsatFeedback } from "../src/lib/gamsat-feedback.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const T = Date.UTC(2026, 11, 2, 12, 0, 0), MIN = 60_000, D = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

/** One live auto-checked Prose set (gamsat_text, min 3) of `n` questions; parts optional. */
function world(n = 4, extra: Obj = {}): FakeDb {
  return { tables: {
    curricula: [{ id: "c1", name: "GAMSAT Section 1", level_label: "GAMSAT" }],
    curriculum_topics: [{ id: "t1", curriculum_id: "c1", name: "Prose", order_index: 0, question_style: "gamsat_text" }],
    passages: [{ id: "P", curriculum_id: "c1", title: "A walk", kind: "prose", body: "Text.", auto_checked: true, reviewed_at: null, pulled_at: null, fix_log: [], created_at: iso(T - D), ...extra }],
    questions: Array.from({ length: n }, (_, i) => ({ id: `q${i + 1}`, curriculum_id: "c1", subject: "GAMSAT Section 1", topic: "Prose", subtopic: "Modern", passage_id: "P", set_position: i + 1, question: `Q${i + 1}?`, options: ["a", "b", "c", "d"], answer_index: 0, solution: "s", difficulty: 3, skills: ["inference"] })),
    curriculum_hidden_questions: [], question_reports: [], answer_log: [], gamsat_set_log: [],
  } };
}

test("hidden reasons are the three the spec names", () => {
  assert.deepEqual([...HIDDEN_REASONS], ["retired_spot_check", "pulled_back", "auto_removed"]);
});

test("hidden questions are refused to students", async () => {
  const w = world();
  w.tables.curriculum_hidden_questions.push({ curriculum_id: "c1", question_id: "q1", reason: "pulled_back" });
  w.tables.curriculum_hidden_questions.push({ curriculum_id: "c1", question_id: "q2", reason: "off_course" });
  const db = fakeSupabase(w);
  assert.deepEqual([...(await hiddenIds(db, ["q1", "q2", "q3"]))], ["q1"], "only the three auto-check reasons");
  assert.deepEqual([...(await visibleTo(db, false, new Set(["q1", "q2", "q3"])))].sort(), ["q2", "q3"]);
  assert.deepEqual([...(await visibleTo(db, true, new Set(["q1", "q2", "q3"])))].sort(), ["q1", "q2", "q3"], "staff still see it");
});

test("three reports pull an unreviewed set; reviewed sets stay", async () => {
  const w = world();
  for (const q of ["q1", "q2", "q2"]) w.tables.question_reports.push({ id: `r${Math.random()}`, question_id: q, reported_at: iso(T - MIN), ai_status: "dismissed" });
  const db = fakeSupabase(w);
  assert.equal(await checkReportPullBack(db, "q2"), true);
  assert.ok(w.tables.passages[0].pulled_at);
  assert.equal(w.tables.curriculum_hidden_questions.filter((h) => h.reason === "pulled_back").length, 4);
  assert.equal(((w.tables.gamsat_set_log[0].fix_log as Obj[])[0]).kind, "pulled");
  assert.equal(w.tables.gamsat_set_log[0].needs_look, true, "an automatic pull asks a reviewer to look");

  const w2 = world(4, { reviewed_at: iso(T - 2 * D) });
  for (const q of ["q1", "q2", "q3"]) w2.tables.question_reports.push({ id: `r${q}`, question_id: q, reported_at: iso(T - MIN) });
  assert.equal(await checkReportPullBack(fakeSupabase(w2), "q1"), false);
  assert.equal(w2.tables.curriculum_hidden_questions.length, 0);

  const w3 = world();
  for (const q of ["q1", "q2"]) w3.tables.question_reports.push({ id: `r${q}`, question_id: q, reported_at: iso(T - MIN) });
  w3.tables.question_reports.push({ id: "before", question_id: "q3", reported_at: iso(T - 2 * D) });
  assert.equal(await checkReportPullBack(fakeSupabase(w3), "q1"), false, "reports from before the set went live don't count");
});

test("a wrong key after 20 answers pulls the set", async () => {
  const answers = (n: number, wrongPick: number) => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, user_id: `u${i}`, question_id: "q1", selected: i < wrongPick ? 2 : 0, correct: i >= wrongPick, answered_at: iso(T - (n - i) * MIN) }));
  const w = world();
  w.tables.answer_log.push(...answers(20, 12));
  w.tables.answer_log.push({ id: "redo", user_id: "u0", question_id: "q1", selected: 0, correct: true, answered_at: iso(T) });
  const db = fakeSupabase(w);
  assert.equal(await checkAnswerPullBack(db, "q1"), true);
  assert.ok(w.tables.passages[0].pulled_at);

  const w2 = world();
  w2.tables.answer_log.push(...answers(19, 12));
  assert.equal(await checkAnswerPullBack(fakeSupabase(w2), "q1"), false, "not checked before 20");
  const w3 = world();
  w3.tables.answer_log.push(...answers(21, 15));
  assert.equal(await checkAnswerPullBack(fakeSupabase(w3), "q1"), false, "21 isn't a checkpoint");
  const w4 = world();
  w4.tables.answer_log.push(...answers(20, 8));
  assert.equal(await checkAnswerPullBack(fakeSupabase(w4), "q1"), false, "the key is still the most picked");
});

test("report fixes rewrite keys and log them", async () => {
  const w = world();
  w.tables.question_reports.push({ id: "rep", question_id: "q1", ai_status: "pending" });
  const db = fakeSupabase(w);
  let seen = "";
  await resolveGamsatReport(db, "rep", "q1", { verify: async (q, image) => { seen = q.question + (image || ""); return { verdict: "wrong_answer", correct_index: 2, explanation: "the key is off", solution: "The text says the river ran past the mill, so C." } as never; } });
  assert.match(seen, /A walk/, "the check sees the stimulus");
  const q1 = w.tables.questions.find((q) => q.id === "q1")!;
  assert.equal(q1.answer_index, 2);
  assert.equal(w.tables.question_reports[0].ai_status, "fixed_index");
  const log = w.tables.gamsat_set_log[0].fix_log as Obj[];
  assert.deepEqual([log[0].kind, log[0].questionId, log[0].from, log[0].to, log[0].oldSolution], ["key", "q1", 0, 2, "s"]);
});

test("a correct key dismisses the report", async () => {
  const w = world();
  w.tables.question_reports.push({ id: "rep", question_id: "q1", ai_status: "pending" });
  await resolveGamsatReport(fakeSupabase(w), "rep", "q1", { verify: async () => ({ verdict: "correct", correct_index: null, explanation: "fine" }) as never });
  assert.equal(w.tables.question_reports[0].ai_status, "dismissed");
  assert.equal(w.tables.questions.length, 4);
});

test("hiding never breaks a set", async () => {
  const bad = async () => ({ verdict: "wrong_question", correct_index: null, explanation: "ambiguous" }) as never;
  const w = world(4);
  w.tables.question_reports.push({ id: "rep", question_id: "q4", ai_status: "pending" });
  await resolveGamsatReport(fakeSupabase(w), "rep", "q4", { verify: bad });
  assert.deepEqual(w.tables.curriculum_hidden_questions.map((h) => [h.question_id, h.reason]), [["q4", "auto_removed"]]);
  assert.equal(w.tables.passages[0].pulled_at, null);
  assert.equal(w.tables.questions.length, 4, "nothing is deleted");

  const w2 = world(3);
  w2.tables.question_reports.push({ id: "rep", question_id: "q3", ai_status: "pending" });
  await resolveGamsatReport(fakeSupabase(w2), "rep", "q3", { verify: bad });
  assert.ok(w2.tables.passages[0].pulled_at, "too few left: the whole set is pulled");
  assert.equal(w2.tables.curriculum_hidden_questions.filter((h) => h.reason === "pulled_back").length, 3);

  const w3 = world(5, { parts: [{ label: "II", kind: "prose", body: "More.", from_position: 2 }] });
  w3.tables.question_reports.push({ id: "rep", question_id: "q2", ai_status: "pending" });
  await resolveGamsatReport(fakeSupabase(w3), "rep", "q2", { verify: bad });
  assert.ok(w3.tables.passages[0].pulled_at, "a part starts at that question: the whole set is pulled");
});

test("feedback leaves hidden answers out", async () => {
  const w = world(4);
  Object.assign(w.tables, { profiles: [{ id: "A" }], tutor_students: [], gamsat_targets: [], gamsat_essay_marks: [], writing_attempts: [], mock_attempts: [], mock_papers: [], mock_questions: [] });
  for (let i = 0; i < 4; i++) w.tables.answer_log.push({ id: `x${i}`, user_id: "A", question_id: `q${i + 1}`, correct: true, answered_at: iso(T - D) });
  w.tables.curriculum_hidden_questions.push({ curriculum_id: "c1", question_id: "q1", reason: "retired_spot_check" });
  const db = fakeSupabase(w);
  const r = await gamsatFeedback(db, { userId: "A", isAdmin: false } as never, "A", T);
  assert.equal(((r.body.estimates as Obj).s1 as Obj).answered, 3);
});
