import { test } from "node:test";
import assert from "node:assert/strict";
import { estimatedScore, percentile, cohortScore, overallScore, scoreReasoning, mockResult, COHORT_MIN } from "../src/lib/mock-scoring.ts";
import { voidMockQuestion } from "../src/lib/mock-papers.ts";
import { startMockSitting, saveAnswers, submitCurrent, endMockBreak, saveEssays } from "../src/lib/mock-sitting.ts";
import { sittingWorld } from "./mock-sitting.test.ts";
import { fakeSupabase } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const T0 = 1_800_000_000_000, MIN = 60_000;
const stu = { userId: "stu", isAdmin: false, isTutor: false, isGamsatReviewer: false };

test("the curve hits its points", () => {
  assert.equal(estimatedScore(0.5), 55);
  assert.equal(estimatedScore(0.75), 68);
  assert.equal(estimatedScore(1), 85);
  assert.equal(estimatedScore(0.4), 47.5);
  assert.equal(estimatedScore(0), 20);
});

test("overall weights Section 3 twice", () => {
  assert.equal(overallScore(60, 70, 65), 65);
});

test("cohortScore(50) is 58 and is monotonic", () => {
  assert.equal(Math.round(cohortScore(50) * 1000) / 1000, 58);
  let last = -1;
  for (let p = 0; p <= 100; p += 5) { const s = cohortScore(p); assert.ok(s >= last); last = s; }
  assert.ok(cohortScore(100) <= 100 && cohortScore(0) >= 0);
  assert.equal(percentile(5, [1, 5, 5, 9]), 50);
});

test("voided questions count for nobody", () => {
  const qs = [
    { id: "q1", section: "s1", answer_index: 1, skills: ["tone"] },
    { id: "q2", section: "s1", answer_index: 0, skills: ["tone"], voided_at: "x" },
    { id: "q3", section: "s3", answer_index: 3, skills: ["graphs"] },
  ];
  const r = scoreReasoning(qs, { q1: { choice: 1 }, q2: { choice: 2 }, q3: { choice: 0 } });
  assert.deepEqual(r.s1, { correct: 1, total: 1, p: 1 });
  assert.deepEqual(r.s3, { correct: 0, total: 1, p: 0 });
  assert.deepEqual(r.skills, { tone: { correct: 1, total: 1 }, graphs: { correct: 0, total: 1 } });
});

async function finishReasoning(db: ReturnType<typeof fakeSupabase>, who: typeof stu, choices: Obj) {
  const id = ((await startMockSitting(db, who, "mA", "reasoning", {}, T0)).body.attempt as Obj).id as string;
  await saveAnswers(db, who, id, { section: "s1", answers: choices }, T0 + MIN);
  await submitCurrent(db, who, id, T0 + 2 * MIN);
  await endMockBreak(db, who, id, T0 + 3 * MIN);
  await saveAnswers(db, who, id, { section: "s3", answers: choices }, T0 + 4 * MIN);
  await submitCurrent(db, who, id, T0 + 5 * MIN);
  return id;
}

test("results show answers only once submitted, and use the curve below the cohort threshold", async () => {
  const w = sittingWorld();
  const db = fakeSupabase(w);
  const id = ((await startMockSitting(db, stu, "mA", "reasoning", {}, T0)).body.attempt as Obj).id as string;
  const early = await mockResult(db, stu, id, T0 + MIN);
  assert.equal(early.status, 200);
  assert.equal(JSON.stringify(early.body).includes("answer_index"), false, "nothing is revealed mid-section");
  await saveAnswers(db, stu, id, { section: "s1", answers: { q1: { choice: 1 }, q2: { choice: 3 } } }, T0 + MIN);
  await submitCurrent(db, stu, id, T0 + 2 * MIN);
  const mid = await mockResult(db, stu, id, T0 + 3 * MIN);
  const review = mid.body.review as Array<{ id: string; answer_index: number; your_choice: number | null }>;
  assert.deepEqual(review.map((r) => [r.id, r.answer_index, r.your_choice]), [["q1", 1, 1], ["q2", 0, 3]], "Section 1 reviewed after it was submitted; Section 3 not yet");
  const s1 = (mid.body.scores as Obj).s1 as Obj;
  assert.deepEqual([s1.correct, s1.total, s1.score, s1.method], [1, 2, 55, "estimated"]);
});

