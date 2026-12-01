import { test } from "node:test";
import assert from "node:assert/strict";
import { generateGamsatToDrafts, unitsPerRequest, skipOnGamsatSubject } from "../src/lib/gamsat-generate.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

const target = { subject: "GAMSAT Section 3", topic: "Biology", subtopic: "Genetics", curriculumId: "c-3", subtopicId: "s-3", topicCode: "s-3" };
const unit = (n: number) => ({
  stimulus: { title: "Flies", kind: "science" as const, body: "Crosses were made.", table_data: { headers: ["Cross", "Offspring"], rows: [["A", "3:1"]] } },
  questions: Array.from({ length: n }, (_, i) => ({ question: `Q${i + 1}?`, options: ["a", "b", "c", "d"], answer_index: 0, solution: "s", difficulty: 3 })),
});

test("GAMSAT units go to the review queue, never the live bank", async () => {
  const db: FakeDb = { tables: {} };
  const r = await generateGamsatToDrafts(fakeSupabase(db), { style: "gamsat_science", topicName: "Biology", subtopicName: "Genetics", count: 10, target }, { writeUnit: async () => unit(3) });
  assert.equal(r.inserted, 6);
  assert.equal((db.tables.questions || []).length, 0);
  assert.equal(db.tables.draft_questions.length, 6);
  assert.ok(db.tables.draft_questions.every((q) => q.status === "pending"));
});

test("at most three units are written per request", () => {
  assert.equal(unitsPerRequest("gamsat_short", 20), 3);
  assert.equal(unitsPerRequest("gamsat_science", 6), 1);
  assert.equal(unitsPerRequest("gamsat_text", 1), 1);
});

test("units already written are kept when a later one fails", async () => {
  const db: FakeDb = { tables: {} };
  let n = 0;
  const r = await generateGamsatToDrafts(fakeSupabase(db), { style: "gamsat_science", topicName: "Biology", subtopicName: "Genetics", count: 18, target }, {
    writeUnit: async () => { n++; if (n === 2) throw new Error("model timed out"); return unit(2); },
  });
  assert.equal(r.inserted, 4);
  assert.equal(db.tables.passages.length, 2);
});

test("a GAMSAT subject only generates from GAMSAT formats", () => {
  assert.equal(skipOnGamsatSubject("GAMSAT", "standard"), true);
  assert.equal(skipOnGamsatSubject("GAMSAT", "passage"), true);
  assert.equal(skipOnGamsatSubject("GAMSAT", "gamsat_text"), false);
  assert.equal(skipOnGamsatSubject("Year 6", "standard"), false);
  assert.equal(skipOnGamsatSubject(undefined, "passage"), false);
});
