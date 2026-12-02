import { test } from "node:test";
import assert from "node:assert/strict";
import { topUp, topUpStatus, seedStep, claimRun, resolveTarget, runTopUp } from "../src/lib/gamsat-autogen.ts";
import { resolveGamsatReport, spotCheckList, spotCheckAction } from "../src/lib/gamsat-pullback.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const T = Date.UTC(2026, 11, 2, 12, 0, 0), MIN = 60_000, D = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const ok = { verdict: "correct", explanation: "" };
let n = 0;
const cleanSet = (title = `Set ${n++}`) => ({
  unit: { stimulus: { title, kind: "prose", body: `Body of ${title} ${Math.random()}` },
    questions: [1, 2, 3].map((i) => ({ question: `${title} Q${i}?`, options: ["a", "b", "c", "d"], answer_index: 0, solution: "s", difficulty: 3, skills: ["inference"], checks: { answer: ok, exam: null } })) },
  exam: [1, 2, 3].map(() => ({ score: 4, flags: [], note: "" })),
});
const world = (): FakeDb => ({ tables: {
  curricula: [{ id: "c1", name: "GAMSAT Section 1", level_label: "GAMSAT" }],
  curriculum_topics: [
    { id: "t1", curriculum_id: "c1", name: "Prose", order_index: 0, question_style: "gamsat_text" },
    { id: "t2", curriculum_id: "c1", name: "Visual", order_index: 1, question_style: "standard" },
    { id: "t3", curriculum_id: "c1", name: "Poetry", order_index: 2, question_style: "gamsat_text" },
  ],
  curriculum_subtopics: [{ id: "s1", topic_id: "t1", name: "Modern", order_index: 0 }, { id: "s2", topic_id: "t2", name: "Artworks", order_index: 0 }, { id: "s3", topic_id: "t3", name: "Lyric", order_index: 0 }],
  user_subscriptions: [{ user_id: "stu", subject_name: "GAMSAT Section 1", active: true }],
  passages: [], questions: [], draft_questions: [], mock_passages: [], gamsat_generation_runs: [], curriculum_hidden_questions: [], gamsat_set_log: [], question_reports: [],
} });
const stu = { userId: "stu", isAdmin: false, isTutor: false, isGamsatReviewer: false };
const adm = { userId: "adm", isAdmin: true, isTutor: false, isGamsatReviewer: false };

test("top-up and status rows carry their passage and no answers", async () => {
  const w = world();
  const db = fakeSupabase(w);
  const r = await topUp(db, stu, { subject: "GAMSAT Section 1", topicCode: "T1.1", reason: "low" }, T, { produce: async () => cleanSet() as never });
  const rows = r.body.questions as Obj[];
  assert.equal(rows.length, 6);
  for (const q of rows) {
    assert.ok((q.passage as Obj)?.body, "the passage comes with the question");
    assert.equal("answer_index" in q, false);
    assert.equal("solution" in q, false);
    assert.equal("fix_log" in (q.passage as Obj), false);
  }
  const s = await topUpStatus(db, stu, "GAMSAT Section 1", "T1.1", 0, T);
  assert.ok((s.body.questions as Obj[]).length >= 6);
  assert.ok((s.body.questions as Obj[]).every((q) => (q.passage as Obj)?.body && !("answer_index" in q) && !("solution" in q)));
});

test("the set log is kept off the passages students can read", async () => {
  const w = world();
  const db = fakeSupabase(w);
  await topUp(db, stu, { subject: "GAMSAT Section 1", topicCode: "T1.1", reason: "low" }, T, { produce: async () => cleanSet() as never });
  for (const p of w.tables.passages) { assert.equal("fix_log" in p, false); assert.equal("gate_report" in p, false); }
  assert.equal(w.tables.gamsat_set_log.length, 2);
  assert.ok(w.tables.gamsat_set_log.every((l) => l.gate_report));
});

test("a run that is killed still counts toward the topic's daily cap", async () => {
  const db = fakeSupabase(world());
  const target = (await resolveTarget(db, "GAMSAT Section 1", "T1.1"))!;
  for (let i = 0; i < 20; i++) assert.equal((await claimRun(db, target, `s${i}`, "topup", T - 3 * 60 * MIN + i * 6 * MIN)).ok, true, `claim ${i}`);
  assert.deepEqual(await claimRun(db, target, "s20", "topup", T - 3 * 60 * MIN + 20 * 6 * MIN), { ok: false, status: "capped" });
});

