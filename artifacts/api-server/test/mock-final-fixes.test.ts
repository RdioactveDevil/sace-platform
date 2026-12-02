import { test } from "node:test";
import assert from "node:assert/strict";
import { mockResult } from "../src/lib/mock-scoring.ts";
import { startMockSitting, saveAnswers, submitCurrent, endMockBreak } from "../src/lib/mock-sitting.ts";
import { MOCK_BLUEPRINT, roomFor, suggestMock, mockUnits, removeMockUnit } from "../src/lib/mock-papers.ts";
import { sittingWorld } from "./mock-sitting.test.ts";
import { mockWorld } from "./mock-papers.test.ts";
import { fakeSupabase } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const T0 = 1_800_000_000_000, MIN = 60_000;
const stu = { userId: "stu", isAdmin: false, isTutor: false, isGamsatReviewer: false };

test("per-skill results never hint at answers before a section is submitted", async () => {
  const w = sittingWorld();
  const db = fakeSupabase(w);
  const id = ((await startMockSitting(db, stu, "mA", "reasoning", {}, T0)).body.attempt as Obj).id as string;
  const seen: unknown[] = [];
  for (const choice of [0, 1, 2, 3]) {
    await saveAnswers(db, stu, id, { section: "s1", answers: { q1: { choice } } }, T0 + MIN);
    const r = await mockResult(db, stu, id, T0 + MIN);
    seen.push(JSON.stringify(r.body.skills ?? {}) + JSON.stringify((w.tables.mock_attempts[0].scores as Obj | undefined)?.skills ?? {}));
  }
  assert.equal(new Set(seen).size, 1, "nothing in the result changes with the chosen option mid-section");
  await saveAnswers(db, stu, id, { section: "s1", answers: { q1: { choice: 1 } } }, T0 + MIN);
  await submitCurrent(db, stu, id, T0 + 2 * MIN);
  const after = await mockResult(db, stu, id, T0 + 3 * MIN);
  assert.deepEqual((after.body.skills as Obj).tone, { correct: 1, total: 1 });
});

test("a finished sitting hands back its finished attempt, so the screen can show results", async () => {
  const w = sittingWorld();
  const db = fakeSupabase(w);
  const id = ((await startMockSitting(db, stu, "mA", "reasoning", {}, T0)).body.attempt as Obj).id as string;
  // Time runs out on everything while the tab is closed: the next start returns the finished attempt.
  const late = await startMockSitting(db, stu, "mA", "reasoning", {}, T0 + 400 * MIN);
  assert.equal(late.status, 200);
  assert.equal((late.body.attempt as Obj).id, id);
  assert.ok((late.body.attempt as Obj).finished_at);
  assert.equal(w.tables.mock_attempts.length, 1, "no new attempt is started");
  // A retake, once finished, is the one handed back.
  const rid = ((await startMockSitting(db, stu, "mA", "reasoning", { retake: true }, T0 + 401 * MIN)).body.attempt as Obj).id as string;
  await submitCurrent(db, stu, rid, T0 + 402 * MIN);
  await endMockBreak(db, stu, rid, T0 + 403 * MIN);
  await submitCurrent(db, stu, rid, T0 + 404 * MIN);
  const again = await startMockSitting(db, stu, "mA", "reasoning", {}, T0 + 405 * MIN);
  assert.equal(again.status, 200);
  assert.equal((again.body.attempt as Obj).id, rid);
  assert.equal(w.tables.mock_attempts.length, 2);
});

test("a mock section never takes more than its exact total, and is only suggested below blueprint", () => {
  // Section 1 at 61 of 62: Poetry (blueprint 7) has topic room, but the section has room for one only.
  const nearlyFull = { s1: { ...MOCK_BLUEPRINT.s1, Poetry: 6 }, s3: {} };
  assert.equal(roomFor(nearlyFull as never, MOCK_BLUEPRINT, "s1", "Poetry", 1), true);
  assert.equal(roomFor(nearlyFull as never, MOCK_BLUEPRINT, "s1", "Poetry", 2), false);
  const atBlueprint = [{ id: "mA", status: "draft", fill: { s1: { Poetry: 7 }, s3: {} }, blueprint: MOCK_BLUEPRINT }];
  assert.equal(suggestMock(atBlueprint as never, "s1", "Poetry"), null, "a topic already at blueprint isn't suggested");
});

test("an admin can take a unit back out of a draft mock", async () => {
  const w = mockWorld();
  w.tables.mock_passages.push({ id: "mp1", paper_id: "mA", kind: "poem", title: "One" });
  for (const n of [1, 2, 3]) w.tables.mock_questions.push({ id: `x${n}`, paper_id: "mA", section: "s1", topic: "Poetry", mock_passage_id: "mp1", question: "q", options: [], answer_index: 0, difficulty: 3 });
  w.tables.mock_questions.push({ id: "solo", paper_id: "mA", section: "s1", topic: "Prose", mock_passage_id: null, question: "Alone?", options: [], answer_index: 0, difficulty: 3 });
  const db = fakeSupabase(w);
  const units = await mockUnits(db, "mA");
  assert.deepEqual(units.map((u) => [u.key, u.topic, u.count, u.title]).sort(), [["mp1", "Poetry", 3, "One"], ["solo", "Prose", 1, "Alone?"]]);
  assert.equal((await removeMockUnit(db, { isAdmin: false }, "mA", "mp1")).status, 403);
  const r = await removeMockUnit(db, { isAdmin: true }, "mA", "mp1");
  assert.equal(r.status, 200);
  assert.deepEqual(w.tables.mock_questions.map((q) => q.id), ["solo"]);
  assert.equal(w.tables.mock_passages.length, 0);
  assert.equal(w.tables.mock_papers[0].fill_version, 1, "the fill version moves on");
  assert.equal((await removeMockUnit(db, { isAdmin: true }, "mA", "solo")).status, 200);
  assert.equal(w.tables.mock_questions.length, 0);
  w.tables.mock_papers[0].status = "live";
  assert.equal((await removeMockUnit(db, { isAdmin: true }, "mA", "anything")).status, 409, "a live paper is fixed");
});
