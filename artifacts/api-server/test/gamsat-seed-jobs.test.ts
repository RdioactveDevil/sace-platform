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
  // A first batch sets the baseline; two empty batches in a row after it skip the topic; then nothing is left.
  for (let i = 0; i < 4; i++) await seedChainStep(db, "c1", token, T + i * 5 * MIN, { produce: async () => null, next, sleep: async () => {} });
  const job = w.tables.gamsat_seed_jobs[0];
  assert.deepEqual(job.skip, ["Prose"]);
  assert.equal(job.active, false, "nothing left to seed");
  assert.match(String(job.note), /Prose/);
  assert.equal(handed.length, 3, "no hand-on after the last step");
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

// ── Review fixes ──
import { handOn, continueSeedJob } from "../src/lib/gamsat-seed-jobs.ts";

test("a second start is refused while a job runs, but a stalled job can be resumed", async () => {
  const w = world();
  const db = fakeSupabase(w);
  await startSeedJob(db, adm, { curriculumId: "c1" }, T);
  assert.equal((await startSeedJob(db, adm, { curriculumId: "c1" }, T + MIN)).status, 409);
  assert.equal((await startSeedJob(db, adm, { curriculumId: "c1" }, T + SEED_STALL_MS + 2 * MIN)).status, 200, "stalled: resume");
  const svc = await startSeedJob(fakeSupabase(world()), { userId: "service", isAdmin: true, isTutor: false, isGamsatReviewer: false }, { curriculumId: "c1" }, T);
  assert.equal(svc.status, 200);
});

test("a step that keeps failing stops the job after three tries, with a pause between", async () => {
  const w = world();
  const db = fakeSupabase(w);
  const { token } = (await startSeedJob(db, adm, { curriculumId: "c1" }, T)).body as { token: string };
  const handed: string[] = [], slept: number[] = [];
  const deps = { step: async () => { throw new Error("db down"); }, next: async (t: string) => { handed.push(t); }, sleep: async (ms: number) => { slept.push(ms); } };
  for (let i = 0; i < 3; i++) await seedChainStep(db, "c1", token, T, deps as never);
  const job = w.tables.gamsat_seed_jobs[0];
  assert.equal(job.active, false);
  assert.match(String(job.note), /3 failed batches/);
  assert.equal(handed.length, 2);
  assert.ok(slept.length >= 2 && slept.every((ms) => ms >= 30_000));
});

test("one empty batch doesn't skip a topic; two in a row do; busy counts reset on progress", async () => {
  const w = world();
  const db = fakeSupabase(w);
  const { token } = (await startSeedJob(db, adm, { curriculumId: "c1" }, T)).body as { token: string };
  const replies = [
    { topic: "Prose", liveSets: 2, target: 30 }, { topic: "Prose", liveSets: 2, target: 30 },
    { topic: "Prose", liveSets: 4, target: 30 }, { topic: "Prose", liveSets: 4, target: 30 }, { topic: "Prose", liveSets: 4, target: 30 },
  ];
  let i = 0;
  const deps = { step: async () => ({ status: 200, body: replies[i++] }), next: async () => {}, sleep: async () => {} };
  for (let k = 0; k < 3; k++) await seedChainStep(db, "c1", token, T, deps as never);
  assert.deepEqual(w.tables.gamsat_seed_jobs[0].skip, [], "one empty batch, then progress");
  for (let k = 0; k < 2; k++) await seedChainStep(db, "c1", token, T, deps as never);
  assert.deepEqual(w.tables.gamsat_seed_jobs[0].skip, ["Prose"], "two empty in a row");

  const w2 = world();
  const db2 = fakeSupabase(w2);
  const t2 = ((await startSeedJob(db2, adm, { curriculumId: "c1" }, T)).body as { token: string }).token;
  const busyThenWork = [
    { topic: "Prose", busy: true, liveSets: 0, target: 30 }, { topic: "Prose", busy: true, liveSets: 0, target: 30 },
    { topic: "Prose", liveSets: 2, target: 30 }, { topic: "Prose", busy: true, liveSets: 2, target: 30 }, { topic: "Prose", busy: true, liveSets: 2, target: 30 },
  ];
  let j = 0;
  for (let k = 0; k < 5; k++) await seedChainStep(db2, "c1", t2, T, { step: async () => ({ status: 200, body: busyThenWork[j++] }), next: async () => {}, sleep: async () => {} } as never);
  assert.deepEqual(w2.tables.gamsat_seed_jobs[0].skip, [], "busy count restarts after progress");
});

