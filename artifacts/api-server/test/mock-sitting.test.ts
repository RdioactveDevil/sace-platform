import { test } from "node:test";
import assert from "node:assert/strict";
import { MOCK_FORMAT, startState, settle, canSave, submitSection, endBreak, studentQuestion, canSitMocks,
  startMockSitting, saveAnswers, submitCurrent, endMockBreak, saveEssays, listMocksFor } from "../src/lib/mock-sitting.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const MIN = 60_000;
const T0 = 1_800_000_000_000;

export const sittingWorld = (): FakeDb => ({ tables: {
  curricula: [{ id: "c1", name: "GAMSAT Section 1", level_label: "GAMSAT" }, { id: "c3", name: "GAMSAT Section 3", level_label: "GAMSAT" }],
  user_subscriptions: [
    { user_id: "stu", subject_name: "GAMSAT Section 1", stage: "GAMSAT", active: true },
    { user_id: "stu", subject_name: "GAMSAT Section 3", stage: "", active: true },
    { user_id: "half", subject_name: "GAMSAT Section 1", stage: "GAMSAT", active: true },
  ],
  profiles: [{ id: "stu" }, { id: "half" }, { id: "other" }],
  mock_papers: [{ id: "mA", name: "Mock A", status: "live", theme_a_id: "ta", theme_b_id: "tb", item_order: { s1: ["q1", "q2"], s3: ["q3"] } }],
  mock_passages: [{ id: "mp1", paper_id: "mA", kind: "prose", title: "A text", body: "Words." }],
  mock_questions: [
    { id: "q1", paper_id: "mA", section: "s1", mock_passage_id: "mp1", set_position: 1, question: "One?", options: ["a", "b", "c", "d"], answer_index: 1, solution: "Because.", checks: { answer: { verdict: "correct" } }, source_draft_id: "d1", skills: ["tone"] },
    { id: "q2", paper_id: "mA", section: "s1", mock_passage_id: "mp1", set_position: 2, question: "Two?", options: ["a", "b", "c", "d"], answer_index: 0, solution: "So.", source_draft_id: "d2" },
    { id: "q3", paper_id: "mA", section: "s3", mock_passage_id: null, set_position: 1, question: "Three?", options: ["a", "b", "c", "d"], answer_index: 3, solution: "Calc.", source_draft_id: "d3" },
  ],
  writing_themes: [
    { id: "ta", task: "A", theme: "Power", status: "approved", mock_paper_id: "mA", quotes: [1, 2, 3, 4].map((i) => ({ text: `a${i}`, attribution: `p${i}`, verified: true })) },
    { id: "tb", task: "B", theme: "Memory", status: "approved", mock_paper_id: "mA", quotes: [1, 2, 3, 4].map((i) => ({ text: `b${i}`, attribution: `p${i}`, verified: true })) },
  ],
  mock_attempts: [],
} });
const stu = { userId: "stu", isAdmin: false, isTutor: false, isGamsatReviewer: false };

test("the format matches test day", () => {
  assert.deepEqual(MOCK_FORMAT, { writing: { minutes: 65 }, s1: { minutes: 100, questions: 62 }, break: { minutes: 30 }, s3: { minutes: 150, questions: 75 }, graceSeconds: 10 });
});

test("the server's deadline can't be stretched", async () => {
  const s = startState("reasoning", T0);
  assert.equal(s.section, "s1");
  assert.equal(s.sections.s1.deadline, T0 + 100 * MIN);
  assert.equal(canSave(s, "s1", T0 + 100 * MIN + 5_000), true, "within the 10 s grace");
  assert.equal(canSave(s, "s1", T0 + 100 * MIN + 11_000), false);
  const w = sittingWorld();
  const db = fakeSupabase(w);
  const a = await startMockSitting(db, stu, "mA", "reasoning", {}, T0);
  assert.equal(a.status, 200);
  const id = (a.body.attempt as Obj).id as string;
  const resumed = await startMockSitting(db, stu, "mA", "reasoning", {}, T0 + 50 * MIN);
  assert.equal(((resumed.body.attempt as Obj).state as { sections: { s1: { deadline: number } } }).sections.s1.deadline, T0 + 100 * MIN);
  assert.equal((await saveAnswers(db, stu, id, { section: "s1", answers: { q1: { choice: 1 } } }, T0 + 60 * MIN)).status, 200);
  assert.equal((await saveAnswers(db, stu, id, { section: "s1", answers: { q2: { choice: 0 } } }, T0 + 100 * MIN + 11_000)).status, 409);
  assert.deepEqual(w.tables.mock_attempts[0].answers, { q1: { choice: 1, flagged: false } });
});

test("a section past its deadline submits itself and the break follows", () => {
  const s = settle(startState("reasoning", T0), T0 + 101 * MIN);
  assert.equal(s.section, "break");
  assert.equal(s.sections.s1.submittedAt, T0 + 100 * MIN);
  assert.equal(s.sections.break.deadline, T0 + 130 * MIN);
  const later = settle(s, T0 + 131 * MIN);
  assert.equal(later.section, "s3");
  assert.equal(later.sections.s3.deadline, T0 + 130 * MIN + 150 * MIN);
  assert.equal(settle(later, T0 + 400 * MIN).section, "done");
});

