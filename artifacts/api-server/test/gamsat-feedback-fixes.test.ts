import { test } from "node:test";
import assert from "node:assert/strict";
import { gamsatFeedback, practiceSet, clearCohortCache } from "../src/lib/gamsat-feedback.ts";
import { resetFirstAttempt } from "../src/lib/mock-papers.ts";
import { startMockSitting } from "../src/lib/mock-sitting.ts";
import { sittingWorld } from "./mock-sitting.test.ts";
import { fakeSupabase } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const D = 86_400_000, MIN = 60_000, T = 1_800_000_000_000;
const iso = (ms: number) => new Date(ms).toISOString();
const who = (db: unknown, userId: string) => ({ userId, isAdmin: false, isTutor: false, isGamsatReviewer: false, admin: db }) as never;

test("after a reset, a plain start begins a new first attempt", async () => {
  const w = sittingWorld();
  const db = fakeSupabase(w);
  const stu = { userId: "stu", isAdmin: false, isTutor: false, isGamsatReviewer: false };
  const id = ((await startMockSitting(db, stu, "mA", "reasoning", {}, T)).body.attempt as Obj).id as string;
  w.tables.mock_attempts[0].finished_at = iso(T);
  await resetFirstAttempt(db, { isAdmin: true }, id);
  const r = await startMockSitting(db, stu, "mA", "reasoning", {}, T + D);
  assert.equal(r.status, 200);
  assert.equal(r.body.finished, undefined, "it doesn't hand back the old attempt");
  assert.equal((r.body.attempt as Obj).first_attempt, true);
  assert.equal(w.tables.mock_attempts.length, 2);
});

test("practice names the subject its questions come from", async () => {
  const db = fakeSupabase({ tables: {
    curricula: [{ id: "c3", name: "GAMSAT Section 3", level_label: "GAMSAT" }],
    questions: [{ id: "g1", curriculum_id: "c3", passage_id: null, set_position: 0, skills: ["reading_graphs"] }],
    curriculum_hidden_questions: [], answer_log: [],
  } });
  assert.deepEqual(await practiceSet(db, "stu", "reading_graphs", T), { ids: ["g1"], subject: "GAMSAT Section 3" });
});

const state = (at: number) => ({ section: "done", sections: { s1: { startedAt: at - 100 * MIN, deadline: at, submittedAt: at } } });
const reasoning = (id: string, first: boolean, at: number, right: number) => ({
  id, user_id: "A", paper_id: "mA", sitting: "reasoning", first_attempt: first, state: state(at),
  answers: Object.fromEntries([0, 1, 2, 3].map((i) => [`m${i}`, { choice: i < right ? 0 : 1 }])), scores: { s1: { score: 50 } }, finished_at: iso(at), created_at: iso(at - 100 * MIN),
});

test("retakes don't count again toward skills", async () => {
  clearCohortCache();
  const practiceQs = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, subject: "GAMSAT Section 1", skills: ["inference"], difficulty: 3 }));
  const db = fakeSupabase({ tables: {
    profiles: [{ id: "A" }], tutor_students: [], gamsat_targets: [], gamsat_essay_marks: [], writing_attempts: [],
    questions: practiceQs,
    answer_log: practiceQs.map((q) => ({ user_id: "A", question_id: q.id, correct: false, answered_at: iso(T - 5 * D) })),
    mock_papers: [{ id: "mA", name: "Mock A", status: "live" }],
    mock_questions: [0, 1, 2, 3].map((i) => ({ id: `m${i}`, paper_id: "mA", section: "s1", answer_index: 0, skills: ["inference"], difficulty: 3 })),
    mock_attempts: [reasoning("r1", true, T - 20 * D, 1), reasoning("r2", false, T - 10 * D, 4), reasoning("r3", false, T - 5 * D, 4)],
  } });
  const r = await gamsatFeedback(db, who(db, "A"), "A", T);
  const inference = (r.body.skills as Obj[]).find((s) => s.id === "inference")!;
  assert.deepEqual([inference.correct, inference.total], [1, 12]);
});

test("cohorts are fetched once per paper and reused for ten minutes", async () => {
  clearCohortCache();
  const writing = (user: string) => ({ id: `w-${user}`, user_id: user, paper_id: "mA", sitting: "writing", first_attempt: true,
    state: { section: "done", sections: {} }, essays: { A: { band: 60 }, B: { band: 60 } }, finished_at: iso(T - 20 * D), created_at: iso(T - 20 * D) });
  const tables = { profiles: [{ id: "A" }], tutor_students: [], gamsat_targets: [], gamsat_essay_marks: [], writing_attempts: [], questions: [], answer_log: [],
    mock_papers: [{ id: "mA", name: "Mock A", status: "live" }], mock_questions: [],
    mock_attempts: [writing("A"), { ...reasoning("r1", true, T - 20 * D, 2), state: { section: "done", sections: { ...state(T - 20 * D).sections, s3: { startedAt: 0, deadline: T - 20 * D, submittedAt: T - 20 * D } } }, scores: { s1: { score: 50 }, s3: { score: 50 } } }] };
  const base = fakeSupabase({ tables } as never);
  let attemptsQueries = 0;
  const counting = new Proxy(base, { get: (t, k) => (k === "from" ? (name: string) => { if (name === "mock_attempts") attemptsQueries++; return (t as never as { from: (n: string) => unknown }).from(name); } : (t as never as Record<string | symbol, unknown>)[k]) });
  await gamsatFeedback(counting as never, who(counting, "A"), "A", T);
  assert.equal(attemptsQueries, 3, "the student's own attempts, the writing cohort once, the reasoning cohort once");
  attemptsQueries = 0;
  await gamsatFeedback(counting as never, who(counting, "A"), "A", T + 5 * MIN);
  assert.equal(attemptsQueries, 1, "within ten minutes the cohort is reused");
  attemptsQueries = 0;
  await gamsatFeedback(counting as never, who(counting, "A"), "A", T + 11 * MIN);
  assert.equal(attemptsQueries, 3, "after ten minutes it is fetched again");
});