test("a topic that can't be generated is skipped, not the end of the job", async () => {
  const w = world();
  const db = fakeSupabase(w);
  const { token } = (await startSeedJob(db, adm, { curriculumId: "c1" }, T)).body as { token: string };
  const handed: string[] = [];
  await seedChainStep(db, "c1", token, T, { step: async () => ({ status: 400, body: { error: "Prose isn't set up for generation", topic: "Prose" } }), next: async (t: string) => { handed.push(t); }, sleep: async () => {} } as never);
  const job = w.tables.gamsat_seed_jobs[0];
  assert.equal(job.active, true);
  assert.deepEqual(job.skip, ["Prose"]);
  assert.equal(handed.length, 1);
});

test("the chain hands on to this deployment with its token only, and reports a failed hand-on", async () => {
  const calls: Array<[string, RequestInit]> = [];
  const realFetch = globalThis.fetch;
  const prev = { vercel: process.env.VERCEL_URL, app: process.env.APP_URL };
  process.env.VERCEL_URL = "gradefarm-abc.vercel.app";
  try {
    globalThis.fetch = (async (url: string, init: RequestInit) => { calls.push([url, init]); return new Response("{}", { status: 202 }); }) as never;
    assert.equal(await handOn("c1")("tok"), true);
    assert.equal(calls[0][0], "https://gradefarm-abc.vercel.app/api/admin/gamsat/seed/continue");
    const headers = new Headers(calls[0][1].headers);
    assert.equal(headers.has("authorization"), false, "no key is sent");
    assert.deepEqual(JSON.parse(String(calls[0][1].body)), { curriculumId: "c1", token: "tok" });
    globalThis.fetch = (async () => new Response("no", { status: 401 })) as never;
    assert.equal(await handOn("c1")("tok"), false);
    // In production the chain calls the production domain (deployment URLs can sit behind Vercel's protection).
    process.env.VERCEL_ENV = "production";
    process.env.VERCEL_PROJECT_PRODUCTION_URL = "www.gradefarm.com.au";
    calls.length = 0;
    globalThis.fetch = (async (url: string, init: RequestInit) => { calls.push([url, init]); return new Response("{}", { status: 202 }); }) as never;
    await handOn("c1")("tok");
    assert.equal(calls[0][0], "https://www.gradefarm.com.au/api/admin/gamsat/seed/continue");
  } finally {
    globalThis.fetch = realFetch;
    if (prev.vercel === undefined) delete process.env.VERCEL_URL; else process.env.VERCEL_URL = prev.vercel;
    if (prev.app === undefined) delete process.env.APP_URL; else process.env.APP_URL = prev.app;
    delete process.env.VERCEL_ENV;
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
  }
});

test("only the current job's token continues the chain", async () => {
  const w = world();
  const db = fakeSupabase(w);
  const { token } = (await startSeedJob(db, adm, { curriculumId: "c1" }, T)).body as { token: string };
  assert.equal(await continueSeedJob(db, { curriculumId: "c1", token }), true);
  assert.equal(await continueSeedJob(db, { curriculumId: "c1", token: "guess" }), false);
  assert.equal(await continueSeedJob(db, { curriculumId: "c1" }), false);
  await stopSeedJob(db, adm, { curriculumId: "c1" });
  assert.equal(await continueSeedJob(db, { curriculumId: "c1", token }), false);
});
