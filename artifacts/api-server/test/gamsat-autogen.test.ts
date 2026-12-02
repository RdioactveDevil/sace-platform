import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveTarget, claimRun, finishRun, runTopUp, SETS_PER_RUN, TOPIC_DAILY_SETS, STUDENT_DAILY_RUNS } from "../src/lib/gamsat-autogen.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const T = Date.UTC(2026, 11, 2, 12, 0, 0), MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

export const autogenWorld = (): FakeDb => ({ tables: {
  curricula: [{ id: "c1", name: "GAMSAT Section 1", level_label: "GAMSAT" }, { id: "v1", name: "VCE Biology", level_label: "VCE" }],
  curriculum_topics: [
    { id: "t1", curriculum_id: "c1", name: "Prose", order_index: 0, question_style: "gamsat_text" },
    { id: "t2", curriculum_id: "c1", name: "Visual", order_index: 1, question_style: "standard" },
    { id: "tv", curriculum_id: "v1", name: "Cells", order_index: 0, question_style: "standard" },
  ],
  curriculum_subtopics: [
    { id: "s1", topic_id: "t1", name: "Modern", order_index: 0 },
    { id: "s2", topic_id: "t2", name: "Artworks", order_index: 0 },
    { id: "sv", topic_id: "tv", name: "Organelles", order_index: 0 },
  ],
  passages: [], questions: [], draft_questions: [], mock_passages: [], gamsat_generation_runs: [], gamsat_set_log: [],
} });

const ok = { verdict: "correct", explanation: "" };
let n = 0;
export const cleanSet = (title = `Set ${n++}`) => ({
  unit: { stimulus: { title, kind: "prose", body: `A distinct passage body ${title} with words of its own ${Math.random()}` },
    questions: [1, 2, 3].map((i) => ({ question: `${title} Q${i}?`, options: ["a", "b", "c", "d"], answer_index: 0, solution: "s", difficulty: 3, skills: ["inference"], checks: { answer: ok, exam: null } })) },
  exam: [1, 2, 3].map(() => ({ score: 4, flags: [], note: "" })),
});

test("resolveTarget only takes GAMSAT topics", async () => {
  const db = fakeSupabase(autogenWorld());
  const t = await resolveTarget(db, "GAMSAT Section 1", "T1.1");
  assert.deepEqual(t && [t.curriculumId, t.topicId, t.subtopicId, t.topic, t.subtopic, t.style], ["c1", "t1", "s1", "Prose", "Modern", "gamsat_text"]);
  assert.equal((await resolveTarget(db, "GAMSAT Section 1", "T2.1"))?.style, "visual");
  assert.equal(await resolveTarget(db, "VCE Biology", "T1.1"), null);
  assert.equal(await resolveTarget(db, "GAMSAT Section 1", "T9.9"), null);
});

test("one run per topic at a time", async () => {
  const db = fakeSupabase(autogenWorld());
  const target = (await resolveTarget(db, "GAMSAT Section 1", "T1.1"))!;
  const a = await claimRun(db, target, "stu", "topup", T);
  assert.equal(a.ok, true);
  assert.deepEqual(await claimRun(db, target, "stu2", "topup", T + MIN), { ok: false, status: "busy" });
  await finishRun(db, (a as { runId: string }).runId, { attempted: 2, live: 2, queued: 0 });
  assert.equal((await claimRun(db, target, "stu2", "topup", T + 2 * MIN)).ok, true);
});