test("ending the break early starts Section 3 now", () => {
  const s = submitSection(startState("reasoning", T0), T0 + 90 * MIN);
  assert.equal(s.section, "break");
  const b = endBreak(s, T0 + 95 * MIN);
  assert.equal(b.section, "s3");
  assert.equal(b.sections.s3.startedAt, T0 + 95 * MIN);
  assert.equal(b.sections.s3.deadline, T0 + 95 * MIN + 150 * MIN);
});

test("students never get answers before submitting", async () => {
  const w = sittingWorld();
  const r = await startMockSitting(fakeSupabase(w), stu, "mA", "reasoning", {}, T0);
  const json = JSON.stringify(r.body);
  for (const k of ["answer_index", "solution", "checks", "source_draft_id"]) assert.ok(!json.includes(`"${k}"`), `content has ${k}`);
  const content = r.body.content as { questions: Obj[]; passages: Obj[] };
  assert.deepEqual(content.questions.map((q) => q.id), ["q1", "q2"], "only Section 1, in paper order");
  assert.equal(content.questions[0].unit_size, 2);
  assert.equal(content.passages.length, 1);
  assert.deepEqual(Object.keys(studentQuestion({ id: "x", question: "q", options: [], answer_index: 0, solution: "s", checks: {} }, 1)).sort(), ["diagram", "graph", "id", "image_url", "mock_passage_id", "options", "question", "set_position", "table_data", "unit_size"].sort());
  // Writing content is the two themes.
  const wr = await startMockSitting(fakeSupabase(w), stu, "mA", "writing", {}, T0);
  const themes = (wr.body.content as { tasks: Array<{ task: string; prompt: string }> }).tasks;
  assert.deepEqual(themes.map((t) => t.task), ["A", "B"]);
  assert.match(themes[0].prompt, /^Power\n- "a1" — p1/);
});

test("only entitled students can sit a mock", async () => {
  const w = sittingWorld();
  const db = fakeSupabase(w);
  assert.equal(await canSitMocks(stu, db), true);
  assert.equal(await canSitMocks({ ...stu, userId: "half" }, db), false);
  assert.equal(await canSitMocks({ ...stu, userId: "other", isTutor: true }, db), true);
  assert.equal((await startMockSitting(db, { ...stu, userId: "half" }, "mA", "reasoning", {}, T0)).status, 403);
  const list = await listMocksFor(db, stu, T0);
  assert.equal(list.eligible, true);
  assert.deepEqual(list.mocks.map((m) => [m.id, m.sittings.writing.status, m.sittings.reasoning.status]), [["mA", "not_started", "not_started"]]);
});

test("someone else's attempt is refused", async () => {
  const w = sittingWorld();
  const db = fakeSupabase(w);
  const a = await startMockSitting(db, stu, "mA", "reasoning", {}, T0);
  const id = (a.body.attempt as Obj).id as string;
  const intruder = { ...stu, userId: "other" };
  assert.equal((await saveAnswers(db, intruder, id, { section: "s1", answers: { q1: { choice: 0 } } }, T0)).status, 404);
  assert.equal((await submitCurrent(db, intruder, id, T0)).status, 404);
});

test("answers outside the current section are ignored, and finishing marks the attempt", async () => {
  const w = sittingWorld();
  const db = fakeSupabase(w);
  const id = ((await startMockSitting(db, stu, "mA", "reasoning", {}, T0)).body.attempt as Obj).id as string;
  await saveAnswers(db, stu, id, { section: "s1", answers: { q3: { choice: 3 }, q1: { choice: 2, flagged: true } } }, T0 + MIN);
  assert.deepEqual(w.tables.mock_attempts[0].answers, { q1: { choice: 2, flagged: true } });
  await submitCurrent(db, stu, id, T0 + 2 * MIN);
  await endMockBreak(db, stu, id, T0 + 3 * MIN);
  const s3 = await startMockSitting(db, stu, "mA", "reasoning", {}, T0 + 4 * MIN);
  assert.deepEqual((s3.body.content as { questions: Obj[] }).questions.map((q) => q.id), ["q3"]);
  await submitCurrent(db, stu, id, T0 + 5 * MIN);
  assert.ok(w.tables.mock_attempts[0].finished_at);
  // A finished sitting hands back the finished attempt; sitting again needs an explicit retake, which is not a first attempt.
  const again = await startMockSitting(db, stu, "mA", "reasoning", {}, T0 + 6 * MIN);
  assert.equal(again.status, 200);
  assert.equal((again.body.attempt as Obj).id, id);
  assert.equal(w.tables.mock_attempts.length, 1);
  const retake = await startMockSitting(db, stu, "mA", "reasoning", { retake: true }, T0 + 6 * MIN);
  assert.equal(retake.status, 200);
  assert.equal(w.tables.mock_attempts[1].first_attempt, false);
});

test("essays save within the writing clock", async () => {
  const w = sittingWorld();
  const db = fakeSupabase(w);
  const id = ((await startMockSitting(db, stu, "mA", "writing", {}, T0)).body.attempt as Obj).id as string;
  assert.equal((await saveEssays(db, stu, id, { A: "My essay." }, T0 + 30 * MIN)).status, 200);
  assert.equal((await saveEssays(db, stu, id, { B: "Late." }, T0 + 66 * MIN)).status, 409);
  assert.deepEqual(w.tables.mock_attempts[0].essays, { A: { text: "My essay." } });
});
