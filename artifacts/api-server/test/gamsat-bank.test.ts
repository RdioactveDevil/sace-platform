import { test } from "node:test";
import assert from "node:assert/strict";
import { bandOf, pickSubtopic, pickBand, bankStatus, setTopicTarget } from "../src/lib/gamsat-bank.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

export const bankWorld = (): FakeDb => ({ tables: {
  curricula: [{ id: "c1", name: "GAMSAT Section 3", level_label: "GAMSAT" }, { id: "c2", name: "Chemistry", level_label: "Year 12" }],
  curriculum_topics: [
    { id: "t1", curriculum_id: "c1", name: "Biology", order_index: 0, question_style: "gamsat_science", target_questions: 10 },
    { id: "t2", curriculum_id: "c1", name: "Physics", order_index: 1, question_style: "gamsat_science", target_questions: null },
  ],
  curriculum_subtopics: [
    { id: "s1", topic_id: "t1", curriculum_id: "c1", name: "Cells", order_index: 0 },
    { id: "s2", topic_id: "t1", curriculum_id: "c1", name: "Genetics", order_index: 1 },
    { id: "s3", topic_id: "t2", curriculum_id: "c1", name: "Motion", order_index: 0 },
  ],
  questions: [
    { id: "q1", subject: "GAMSAT Section 3", subtopic_id: "s1", difficulty: 1 },
    { id: "q2", subject: "GAMSAT Section 3", subtopic_id: "s1", difficulty: 3 },
    { id: "q3", subject: "GAMSAT Section 3", subtopic_id: "s2", difficulty: 5 },
    { id: "q9", subject: "Chemistry", subtopic_id: "zz", difficulty: 3 },
  ],
  draft_questions: [
    { id: "d1", subject: "GAMSAT Section 3", subtopic_id: "s1", status: "pending", difficulty: 3 },
    { id: "d2", subject: "GAMSAT Section 3", subtopic_id: "s3", status: "pending", difficulty: 4 },
    { id: "d3", subject: "GAMSAT Section 3", subtopic_id: "s2", status: "rejected", difficulty: 2 },
  ],
} });

test("bandOf maps 1–5 to easy, medium and hard", () => {
  assert.deepEqual([1, 2, 3, 4, 5, null].map((d) => bandOf(d as number)), ["easy", "easy", "medium", "hard", "hard", "medium"]);
});

test("pickSubtopic fills the emptiest subtopic first", () => {
  assert.equal(pickSubtopic([{ id: "a", count: 3 }, { id: "b", count: 1 }, { id: "c", count: 1 }]), "b");
  assert.equal(pickSubtopic([]), null);
});

test("pickBand chases the band furthest below target", () => {
  assert.equal(pickBand({ easy: 10, medium: 10, hard: 10 }), "medium");
  assert.equal(pickBand({ easy: 0, medium: 45, hard: 30 }), "easy");
  assert.equal(pickBand({ easy: 0, medium: 0, hard: 0 }), "medium");
});

test("bank status counts live and waiting per topic and subtopic", async () => {
  const s = await bankStatus(fakeSupabase(bankWorld()), "c1");
  assert.ok(s);
  const bio = s!.topics.find((t) => t.name === "Biology")!;
  assert.deepEqual([bio.target, bio.live, bio.waiting, bio.deficit], [10, 3, 1, 6]);
  assert.deepEqual(bio.subtopics.map((x) => [x.name, x.live, x.waiting]), [["Cells", 2, 1], ["Genetics", 1, 0]]);
  const phys = s!.topics.find((t) => t.name === "Physics")!;
  assert.deepEqual([phys.target, phys.deficit, phys.waiting], [null, 0, 1]);
  assert.deepEqual(s!.difficulty, { easy: 1, medium: 2, hard: 2 });
  assert.equal(await bankStatus(fakeSupabase(bankWorld()), "c2"), null, "not a GAMSAT subject");
});

