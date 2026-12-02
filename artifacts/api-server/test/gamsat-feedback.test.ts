import { test } from "node:test";
import assert from "node:assert/strict";
import { gamsatFeedback, setTarget, clearCohortCache } from "../src/lib/gamsat-feedback.ts";
import { percentile } from "../src/lib/mock-scoring.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const D = 86_400_000, MIN = 60_000, T = 1_800_000_000_000;
const iso = (ms: number) => new Date(ms).toISOString();
const who = (db: ReturnType<typeof fakeSupabase>, userId: string, extra: Obj = {}) =>
  ({ userId, isAdmin: false, isTutor: false, isGamsatReviewer: false, admin: db, ...extra }) as never;

/** 60 medium answers per given section, half right (each section estimates to 55). */
function practice(sections: Array<"s1" | "s3">, skill = "inference"): { questions: Obj[]; answers: Obj[] } {
  const questions: Obj[] = [], answers: Obj[] = [];
  for (const sec of sections) {
    for (let i = 0; i < 60; i++) {
      const id = `${sec}-p${i}`;
      questions.push({ id, subject: sec === "s1" ? "GAMSAT Section 1" : "GAMSAT Section 3", skills: sec === "s1" ? [skill] : ["reading_graphs"], difficulty: 3 });
      answers.push({ id: `a-${id}`, user_id: "A", question_id: id, correct: i % 2 === 0, answered_at: iso(T - 5 * D) });
    }
  }
  return { questions, answers };
}

const finishedState = (at: number) => ({ section: "done", sections: {
  s1: { startedAt: at - 300 * MIN, deadline: at - 200 * MIN, submittedAt: at - 200 * MIN },
  break: { startedAt: at - 200 * MIN, deadline: at - 170 * MIN, submittedAt: at - 170 * MIN },
  s3: { startedAt: at - 170 * MIN, deadline: at, submittedAt: at },
} });

function world(extra: Partial<Record<string, Obj[]>> = {}): FakeDb {
  return { tables: {
    profiles: [{ id: "A" }, { id: "B" }, { id: "tut", is_tutor: true }, { id: "tut2", is_tutor: true }, { id: "adm", is_admin: true }],
    tutor_students: [{ tutor_id: "tut", student_id: "A" }],
    questions: [], answer_log: [], gamsat_targets: [], gamsat_essay_marks: [], writing_attempts: [],
    mock_papers: [{ id: "mA", name: "Mock A", status: "live" }], mock_questions: [], mock_attempts: [],
    ...extra,
  } as Record<string, Obj[]> };
}

const reasoningFirst = { id: "r1", user_id: "A", paper_id: "mA", sitting: "reasoning", first_attempt: true, state: finishedState(T - 10 * D), answers: {}, scores: { s1: { score: 60 } }, finished_at: iso(T - 10 * D), created_at: iso(T - 10 * D - 300 * MIN) };

test("only the student, their tutors and admins can see the page", async () => {
  const db = fakeSupabase(world({ mock_attempts: [reasoningFirst] }));
  const own = await gamsatFeedback(db, who(db, "A"), "A", T);
  assert.equal(own.status, 200);
  assert.equal((own.body.viewer as Obj).canEdit, true);
  assert.equal(((own.body.mocks as Obj[])[0].reasoning as Obj).attemptId, "r1");
  const tutor = await gamsatFeedback(db, who(db, "tut", { isTutor: true }), "A", T);
  assert.equal(tutor.status, 200);
  assert.equal((tutor.body.viewer as Obj).canEdit, false);
  assert.equal(((tutor.body.mocks as Obj[])[0].reasoning as Obj).attemptId, undefined, "tutors don't get the results link");
  assert.equal((await gamsatFeedback(db, who(db, "tut2", { isTutor: true }), "A", T)).status, 403);
  assert.equal((await gamsatFeedback(db, who(db, "B"), "A", T)).status, 403);
  const admin = await gamsatFeedback(db, who(db, "adm", { isAdmin: true }), "A", T);
  assert.equal(admin.status, 200);
  assert.equal(((admin.body.mocks as Obj[])[0].reasoning as Obj).attemptId, "r1", "admins get attempt ids, for the reset");
  assert.equal((admin.body.viewer as Obj).isAdmin, true);
});

test("an open mock section counts nowhere", async () => {
  const p = practice(["s1"]);
  // Eight more inference answers, all wrong, so 5 open-mock answers would push the skill over 10.
  const extraQs = Array.from({ length: 8 }, (_, i) => ({ id: `x${i}`, subject: "GAMSAT Section 1", skills: ["tone_attitude"], difficulty: 3 }));
  const extraAs = extraQs.map((q) => ({ id: `a-${q.id}`, user_id: "A", question_id: q.id, correct: false, answered_at: iso(T - 4 * D) }));
  const mockQs = Array.from({ length: 5 }, (_, i) => ({ id: `m${i}`, paper_id: "mA", section: "s1", answer_index: 0, skills: ["tone_attitude"], difficulty: 3 }));
  const open = { id: "open", user_id: "A", paper_id: "mA", sitting: "reasoning", first_attempt: true,
    state: { section: "s1", sections: { s1: { startedAt: T - 10 * MIN, deadline: T + 90 * MIN } } },
    answers: Object.fromEntries(mockQs.map((q) => [q.id, { choice: 0 }])), finished_at: null, created_at: iso(T - 10 * MIN) };
  const base = { questions: [...p.questions, ...extraQs], answer_log: [...p.answers, ...extraAs], mock_questions: mockQs };
  const without = fakeSupabase(world(base));
  const withOpen = fakeSupabase(world({ ...base, mock_attempts: [open] }));
  const a = await gamsatFeedback(without, who(without, "A"), "A", T);
  const b = await gamsatFeedback(withOpen, who(withOpen, "A"), "A", T);
  assert.deepEqual(b.body.skills, a.body.skills);
  assert.deepEqual((b.body.estimates as Obj).s1, (a.body.estimates as Obj).s1);
  assert.equal((b.body.skills as Obj[]).some((s) => s.id === "tone_attitude"), false);
});