test("a stale run is closed and failed sets count", async () => {
  assert.deepEqual([SETS_PER_RUN, TOPIC_DAILY_SETS, STUDENT_DAILY_RUNS], [2, 40, 10]);
  const w = autogenWorld();
  w.tables.gamsat_generation_runs.push({ id: "old", topic_id: "t1", kind: "topup", triggered_by: "x", started_at: iso(T - 6 * MIN), finished_at: null, sets_attempted: 0 });
  const db = fakeSupabase(w);
  const target = (await resolveTarget(db, "GAMSAT Section 1", "T1.1"))!;
  const fresh = await claimRun(db, target, "stu", "topup", T);
  assert.equal(fresh.ok, true);
  const old = w.tables.gamsat_generation_runs.find((r) => r.id === "old")!;
  assert.ok(old.finished_at);
  assert.equal(old.error, "stale");
  await finishRun(db, (fresh as { runId: string }).runId, { attempted: 2, live: 0, queued: 2 });

  // 39 attempted today in this topic (failed ones included): one more run would pass 40.
  const w2 = autogenWorld();
  w2.tables.gamsat_generation_runs.push({ id: "r", topic_id: "t1", kind: "topup", triggered_by: "x", started_at: iso(T - 60 * MIN), finished_at: iso(T - 59 * MIN), sets_attempted: 39, sets_live: 0, sets_queued: 39 });
  w2.tables.gamsat_generation_runs.push({ id: "yesterday", topic_id: "t1", kind: "topup", triggered_by: "x", started_at: iso(T - 20 * 60 * MIN), finished_at: iso(T - 20 * 60 * MIN), sets_attempted: 40 });
  const db2 = fakeSupabase(w2);
  assert.deepEqual(await claimRun(db2, target, "stu", "topup", T), { ok: false, status: "capped" });
  assert.equal((await claimRun(db2, target, null, "seed", T)).ok, true, "seeding ignores the caps");

  // A student's tenth top-up today is their last.
  const w3 = autogenWorld();
  for (let i = 0; i < 10; i++) w3.tables.gamsat_generation_runs.push({ id: `u${i}`, topic_id: `other${i}`, kind: i % 2 ? "comeback" : "topup", triggered_by: "stu", started_at: iso(T - (i + 1) * MIN), finished_at: iso(T - i * MIN), sets_attempted: 2 });
  const db3 = fakeSupabase(w3);
  assert.deepEqual(await claimRun(db3, target, "stu", "comeback", T), { ok: false, status: "capped" });
  assert.equal((await claimRun(db3, target, "someone-else", "topup", T)).ok, true);
});

test("passing sets go live, failing sets are queued", async () => {
  const w = autogenWorld();
  const db = fakeSupabase(w);
  const target = (await resolveTarget(db, "GAMSAT Section 1", "T1.1"))!;
  const claim = await claimRun(db, target, "stu", "topup", T) as { runId: string };
  const sets = [cleanSet("Live one"), { ...cleanSet("Queued one"), exam: null }];
  let i = 0;
  const r = await runTopUp(db, target, claim.runId, { produce: async () => sets[i++] as never });
  assert.deepEqual([r.attempted, r.live, r.queued], [2, 1, 1]);
  const live = w.tables.passages.find((p) => p.title === "Live one")!;
  const queued = w.tables.passages.find((p) => p.title === "Queued one")!;
  assert.equal(live.auto_checked, true);
  const logOf = (id: unknown) => w.tables.gamsat_set_log.find((l) => l.passage_id === id)!;
  assert.ok((logOf(live.id).gate_report as Obj).questions);
  assert.equal(w.tables.questions.filter((q) => q.passage_id === live.id).length, 3);
  assert.ok(w.tables.questions.filter((q) => q.passage_id === live.id).every((q) => q.curriculum_id === "c1" && q.subtopic_id === "s1"));
  assert.deepEqual(r.liveQuestionIds.sort(), w.tables.questions.filter((q) => q.passage_id === live.id).map((q) => String(q.id)).sort());
  assert.equal(w.tables.draft_questions.filter((d) => d.passage_id === queued.id).length, 3);
  assert.ok(((logOf(queued.id).gate_report as Obj).reasons as string[]).includes("exam_check_failed"));
  const run = w.tables.gamsat_generation_runs[0];
  assert.deepEqual([run.sets_attempted, run.sets_live, run.sets_queued, !!run.finished_at], [2, 1, 1, true]);
});

test("a set that throws still finishes the run", async () => {
  const w = autogenWorld();
  const db = fakeSupabase(w);
  const target = (await resolveTarget(db, "GAMSAT Section 1", "T1.1"))!;
  const claim = await claimRun(db, target, "stu", "topup", T) as { runId: string };
  let i = 0;
  const r = await runTopUp(db, target, claim.runId, { produce: async () => { if (i++ === 0) throw new Error("model down"); return cleanSet("Survivor") as never; } });
  assert.deepEqual([r.attempted, r.live], [2, 1]);
  const run = w.tables.gamsat_generation_runs[0];
  assert.deepEqual([run.sets_attempted, run.sets_live, !!run.finished_at], [2, 1, true]);
});

test("a duplicate of an existing passage or a mock passage is queued, not live", async () => {
  const w = autogenWorld();
  w.tables.mock_passages.push({ id: "mp", paper_id: "mA", title: "Held for a mock", body: "x" });
  const db = fakeSupabase(w);
  const target = (await resolveTarget(db, "GAMSAT Section 1", "T1.1"))!;
  const claim = await claimRun(db, target, "stu", "topup", T) as { runId: string };
  const r = await runTopUp(db, target, claim.runId, { produce: async () => cleanSet("Held for a mock") as never, sets: 1 });
  assert.deepEqual([r.live, r.queued], [0, 1]);
});
