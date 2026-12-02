import { test } from "node:test";
import assert from "node:assert/strict";
import { practiceSet } from "../src/lib/gamsat-feedback.ts";
import { resetFirstAttempt } from "../src/lib/mock-papers.ts";
import { startMockSitting } from "../src/lib/mock-sitting.ts";
import { sittingWorld } from "./mock-sitting.test.ts";
import { fakeSupabase } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const D = 86_400_000, T = 1_800_000_000_000;
const iso = (ms: number) => new Date(ms).toISOString();
const q = (id: string, passage: string | null, pos: number, tagged: boolean): Obj =>
  ({ id, curriculum_id: "c1", subject: "GAMSAT Section 1", passage_id: passage, set_position: pos, skills: tagged ? ["inference"] : ["main_idea"] });

test("practice picks unseen units first and never splits a unit", async () => {
  const questions = [
    q("p1a", "P1", 1, true), q("p1b", "P1", 2, false), q("p1c", "P1", 3, true), q("p1d", "P1", 4, false),
    q("p2c", "P2", 3, false), q("p2a", "P2", 1, true), q("p2b", "P2", 2, false),
    q("Q", null, 0, true),
    ...[1, 2, 3, 4, 5].map((i) => q(`p3${i}`, "P3", i, true)),
    q("hidden", null, 0, true),
    { ...q("other", null, 0, true), curriculum_id: "c3", subject: "GAMSAT Section 3" },
  ];
  const db = fakeSupabase({ tables: {
    curricula: [{ id: "c1", name: "GAMSAT Section 1", level_label: "GAMSAT" }, { id: "c3", name: "GAMSAT Section 3", level_label: "GAMSAT" }],
    questions,
    curriculum_hidden_questions: [{ curriculum_id: "c1", question_id: "hidden" }],
    answer_log: [
      { user_id: "stu", question_id: "p2a", correct: false, answered_at: iso(T - 3 * D) },
      { user_id: "stu", question_id: "Q", correct: false, answered_at: iso(T - 9 * D) },
      { user_id: "stu", question_id: "Q", correct: true, answered_at: iso(T - 5 * D) },
      { user_id: "other", question_id: "p3", correct: true, answered_at: iso(T - 5 * D) },
    ],
  } });
  const r = await practiceSet(db, "stu", "inference", T);
  assert.deepEqual(r.ids, ["p31", "p32", "p33", "p34", "p35", "p1a", "p1b", "p1c", "p1d", "p2a", "p2b", "p2c"]);
});

test("an unknown skill gives nothing", async () => {
  const db = fakeSupabase({ tables: { curricula: [], questions: [], curriculum_hidden_questions: [], answer_log: [] } });
  assert.deepEqual(await practiceSet(db, "stu", "nonsense", T), { ids: [] });
});

test("a reset first attempt becomes a retake, and the next start is first", async () => {
  const w = sittingWorld();
  const db = fakeSupabase(w);
  const stu = { userId: "stu", isAdmin: false, isTutor: false, isGamsatReviewer: false };
  const first = ((await startMockSitting(db, stu, "mA", "reasoning", {}, T)).body.attempt as Obj).id as string;
  w.tables.mock_attempts[0].finished_at = iso(T);
  assert.equal((await resetFirstAttempt(db, { isAdmin: false }, first)).status, 403);
  const r = await resetFirstAttempt(db, { isAdmin: true }, first);
  assert.equal(r.status, 200);
  assert.equal(w.tables.mock_attempts[0].first_attempt, false);
  assert.equal((await resetFirstAttempt(db, { isAdmin: true }, first)).status, 409);
  assert.equal((await resetFirstAttempt(db, { isAdmin: true }, "missing")).status, 404);
  const again = await startMockSitting(db, stu, "mA", "reasoning", { retake: true }, T + D);
  assert.equal((again.body.attempt as Obj).first_attempt, true);
});