test("visual sets are published as they finish, and a run stops at its deadline", async () => {
  const w = world();
  const db = fakeSupabase(w);
  const visualTarget = (await resolveTarget(db, "GAMSAT Section 1", "T2.1"))!;
  const vClaim = await claimRun(db, visualTarget, "stu", "topup", T) as { runId: string };
  const image = (t: string) => ({ ...cleanSet(t), unit: { ...cleanSet(t).unit, stimulus: { title: t, kind: "image", body: "Look.", image_url: `https://img/${t}.jpg` } } });
  const r = await runTopUp(db, visualTarget, vClaim.runId, { visual: async (_t, _n, onSet) => { await onSet!(image("First") as never); throw new Error("timed out"); } });
  assert.equal(r.live, 1, "the finished set was kept");
  assert.ok(w.tables.gamsat_generation_runs[0].finished_at);

  const target = (await resolveTarget(db, "GAMSAT Section 1", "T1.1"))!;
  const claim = await claimRun(db, target, "stu", "topup", T) as { runId: string };
  const started = Date.now();
  await runTopUp(db, target, claim.runId, { produce: () => new Promise(() => {}) as never, deadlineMs: 50 });
  assert.ok(Date.now() - started < 2000);
  const run = w.tables.gamsat_generation_runs.find((x) => x.id === claim.runId)!;
  assert.ok(run.finished_at);
  assert.equal(run.error, "deadline");
});

test("fixes on reviewed sets show in Spot-check", async () => {
  const w = world();
  w.tables.passages.push({ id: "H", curriculum_id: "c1", title: "Reviewed", kind: "prose", body: "Text.", auto_checked: false, reviewed_at: null, pulled_at: null, created_at: iso(T - D) });
  for (let i = 1; i <= 3; i++) w.tables.questions.push({ id: `h${i}`, curriculum_id: "c1", subject: "GAMSAT Section 1", topic: "Prose", passage_id: "H", set_position: i, question: `Q${i}?`, options: ["a", "b", "c", "d"], answer_index: 0, solution: "s" });
  w.tables.question_reports.push({ id: "rep", question_id: "h2", ai_status: "pending" });
  const db = fakeSupabase(w);
  await resolveGamsatReport(db, "rep", "h2", { verify: async () => ({ verdict: "wrong_question", correct_index: null, explanation: "broken" }) as never });
  const list = await spotCheckList(db, adm as never, "GAMSAT Section 1");
  const sets = list.body.sets as Obj[];
  assert.equal(sets.length, 1, "a pulled human-reviewed set is listed");
  assert.equal(sets[0].pulled, true);
  assert.equal((sets[0].fixLog as Obj[]).at(-1)!.kind, "pulled");
  await spotCheckAction(db, adm as never, "H", "ok");
  assert.equal((await spotCheckList(db, adm as never, "GAMSAT Section 1")).body.count, 0, "looked at, it leaves the list");
});

test("Looks good leaves a question the fix hid still hidden", async () => {
  const w = world();
  w.tables.passages.push({ id: "P", curriculum_id: "c1", title: "Auto", kind: "prose", body: "Text.", auto_checked: true, reviewed_at: null, pulled_at: null, created_at: iso(T - D) });
  for (let i = 1; i <= 4; i++) w.tables.questions.push({ id: `p${i}`, curriculum_id: "c1", subject: "GAMSAT Section 1", topic: "Prose", passage_id: "P", set_position: i, question: `Q${i}?`, options: ["a", "b", "c", "d"], answer_index: 0, solution: "s" });
  w.tables.question_reports.push({ id: "rep", question_id: "p4", ai_status: "pending" });
  const db = fakeSupabase(w);
  await resolveGamsatReport(db, "rep", "p4", { verify: async () => ({ verdict: "wrong_question", correct_index: null, explanation: "broken" }) as never });
  await spotCheckAction(db, adm as never, "P", "ok");
  assert.deepEqual(w.tables.curriculum_hidden_questions.map((h) => [h.question_id, h.reason]), [["p4", "auto_removed"]]);
});

test("seeding counts every live set and can skip a topic", async () => {
  const w = world();
  // 30 Prose sets of 40 questions: more than one page of rows.
  for (let s = 0; s < 30; s++) for (let i = 0; i < 40; i++) w.tables.questions.push({ id: `pr${s}-${i}`, curriculum_id: "c1", topic: "Prose", subtopic_id: "s1", passage_id: `P${s}`, question: "x" });
  const db = fakeSupabase(w);
  const r = await seedStep(db, adm, { curriculumId: "c1", skip: ["Visual"] }, T, { produce: async () => cleanSet() as never });
  assert.equal(r.body.topic, "Poetry", "Prose is full when every row is counted; Visual is skipped");
  // A retired set doesn't count as live.
  w.tables.curriculum_hidden_questions.push(...Array.from({ length: 40 }, (_, i) => ({ curriculum_id: "c1", question_id: `pr0-${i}`, reason: "retired_spot_check" })));
  const again = await seedStep(db, adm, { curriculumId: "c1", skip: ["Visual", "Poetry"] }, T + 10 * MIN, { produce: async () => cleanSet() as never });
  assert.equal(again.body.topic, "Prose");
});