test("cohort scaling starts at 50 finished first attempts and ignores staff and retakes", async () => {
  const w = sittingWorld();
  // 49 candidates with full access, plus a reviewer.
  for (let i = 0; i < 49; i++) {
    w.tables.profiles.push({ id: `c${i}` });
    w.tables.user_subscriptions.push({ user_id: `c${i}`, subject_name: "GAMSAT Section 1", stage: "", active: true }, { user_id: `c${i}`, subject_name: "GAMSAT Section 3", stage: "", active: true });
  }
  w.tables.profiles.push({ id: "rev", is_gamsat_reviewer: true });
  w.tables.user_subscriptions.push({ user_id: "rev", subject_name: "GAMSAT Section 1", stage: "", active: true }, { user_id: "rev", subject_name: "GAMSAT Section 3", stage: "", active: true });
  const db = fakeSupabase(w);
  for (let i = 0; i < 49; i++) await finishReasoning(db, { ...stu, userId: `c${i}` }, { q1: { choice: i % 2 ? 1 : 0 }, q2: { choice: 0 }, q3: { choice: 3 } });
  await finishReasoning(db, { ...stu, userId: "rev" }, { q1: { choice: 1 }, q2: { choice: 0 }, q3: { choice: 3 } });
  const mine = await finishReasoning(db, stu, { q1: { choice: 1 }, q2: { choice: 0 }, q3: { choice: 3 } });
  assert.equal(COHORT_MIN, 50);
  const r = await mockResult(db, stu, mine, T0 + 6 * MIN);
  const s1 = (r.body.scores as Obj).s1 as Obj;
  assert.equal(s1.method, "scaled", "49 candidates + me = 50 (the reviewer doesn't count)");
  assert.equal(s1.cohort, 50);
  assert.ok((s1.percentile as number) > 50);
  // A retake shows its own scores but no overall and never joins the cohort.
  const retakeId = ((await startMockSitting(db, stu, "mA", "reasoning", { retake: true }, T0 + 7 * MIN)).body.attempt as Obj).id as string;
  await submitCurrent(db, stu, retakeId, T0 + 8 * MIN);
  const rr = await mockResult(db, stu, retakeId, T0 + 9 * MIN);
  assert.equal(rr.body.retake, true);
  assert.equal((rr.body as Obj).overall, null);
});

test("a failed essay mark is retried later", async () => {
  const w = sittingWorld();
  const db = fakeSupabase(w);
  const id = ((await startMockSitting(db, stu, "mA", "writing", {}, T0)).body.attempt as Obj).id as string;
  await saveEssays(db, stu, id, { A: "An essay about power.", B: "" }, T0 + MIN);
  await submitCurrent(db, stu, id, T0 + 2 * MIN);
  let calls = 0;
  const failing = { mark: async () => { calls++; throw new Error("timeout"); } };
  const first = await mockResult(db, stu, id, T0 + 3 * MIN, failing);
  const essays = (first.body.essays as Obj);
  assert.equal((essays.A as Obj).band, null);
  assert.equal((essays.A as Obj).pending, true);
  assert.equal((essays.B as Obj).band, 0, "an empty task scores 0 without marking");
  assert.equal(calls, 1);
  const ok = { mark: async () => ({ overallImpression: "Good.", band: 66 }) };
  const second = await mockResult(db, stu, id, T0 + 4 * MIN, ok);
  assert.equal(((second.body.essays as Obj).A as Obj).band, 66);
  assert.equal(((second.body.scores as Obj).s2 as Obj).score, 33);
});

test("the overall appears once both first sittings are finished", async () => {
  const w = sittingWorld();
  const db = fakeSupabase(w);
  const rid = await finishReasoning(db, stu, { q1: { choice: 1 }, q2: { choice: 0 }, q3: { choice: 3 } });
  const before = await mockResult(db, stu, rid, T0 + 6 * MIN);
  assert.equal(before.body.overall, null);
  const wid = ((await startMockSitting(db, stu, "mA", "writing", {}, T0)).body.attempt as Obj).id as string;
  await saveEssays(db, stu, wid, { A: "Essay A.", B: "Essay B." }, T0 + MIN);
  await submitCurrent(db, stu, wid, T0 + 2 * MIN);
  const after = await mockResult(db, stu, rid, T0 + 7 * MIN, { mark: async () => ({ overallImpression: "Fine.", band: 60 }) });
  // s1 = 2/2 → 85, s3 = 1/1 → 85, s2 = 60 → (85 + 60 + 170) / 4 = 78.75
  assert.equal((after.body.overall as Obj).score, 78.75);
});

test("voiding a question re-scores every attempt", async () => {
  const w = sittingWorld();
  const db = fakeSupabase(w);
  const rid = await finishReasoning(db, stu, { q1: { choice: 1 }, q2: { choice: 3 }, q3: { choice: 3 } });
  await mockResult(db, stu, rid, T0 + 6 * MIN);
  assert.equal(((w.tables.mock_attempts[0].scores as Obj).s1 as Obj).correct, 1);
  assert.equal((await voidMockQuestion(db, { isAdmin: false }, "q2")).status, 403);
  assert.equal((await voidMockQuestion(db, { isAdmin: true }, "q2")).status, 200);
  const s1 = (w.tables.mock_attempts[0].scores as Obj).s1 as Obj;
  assert.deepEqual([s1.correct, s1.total], [1, 1]);
});
