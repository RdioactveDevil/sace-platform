import { test } from "node:test";
import assert from "node:assert/strict";
import { startSeedJob, stopSeedJob, seedJobStatus, seedChainStep, claimSeedStep, SEED_STALL_MS, STEP_LEASE_MS } from "../src/lib/gamsat-seed-jobs.ts";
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
const tokenOf = (w: FakeDb) => String(w.tables.gamsat_seed_jobs[0].token);

test("only admins start or stop seeding; a second start is refused while running, a stalled job resumes", async () => {
  const w = world();
  const db = fakeSupabase(w);
  assert.equal((await startSeedJob(db, stu, { curriculumId: "c1" }, T)).status, 403);
  assert.equal((await startSeedJob(db, adm, { curriculumId: "c1" }, T)).status, 200);
  const first = tokenOf(w);
  assert.equal((await startSeedJob(db, adm, { curriculumId: "c1" }, T + MIN)).status, 409);
  assert.equal((await startSeedJob(db, adm, { curriculumId: "c1" }, T + SEED_STALL_MS + 2 * MIN)).status, 200, "stalled: resume");
  assert.notEqual(tokenOf(w), first, "a resume replaces the token");
  assert.equal(w.tables.gamsat_seed_jobs.length, 1);
  assert.equal((await stopSeedJob(db, stu, { curriculumId: "c1" })).status, 403);
  await stopSeedJob(db, adm, { curriculumId: "c1" });
  assert.equal(w.tables.gamsat_seed_jobs[0].active, false);
  const svc = await startSeedJob(fakeSupabase(world()), { userId: "service", isAdmin: true, isTutor: false, isGamsatReviewer: false }, { curriculumId: "c1" }, T);
  assert.equal(svc.status, 200);
});

test("only one batch runs at a time: a step claims the job, and a stale claim is released", async () => {
  const w = world();
  const db = fakeSupabase(w);
  await startSeedJob(db, adm, { curriculumId: "c1" }, T);
  const token = tokenOf(w);
  assert.equal(await claimSeedStep(db, { curriculumId: "c1", token }, T), true);
  assert.equal(await claimSeedStep(db, { curriculumId: "c1", token }, T + MIN), false, "a batch is already running");
  assert.equal(await claimSeedStep(db, { curriculumId: "c1", token }, T + STEP_LEASE_MS + MIN), true, "an old claim (a step that died) is released");
  assert.equal(await claimSeedStep(db, { curriculumId: "c1", token: "guess" }, T + 20 * MIN), false);
  assert.equal(await claimSeedStep(db, { curriculumId: "c1" }, T + 20 * MIN), false);
  await stopSeedJob(db, adm, { curriculumId: "c1" });
  assert.equal(await claimSeedStep(db, { curriculumId: "c1", token }, T + 30 * MIN), false, "a stopped job");
});

test("a step runs one batch, records progress and releases its claim", async () => {
  const w = world();
  const db = fakeSupabase(w);
  await startSeedJob(db, adm, { curriculumId: "c1" }, T);
  const token = tokenOf(w);
  await claimSeedStep(db, { curriculumId: "c1", token }, T);
  await seedChainStep(db, "c1", token, T, { produce: async () => cleanSet() as never });
  const job = w.tables.gamsat_seed_jobs[0];
  assert.equal(w.tables.gamsat_generation_runs.length, 1);
  assert.deepEqual([(job.progress as Obj).topic, (job.progress as Obj).liveSets], ["Prose", 2]);
  assert.equal(job.step_started_at, null, "the claim is released");
  assert.ok(job.heartbeat_at);
});

test("an old token, or a stopped job, does nothing", async () => {
  const w = world();
  const db = fakeSupabase(w);
  await startSeedJob(db, adm, { curriculumId: "c1" }, T);
  const token = tokenOf(w);
  await seedChainStep(db, "c1", "an-old-token", T, { produce: async () => cleanSet() as never });
  await stopSeedJob(db, adm, { curriculumId: "c1" });
  await seedChainStep(db, "c1", token, T, { produce: async () => cleanSet() as never });
  assert.equal(w.tables.gamsat_generation_runs.length, 0);
});