test("Section 2 reads server-written marks only", async () => {
  const w = world({
    writing_attempts: [
      { id: "w0", user_id: "A", essay_type: "gamsat_argument", subject: "gamsat", feedback: { overallImpression: "x", band: 99 }, created_at: iso(T - 3 * D) },
      { id: "w1", user_id: "A", essay_type: "gamsat_argument", subject: "gamsat", feedback: { overallImpression: "y" }, created_at: iso(T - 2 * D) },
      { id: "w2", user_id: "A", essay_type: "gamsat_argument", subject: "gamsat", feedback: { overallImpression: "z" }, created_at: iso(T - D) },
    ],
    gamsat_essay_marks: [
      { attempt_id: "w1", user_id: "A", task: "A", band: 60, marked_at: iso(T - 2 * D) },
      { attempt_id: "w2", user_id: "A", task: "A", band: 62, marked_at: iso(T - D) },
    ],
  });
  const db = fakeSupabase(w);
  const r = await gamsatFeedback(db, who(db, "A"), "A", T);
  const s2 = (r.body.estimates as Obj).s2 as Obj;
  assert.equal(s2.score, 61);
  assert.equal(s2.essays, 2);
  const essays = r.body.essays as Obj[];
  assert.deepEqual(essays.map((e) => [e.attemptId, e.band]), [["w2", 62], ["w1", 60], ["w0", null]]);
});

test("estimates end to end", async () => {
  const p = practice(["s1"]);
  const db = fakeSupabase(world({ questions: p.questions, answer_log: p.answers, mock_attempts: [reasoningFirst] }));
  const r = await gamsatFeedback(db, who(db, "A"), "A", T);
  const est = r.body.estimates as Record<string, Obj>;
  assert.deepEqual([est.s1.score, est.s1.basis, est.s1.answered], [0.6 * 60 + 0.4 * 55, "mock+practice", 60]);
  assert.deepEqual([est.s3.score, est.s3.needed], [null, 60]);
  assert.equal(est.overall.score, null);
});

test("the target is the student's own", async () => {
  const p = practice(["s1", "s3"]);
  const w = world({ questions: p.questions, answer_log: p.answers,
    gamsat_essay_marks: [
      { attempt_id: "w1", user_id: "A", task: "A", band: 60, marked_at: iso(T - 2 * D) },
      { attempt_id: "w2", user_id: "A", task: "B", band: 50, marked_at: iso(T - D) },
    ] });
  const db = fakeSupabase(w);
  assert.equal((await setTarget(db, who(db, "A"), { target: 101 })).status, 400);
  assert.equal((await setTarget(db, who(db, "A"), { target: 64.5 })).status, 400);
  assert.equal((await setTarget(db, who(db, "A"), { target: 65 })).status, 200);
  assert.equal((await setTarget(db, who(db, "A"), { target: 66 })).status, 200);
  assert.deepEqual(w.tables.gamsat_targets.map((t) => [t.user_id, t.target]), [["A", 66]]);
  const r = await gamsatFeedback(db, who(db, "A"), "A", T);
  const overall = (r.body.estimates as Record<string, Obj>).overall;
  assert.equal(overall.score, 55);
  assert.equal(overall.gap, 11);
  assert.equal(r.body.target, 66);
});

test("Section 2 and overall percentiles need the cohort", async () => {
  const writing = (user: string, a: number, b: number) => ({ id: `w-${user}`, user_id: user, paper_id: "mA", sitting: "writing", first_attempt: true,
    state: { section: "done", sections: {} }, essays: { A: { text: "t", band: a }, B: { text: "t", band: b } }, finished_at: iso(T - 20 * D), created_at: iso(T - 20 * D) });
  const others = Array.from({ length: 48 }, (_, i) => writing(`c${i}`, 40 + (i % 30), 45 + (i % 20)));
  const mine = writing("A", 64, 60);
  clearCohortCache();
  const db49 = fakeSupabase(world({ mock_attempts: [mine, ...others] }));
  const line49 = ((await gamsatFeedback(db49, who(db49, "A"), "A", T)).body.mocks as Obj[])[0];
  assert.equal((line49.writing as Obj).s2, 62);
  assert.equal((line49.writing as Obj).percentile, undefined);
  const fiftieth = writing("c48", 70, 70);
  const all = [mine, ...others, fiftieth];
  clearCohortCache();
  const db50 = fakeSupabase(world({ mock_attempts: all }));
  const line50 = ((await gamsatFeedback(db50, who(db50, "A"), "A", T)).body.mocks as Obj[])[0];
  const s2s = all.map((a) => ((a.essays.A.band as number) + (a.essays.B.band as number)) / 2);
  assert.equal((line50.writing as Obj).percentile, percentile(62, s2s));
});
