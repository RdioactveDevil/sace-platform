import { test } from "node:test";
import assert from "node:assert/strict";
import { topUp, topUpStatus, seedStep, SEED_SETS } from "../src/lib/gamsat-autogen.ts";
import { autoVisualPick, autoVisualSets } from "../src/lib/visual-stimulus.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const T = Date.UTC(2026, 11, 2, 12, 0, 0), MIN = 60_000;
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
    { id: "t3", curriculum_id: "c1", name: "Poetry", order_index: 1, question_style: "gamsat_text" },
  ],
  curriculum_subtopics: [{ id: "s1", topic_id: "t1", name: "Modern", order_index: 0 }, { id: "s3", topic_id: "t3", name: "Lyric", order_index: 0 }],
  user_subscriptions: [{ user_id: "stu", subject_name: "GAMSAT Section 1", stage: "GAMSAT", active: true }],
  profiles: [{ id: "stu" }, { id: "nope" }, { id: "adm", is_admin: true }],
  passages: [], questions: [], draft_questions: [], mock_passages: [], gamsat_generation_runs: [], curriculum_hidden_questions: [],
} });
const who = (userId: string, extra: Obj = {}) => ({ userId, isAdmin: false, isTutor: false, isGamsatReviewer: false, ...extra });
const body = { subject: "GAMSAT Section 1", topicCode: "T1.1", reason: "low" };

test("top-up checks access and returns live rows", async () => {
  const w = world();
  const db = fakeSupabase(w);
  assert.equal((await topUp(db, who("nope"), body, T, { produce: async () => cleanSet() as never })).status, 403);
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const first = topUp(db, who("stu"), body, T, { produce: async () => { await gate; return cleanSet() as never; } });
  await new Promise((r) => setTimeout(r, 20));
  const second = await topUp(db, who("stu"), body, T + MIN, { produce: async () => cleanSet() as never });
  assert.deepEqual(second.body, { status: "busy" });
  release();
  const r = await first;
  assert.equal(r.status, 200);
  assert.equal(r.body.status, "done");
  assert.equal((r.body.questions as Obj[]).length, 6);
  assert.ok((r.body.questions as Obj[]).every((q) => q.passage_id && q.question));
  assert.equal(r.body.live, 2);
});

test("status lists questions that went live since a time", async () => {
  const w = world();
  w.tables.questions.push({ id: "old", curriculum_id: "c1", subtopic_id: "s1", question: "old?", created_at: iso(T - 10 * MIN) });
  w.tables.questions.push({ id: "new", curriculum_id: "c1", subtopic_id: "s1", question: "new?", created_at: iso(T - MIN) });
  w.tables.gamsat_generation_runs.push({ id: "r", topic_id: "t1", kind: "topup", started_at: iso(T - 2 * MIN), finished_at: null });
  const db = fakeSupabase(w);
  const r = await topUpStatus(db, who("stu"), "GAMSAT Section 1", "T1.1", T - 5 * MIN, T);
  assert.equal(r.status, 200);
  assert.equal(r.body.running, true);
  assert.deepEqual((r.body.questions as Obj[]).map((q) => q.id), ["new"]);
});

test("seeding walks topics until each has 30 live sets", async () => {
  assert.equal(SEED_SETS, 30);
  const w = world();
  for (let i = 0; i < 30; i++) w.tables.questions.push({ id: `p${i}`, curriculum_id: "c1", topic: "Prose", passage_id: `pp${i}`, question: "x" });
  for (let i = 0; i < 2; i++) w.tables.questions.push({ id: `y${i}`, curriculum_id: "c1", topic: "Poetry", passage_id: `py${i}`, question: "x" });
  const db = fakeSupabase(w);
  assert.equal((await seedStep(db, who("stu"), { curriculumId: "c1" }, T)).status, 403);
  const r = await seedStep(db, who("adm", { isAdmin: true }), { curriculumId: "c1" }, T, { produce: async () => cleanSet() as never });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.topic, r.body.target, r.body.done], ["Poetry", 30, false]);
  assert.equal(r.body.liveSets, 4);
  assert.equal(w.tables.gamsat_generation_runs[0].kind, "seed");
});

test("visual top-ups choose their own kind", async () => {
  const pick = autoVisualPick(Date.UTC(2026, 0, 1));
  assert.ok(["artwork", "cartoon", "photo", "poster"].includes(pick.kind));
  assert.notEqual(autoVisualPick(Date.UTC(2026, 0, 2)).kind, pick.kind, "the kind rotates by day");
  let searched = "";
  const target = { subject: "GAMSAT Section 1", topic: "Visual", subtopic: "Artworks", curriculumId: "c1", subtopicId: "s2", topicCode: "T2.1" };
  const got = await autoVisualSets({} as never, target, 2, {
    now: Date.UTC(2026, 0, 1),
    search: async (kind) => { searched = kind; return [1, 2, 3].map((i) => ({ source: "met", sourceId: String(i), sourceUrl: `https://x/${i}`, imageUrl: `https://img/${i}.jpg`, title: `Art ${i}`, licence: "public_domain" })) as never; },
    used: async () => false,
    screen: async () => ({ pass: true, alt_text: "A painting", reason: "" }) as never,
    store: async (c) => ({ stimulus: { title: "", kind: "image", body: "Look at the following image.", image_url: c.imageUrl.replace("img", "stored") } as never, removeImage: async () => {} }),
    check: async (stimulus) => ({ unit: { stimulus, questions: [] }, exam: [] }) as never,
  });
  assert.equal(searched, pick.kind);
  assert.equal(got.length, 2);
  assert.ok(got.every((p) => String((p.unit.stimulus as Obj).image_url).startsWith("https://stored/")));
});
