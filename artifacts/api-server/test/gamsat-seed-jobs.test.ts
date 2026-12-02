import { test } from "node:test";
import assert from "node:assert/strict";
import { startSeedJob, stopSeedJob, seedJobStatus, seedChainStep, SEED_STALL_MS } from "../src/lib/gamsat-seed-jobs.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const T = Date.UTC(2026, 11, 2, 12, 0, 0), MIN = 60_000;
const ok = { verdict: "correct", explanation: "" };
let n = 0;
const cleanSet = () => { const title = `Set ${n++}`; return {
  unit: { stimulus: { title, kind: "prose", body: `Body of ${title} ${Math.random()}` },
    questions: [1, 2, 3].map((i) => ({ question: `${title} Q${i}?`, options: ["a", "b", "c", "d"], answer_index: 0, solution: "s", difficulty: 3, skills: ["inference"], checks: { answer: ok, exam: null } })) },
  exam: [1, 2, 3].map(() => ({ score: 4, flags: [], note: "" })),
}; };
const world = (): FakeDb => ({ tables: {
  curricula: [{ id: "c1", name: "GAMSAT Section 1", level_label: "GAMSAT" }],
  curriculum_topics: [{ id: "t1", curriculum_id: "c1", name: "Prose", order_index: 0, question_style: "gamsat_text" }, { id: "t3", curriculum_id: "c1", name: "Poetry", order_index: 1, question_style: "gamsat_text" }],
  curriculum_subtopics: [{ id: "s1", topic_id: "t1", name: "Modern", order_index: 0 }, { id: "s3", topic_id: "t3", name: "Lyric", order_index: 0 }],
  passages: [], questions: [], draft_questions: [], mock_passages: [], gamsat_generation_runs: [], curriculum_hidden_questions: [], gamsat_set_log: [], gamsat_seed_jobs: [],
} });
const adm = { userId: "adm", isAdmin: true, isTutor: false, isGamsatReviewer: false };
const stu = { userId: "stu", isAdmin: false, isTutor: false, isGamsatReviewer: false };

test("only admins start or stop seeding, and a start makes one active job with a fresh token", async () => {
  const w = world();
  const db = fakeSupabase(w);
  assert.equal((await startSeedJob(db, stu, { curriculumId: "c1" }, T)).status, 403);
  const a = await startSeedJob(db, adm, { curriculumId: "c1" }, T);
  assert.equal(a.status, 200);
  const token = a.body.token as string;
  assert.ok(token);
  const b = await startSeedJob(db, adm, { curriculumId: "c1" }, T + MIN);
  assert.notEqual(b.body.token, token, "starting again replaces the chain");
  assert.equal(w.tables.gamsat_seed_jobs.length, 1);
  assert.equal(w.tables.gamsat_seed_jobs[0].active, true);
  assert.equal((await stopSeedJob(db, stu, { curriculumId: "c1" })).status, 403);
  await stopSeedJob(db, adm, { curriculumId: "c1" });
  assert.equal(w.tables.gamsat_seed_jobs[0].active, false);
});

test("each step runs one batch, then hands on to the next with the same token", async () => {
  const w = world();
  const db = fakeSupabase(w);
  const { token } = (await startSeedJob(db, adm, { curriculumId: "c1" }, T)).body as { token: string };
  const handed: string[] = [];
  await seedChainStep(db, "c1", token, T, { produce: async () => cleanSet() as never, next: async (t) => { handed.push(t); } });
  assert.deepEqual(handed, [token]);
  assert.equal(w.tables.gamsat_generation_runs.length, 1);
  const job = w.tables.gamsat_seed_jobs[0];
  assert.deepEqual([(job.progress as Obj).topic, (job.progress as Obj).liveSets], ["Prose", 2]);
  assert.ok(job.heartbeat_at);
});

test("an old chain, or a stopped job, does nothing", async () => {
  const w = world();
  const db = fakeSupabase(w);
  const { token } = (await startSeedJob(db, adm, { curriculumId: "c1" }, T)).body as { token: string };
  const handed: string[] = [];
  const next = async (t: string) => { handed.push(t); };
  await seedChainStep(db, "c1", "an-old-token", T, { produce: async () => cleanSet() as never, next });
  await stopSeedJob(db, adm, { curriculumId: "c1" });
  await seedChainStep(db, "c1", token, T, { produce: async () => cleanSet() as never, next });
  assert.deepEqual(handed, []);
  assert.equal(w.tables.gamsat_generation_runs.length, 0);
});

test("a topic that adds nothing twice is skipped, and the job ends when every topic is full", async () => {
  const w = world();
  // Poetry already full; Prose's generator writes nothing.
  for (let s = 0; s < 30; s++) w.tables.questions.push({ id: `po${s}`, curriculum_id: "c1", topic: "Poetry", subtopic_id: "s3", passage_id: `PP${s}`, question: "x" });
  const db = fakeSupabase(w);
  const { token } = (await startSeedJob(db, adm, { curriculumId: "c1" }, T)).body as { token: string };
  const handed: string[] = [];
  const next = async (t: string) => { handed.push(t); };
  for (let i = 0; i < 3; i++) await seedChainStep(db, "c1", token, T + i * 5 * MIN, { produce: async () => null, next });
  const job = w.tables.gamsat_seed_jobs[0];
  assert.deepEqual(job.skip, ["Prose"]);
  assert.equal(job.active, false, "nothing left to seed");
  assert.match(String(job.note), /Prose/);
  assert.equal(handed.length, 2, "no hand-on after the last step");
});

test("status shows progress, and a stalled chain", async () => {
  const w = world();
  const db = fakeSupabase(w);
  await startSeedJob(db, adm, { curriculumId: "c1" }, T);
  await seedChainStep(db, "c1", w.tables.gamsat_seed_jobs[0].token as string, T, { produce: async () => cleanSet() as never, next: async () => {} });
  const fresh = await seedJobStatus(db, adm, "c1", T + MIN);
  assert.equal(fresh.status, 200);
  assert.deepEqual([fresh.body.active, fresh.body.stalled, (fresh.body.progress as Obj).topic], [true, false, "Prose"]);
  const later = await seedJobStatus(db, adm, "c1", Date.parse(String(w.tables.gamsat_seed_jobs[0].heartbeat_at)) + SEED_STALL_MS + 1);
  assert.equal(later.body.stalled, true);
  assert.equal((await seedJobStatus(db, stu, "c1", T)).status, 403);
});