test("only admins change targets", async () => {
  const w = bankWorld();
  const db = fakeSupabase(w);
  assert.equal((await setTopicTarget(db, { isAdmin: false, isGamsatReviewer: true }, "t1", { target: 20 })).status, 403);
  assert.equal((await setTopicTarget(db, { isAdmin: true }, "t1", { target: -1 })).status, 400);
  assert.equal((await setTopicTarget(db, { isAdmin: true }, "t1", { target: 2.5 })).status, 400);
  assert.equal((await setTopicTarget(db, { isAdmin: true }, "t1", { target: 20 })).status, 200);
  assert.equal(w.tables.curriculum_topics[0].target_questions, 20);
  assert.equal((await setTopicTarget(db, { isAdmin: true }, "t1", { target: null })).status, 200);
  assert.equal(w.tables.curriculum_topics[0].target_questions, null);
});

import { fillStep } from "../src/lib/gamsat-bank.ts";

test("a full topic generates nothing", async () => {
  const w = bankWorld();
  w.tables.curriculum_topics[0].target_questions = 4; // Biology has 3 live + 1 waiting
  let called = 0;
  const r = await fillStep(fakeSupabase(w), "t1", { generate: async () => { called++; return { inserted: 0, units: 0 }; } });
  assert.deepEqual([r.status, r.body.inserted, r.body.deficit, called], [200, 0, 0, 0]);
});

test("fill targets the emptiest subtopic and the band furthest below target", async () => {
  const w = bankWorld();
  w.tables.curricula[0].exam_context = "Graduate entry.";
  const seen: Record<string, unknown>[] = [];
  const r = await fillStep(fakeSupabase(w), "t1", { generate: async (_db, o) => { seen.push(o as unknown as Record<string, unknown>); return { inserted: 4, units: 1 }; } });
  // Biology: Cells 2 live + 1 waiting, Genetics 1 live → Genetics. Subject bands easy 1, medium 2, hard 2 → easy is furthest below 25%.
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.inserted, r.body.deficit, r.body.subtopic, r.body.band], [4, 2, "Genetics", "easy"]);
  const o = seen[0] as { style: string; subtopicName: string; topicName: string; count: number; difficultyInstruction: string; examContext: string; target: Record<string, unknown> };
  assert.deepEqual([o.style, o.topicName, o.subtopicName, o.count, o.examContext], ["gamsat_science", "Biology", "Genetics", 6, "Graduate entry."]);
  assert.equal(o.difficultyInstruction, "All questions easy: difficulty 1–2.");
  assert.deepEqual(o.target, { subject: "GAMSAT Section 3", topic: "Biology", subtopic: "Genetics", curriculumId: "c1", subtopicId: "s2", topicCode: "s2" });
});

test("the Visual topic is refused", async () => {
  const w = bankWorld();
  w.tables.curriculum_topics.push({ id: "tv", curriculum_id: "c1", name: "Visual", order_index: 2, question_style: "standard", target_questions: 45 });
  w.tables.curriculum_subtopics.push({ id: "sv", topic_id: "tv", curriculum_id: "c1", name: "Cartoons", order_index: 0 });
  const r = await fillStep(fakeSupabase(w), "tv", { generate: async () => ({ inserted: 9, units: 1 }) });
  assert.deepEqual([r.status, r.body.error], [400, "Use the visual finder for this topic"]);
  assert.equal((await fillStep(fakeSupabase(w), "nope")).status, 404);
});

test("a failed count is an error, not zero", async () => {
  const w = bankWorld();
  const db = fakeSupabase(w);
  const broken = new Proxy(db, { get(t, k) {
    if (k !== "from") return Reflect.get(t, k);
    return (table: string) => (table === "questions"
      ? { select: () => ({ eq: () => ({ order: () => ({ range: () => Promise.resolve({ data: null, error: { message: "timeout" } }) }), range: () => Promise.resolve({ data: null, error: { message: "timeout" } }) }) }) }
      : t.from(table));
  } }) as typeof db;
  await assert.rejects(bankStatus(broken, "c1"), /timeout/);
});
