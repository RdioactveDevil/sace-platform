import { test } from "node:test";
import assert from "node:assert/strict";
import { insertPassageSets, topicQuestionStyle } from "../src/lib/passages.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

const target = {
  table: "draft_questions" as const,
  subject: "GAMSAT Section 1", topic: "Visual", subtopic: "Posters",
  curriculumId: "c-1", subtopicId: "s-1", topicCode: "VIS",
};
const qs = (n: number) => Array.from({ length: n }, (_, i) => ({ question: `Q${i + 1}?`, options: ["A", "B", "C", "D"], answer_index: 1, solution: "s", difficulty: 3 }));

test("old passage sets insert as before", async () => {
  const db: FakeDb = { tables: {} };
  await insertPassageSets(fakeSupabase(db), [{ passage: { title: "The Storm", kind: "prose", body: "Rain fell." }, questions: qs(2) }],
    { ...target, table: "questions", subject: "Year 6 English", topic: "Reading", subtopic: "Inference" });
  const [p] = db.tables.passages;
  assert.equal(p.title, "The Storm");
  assert.equal(p.kind, "prose");
  assert.equal(p.body, "Rain fell.");
  assert.equal(db.tables.questions.length, 2);
  assert.ok(db.tables.questions.every((q) => q.passage_id === p.id));
});

test("unit stimuli keep parts, image and credit", async () => {
  const db: FakeDb = { tables: {} };
  const stimulus = {
    title: "", kind: "image" as const, body: "The following poster was published in 1943.",
    image_url: "https://x.supabase.co/storage/v1/object/public/question-images/gamsat/loc-1.jpg",
    alt_text: "A driver alone in a car with a ghostly passenger.",
    credit: "Weimer Pursell, 1943. Library of Congress. No known restrictions.",
    source_url: "https://www.loc.gov/item/1", licence: "no_known_restrictions" as const,
    parts: [{ label: "I", kind: "image" as const, body: "Caption text" }],
    table_data: { headers: ["a"], rows: [["1"]] },
  };
  await insertPassageSets(fakeSupabase(db), [{ passage: stimulus, questions: qs(2) }], target);
  const [p] = db.tables.passages;
  for (const k of ["kind", "body", "image_url", "alt_text", "credit", "source_url", "licence"] as const) assert.equal(p[k], stimulus[k], k);
  assert.deepEqual(p.parts, stimulus.parts);
  assert.deepEqual(p.table_data, stimulus.table_data);
  assert.equal(p.curriculum_id, "c-1");
  assert.ok(db.tables.draft_questions.every((q) => q.status === "pending" && q.passage_id === p.id));
});

test("questions are numbered in unit order", async () => {
  const db: FakeDb = { tables: {} };
  await insertPassageSets(fakeSupabase(db), [{ passage: { title: "T", kind: "science", body: "x" }, questions: qs(3) }], { ...target, unitPositions: true });
  assert.deepEqual(db.tables.draft_questions.map((q) => [q.question, q.set_position]), [["Q1?", 1], ["Q2?", 2], ["Q3?", 3]]);
});

test("older passage sets are not numbered", async () => {
  const db: FakeDb = { tables: {} };
  await insertPassageSets(fakeSupabase(db), [{ passage: { title: "T", kind: "prose", body: "x" }, questions: qs(2) }], target);
  assert.ok(db.tables.draft_questions.every((q) => !("set_position" in q)));
});

test("per-question figures are kept", async () => {
  const db: FakeDb = { tables: {} };
  const q = { ...qs(1)[0], diagram: { structures: [{ smiles: "CCO", svg: "<svg/>" }] } };
  await insertPassageSets(fakeSupabase(db), [{ passage: { title: "T", kind: "science", body: "x" }, questions: [q] }], target);
  assert.deepEqual(db.tables.draft_questions[0].diagram, q.diagram);
});

test("GAMSAT topic styles are recognised", async () => {
  const db: FakeDb = { tables: { curriculum_topics: [{ id: "t1", question_style: "gamsat_debate" }, { id: "t2", question_style: "passage" }, { id: "t3", question_style: "weird" }] } };
  const admin = fakeSupabase(db);
  assert.equal(await topicQuestionStyle(admin, "t1"), "gamsat_debate");
  assert.equal(await topicQuestionStyle(admin, "t2"), "passage");
  assert.equal(await topicQuestionStyle(admin, "t3"), "standard");
});

test("only staff can generate GAMSAT units", async () => {
  const { gamsatGate } = await import("../src/routes/generate-questions.ts");
  assert.deepEqual(gamsatGate("gamsat_text", false), { status: 200, body: { inserted: 0, questions: [] } });
  assert.equal(gamsatGate("gamsat_text", true), null);
  assert.equal(gamsatGate("passage", false), null);
});

test("a unit's questions keep their written positions after some were dropped", async () => {
  const db: FakeDb = { tables: {} };
  const kept = [1, 3, 4].map((position) => ({ ...qs(1)[0], question: `Q${position}?`, position }));
  await insertPassageSets(fakeSupabase(db), [{ passage: { title: "T", kind: "science", body: "x", parts: [{ label: "I", kind: "science", body: "more", from_position: 3 }] }, questions: kept }], { ...target, unitPositions: true });
  assert.deepEqual(db.tables.draft_questions.map((r) => r.set_position), [1, 3, 4]);
});

test("a stimulus is removed again when its questions can't be saved", async () => {
  const db: FakeDb = { tables: { draft_questions: [{ id: "d0", question: "Q1?" }] }, keys: { draft_questions: ["question"] } };
  await assert.rejects(insertPassageSets(fakeSupabase(db), [{ passage: { title: "T", kind: "science", body: "x" }, questions: qs(1) }], target));
  assert.equal((db.tables.passages || []).length, 0);
});

test("skills are saved with each question", async () => {
  const db: FakeDb = { tables: {} };
  await insertPassageSets(fakeSupabase(db), [{ passage: { title: "T", kind: "prose", body: "x" }, questions: [{ ...qs(1)[0], skills: ["main_idea"] }] }], { ...target, unitPositions: true });
  assert.deepEqual(db.tables.draft_questions[0].skills, ["main_idea"]);
});

test("older passage sets write no skills", async () => {
  const db: FakeDb = { tables: {} };
  await insertPassageSets(fakeSupabase(db), [{ passage: { title: "T", kind: "prose", body: "x" }, questions: qs(2) }], target);
  assert.ok(db.tables.draft_questions.every((r) => !("skills" in r)));
});

test("a stray skills field on an older passage question is not written", async () => {
  const db: FakeDb = { tables: {} };
  const q = { ...qs(1)[0], skills: "inference" as unknown as string[] };
  await insertPassageSets(fakeSupabase(db), [{ passage: { title: "T", kind: "prose", body: "x" }, questions: [q, { ...qs(1)[0], question: "Q2?", skills: ["a", "b", "c", "d"] }] }], target);
  assert.ok(db.tables.draft_questions.every((r) => !("skills" in r)));
});

test("photo questions on a GAMSAT subject wait for review", async () => {
  const { reviewRequiredFor } = await import("../src/lib/gamsat-generate.ts");
  assert.equal(reviewRequiredFor("GAMSAT"), true);
  assert.equal(reviewRequiredFor("Year 6"), false);
  assert.equal(reviewRequiredFor(null), false);
});