test("a topic that adds nothing two batches in a row is skipped, and the job ends when every topic is full", async () => {
  const w = world();
  for (let s = 0; s < 30; s++) w.tables.questions.push({ id: `po${s}`, curriculum_id: "c1", topic: "Poetry", subtopic_id: "s3", passage_id: `PP${s}`, question: "x" });
  const db = fakeSupabase(w);
  await startSeedJob(db, adm, { curriculumId: "c1" }, T);
  const token = tokenOf(w);
  for (let i = 0; i < 4; i++) await seedChainStep(db, "c1", token, T + i * 5 * MIN, { produce: async () => null });
  const job = w.tables.gamsat_seed_jobs[0];
  assert.deepEqual(job.skip, ["Prose"]);
  assert.equal(job.active, false, "nothing left to seed");
  assert.match(String(job.note), /Prose/);
});

test("three failed batches in a row stop the job", async () => {
  const w = world();
  const db = fakeSupabase(w);
  await startSeedJob(db, adm, { curriculumId: "c1" }, T);
  const token = tokenOf(w);
  const deps = { step: async () => { throw new Error("db down"); } };
  await seedChainStep(db, "c1", token, T, deps as never);
  assert.equal(w.tables.gamsat_seed_jobs[0].active, true);
  assert.match(String(w.tables.gamsat_seed_jobs[0].note), /trying again/);
  await seedChainStep(db, "c1", token, T, deps as never);
  await seedChainStep(db, "c1", token, T, deps as never);
  assert.equal(w.tables.gamsat_seed_jobs[0].active, false);
  assert.match(String(w.tables.gamsat_seed_jobs[0].note), /3 failed batches/);
});

test("one empty batch doesn't skip a topic; busy counts reset on progress", async () => {
  const w = world();
  const db = fakeSupabase(w);
  await startSeedJob(db, adm, { curriculumId: "c1" }, T);
  const token = tokenOf(w);
  const replies = [{ topic: "Prose", liveSets: 2 }, { topic: "Prose", liveSets: 2 }, { topic: "Prose", liveSets: 4 }, { topic: "Prose", liveSets: 4 }, { topic: "Prose", liveSets: 4 }];
  let i = 0;
  const step = async () => ({ status: 200, body: { target: 30, ...replies[i++] } });
  for (let k = 0; k < 3; k++) await seedChainStep(db, "c1", token, T, { step } as never);
  assert.deepEqual(w.tables.gamsat_seed_jobs[0].skip, []);
  for (let k = 0; k < 2; k++) await seedChainStep(db, "c1", token, T, { step } as never);
  assert.deepEqual(w.tables.gamsat_seed_jobs[0].skip, ["Prose"]);

  const w2 = world();
  const db2 = fakeSupabase(w2);
  await startSeedJob(db2, adm, { curriculumId: "c1" }, T);
  const t2 = tokenOf(w2);
  const busyThenWork = [{ busy: true, liveSets: 0 }, { busy: true, liveSets: 0 }, { liveSets: 2 }, { busy: true, liveSets: 2 }, { busy: true, liveSets: 2 }];
  let j = 0;
  for (let k = 0; k < 5; k++) await seedChainStep(db2, "c1", t2, T, { step: async () => ({ status: 200, body: { topic: "Prose", target: 30, ...busyThenWork[j++] } }) } as never);
  assert.deepEqual(w2.tables.gamsat_seed_jobs[0].skip, []);
});

test("a topic that can't be generated is skipped, not the end of the job", async () => {
  const w = world();
  const db = fakeSupabase(w);
  await startSeedJob(db, adm, { curriculumId: "c1" }, T);
  await seedChainStep(db, "c1", tokenOf(w), T, { step: async () => ({ status: 400, body: { error: "Prose isn't set up for generation", topic: "Prose" } }) } as never);
  const job = w.tables.gamsat_seed_jobs[0];
  assert.equal(job.active, true);
  assert.deepEqual(job.skip, ["Prose"]);
});

test("status shows progress, and a stalled job", async () => {
  const w = world();
  const db = fakeSupabase(w);
  await startSeedJob(db, adm, { curriculumId: "c1" }, T);
  await seedChainStep(db, "c1", tokenOf(w), T, { produce: async () => cleanSet() as never });
  const fresh = await seedJobStatus(db, adm, "c1", T + MIN);
  assert.equal(fresh.status, 200);
  assert.deepEqual([fresh.body.active, fresh.body.stalled, (fresh.body.progress as Obj).topic], [true, false, "Prose"]);
  const later = await seedJobStatus(db, adm, "c1", Date.parse(String(w.tables.gamsat_seed_jobs[0].heartbeat_at)) + SEED_STALL_MS + 1);
  assert.equal(later.body.stalled, true);
  assert.equal((await seedJobStatus(db, stu, "c1", T)).status, 403);
});
