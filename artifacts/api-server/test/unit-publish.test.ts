import { test } from "node:test";
import assert from "node:assert/strict";
import { planUnitPublish, draftRowToQuestion, publishUnit, decideDraft } from "../src/lib/unit-publish.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

type D = Record<string, unknown>;
const d = (pos: number, decision: string | null, extra: D = {}): D => ({ id: `d${pos}`, set_position: pos, decision, ...extra });

test("a unit waits until every question is decided", () => {
  assert.deepEqual(planUnitPublish([d(1, "approve"), d(2, null), d(3, null)], [], 2), { ok: false, reason: "Still waiting on 2 question(s)" });
});

test("too few approved refuses with the minimum", () => {
  assert.deepEqual(planUnitPublish([d(1, "approve"), d(2, "reject"), d(3, "reject")], [], 3), { ok: false, reason: "Only 1 question(s) approved; this kind of unit needs at least 3" });
});

test("a part introduced by a rejected question refuses", () => {
  const parts = [{ label: "A", kind: "prose", body: "x" }, { label: "B", kind: "prose", body: "y", from_position: 3 }];
  assert.deepEqual(planUnitPublish([d(1, "approve"), d(2, "approve"), d(3, "reject"), d(4, "approve")], parts, 2), { ok: false, reason: "Part B is introduced by question 3, which was rejected" });
});

test("renumbering carries part positions", () => {
  const parts = [{ label: "A", kind: "prose", body: "x" }, { label: "B", kind: "prose", body: "y", from_position: 3 }];
  const r = planUnitPublish([d(4, "approve"), d(1, "approve"), d(2, "reject"), d(3, "approve")], parts, 2);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(r.approve, [{ id: "d1", position: 1 }, { id: "d3", position: 2 }, { id: "d4", position: 3 }]);
  assert.deepEqual(r.reject, ["d2"]);
  assert.deepEqual(r.parts, [{ label: "A", kind: "prose", body: "x" }, { label: "B", kind: "prose", body: "y", from_position: 2 }]);
});

const draft = (pos: number, decision: string | null, extra: D = {}): D => ({
  id: `d${pos}`, subject: "GAMSAT Section 1", topic: "Prose", subtopic: "Essays", subtopic_id: "s1", curriculum_id: "c1",
  question: `Q${pos}?`, options: ["a", "b", "c", "d"], answer_index: 0, solution: "because", difficulty: 3, status: "pending",
  passage_id: "p1", set_position: pos, skills: ["main_idea"], decision, ...extra,
});
const world = (): FakeDb => ({ tables: {
  curricula: [{ id: "c1", name: "GAMSAT Section 1", level_label: "GAMSAT" }],
  curriculum_topics: [{ id: "t1", curriculum_id: "c1", name: "Prose", question_style: "gamsat_text" }],
  curriculum_subtopics: [{ id: "s1", topic_id: "t1", curriculum_id: "c1", name: "Essays" }],
  passages: [{ id: "p1", curriculum_id: "c1", kind: "prose", body: "x", parts: [{ label: "A", kind: "prose", body: "a" }, { label: "B", kind: "prose", body: "b", from_position: 3 }] }],
  draft_questions: [draft(1, "approve"), draft(2, "reject"), draft(3, "approve"), draft(4, "approve")],
  questions: [],
} });

test("publish inserts approved questions and closes every draft", async () => {
  const w = world();
  const r = await publishUnit(fakeSupabase(w), "p1", "admin-1");
  assert.deepEqual(r, { status: 200, body: { published: 3 } });
  assert.deepEqual(w.tables.questions.map((q) => [q.question, q.set_position, q.passage_id]), [["Q1?", 1, "p1"], ["Q3?", 2, "p1"], ["Q4?", 3, "p1"]]);
  assert.deepEqual(w.tables.draft_questions.map((x) => [x.id, x.status, x.set_position]), [["d1", "approved", 1], ["d2", "rejected", 2], ["d3", "approved", 2], ["d4", "approved", 3]]);
  assert.equal(w.tables.draft_questions[0].reviewed_by, "admin-1");
  assert.equal((w.tables.passages[0].parts as D[])[1].from_position, 2);
  // Publishing again does nothing (no pending drafts left).
  assert.equal((await publishUnit(fakeSupabase(w), "p1", "admin-1")).status, 409);
  assert.equal(w.tables.questions.length, 3);
});

test("publishing refuses a unit with an approved question missing its skills or topic", async () => {
  const w = world();
  w.tables.draft_questions[0].skills = null;
  const r = await publishUnit(fakeSupabase(w), "p1", "a");
  assert.equal(r.status, 409);
  assert.match(String(r.body.error), /Question 1 needs at least one skill/);
  assert.equal(w.tables.questions.length, 0);
});

test("a live copy of the same question on the same stimulus isn't inserted twice", async () => {
  const w = world();
  w.tables.questions.push({ id: "old", subject: "GAMSAT Section 1", question: "Q1?", passage_id: "p1" });
  const r = await publishUnit(fakeSupabase(w), "p1", "a");
  assert.equal(r.status, 200);
  assert.equal(w.tables.questions.filter((q) => q.question === "Q1?").length, 1);
});

test("deciding a single question with no stimulus publishes it at once", async () => {
  const w = world();
  w.tables.draft_questions.push(draft(9, null, { id: "solo", passage_id: null, set_position: null }));
  const r = await decideDraft(fakeSupabase(w), "solo", { decision: "approve" }, "a");
  assert.deepEqual(r, { status: 200, body: { decision: "approve", published: 1 } });
  assert.equal(w.tables.questions.length, 1);
  assert.equal(w.tables.draft_questions.find((x) => x.id === "solo")!.status, "approved");
  // A unit question only records the decision.
  const u = await decideDraft(fakeSupabase(w), "d2", { decision: "approve" }, "a");
  assert.deepEqual(u, { status: 200, body: { decision: "approve", published: 0 } });
  assert.equal(w.tables.draft_questions.find((x) => x.id === "d2")!.decision, "approve");
  assert.equal((await decideDraft(fakeSupabase(w), "d2", { decision: "maybe" }, "a")).status, 400);
});

test("the server's draft-to-question row matches the app's", async () => {
  const app = await import("../../gradefarm/src/lib/draftApproval.js");
  const full = { ...draft(1, "approve"), graph: { a: 1 }, table_data: { rows: [] }, image_url: "u", diagram: { figure: { type: "radar" } }, question_type: "mcq",
    answer_indices: [0], answer: "x", tolerance: 0.1, unit: "m", accept: ["x"], case_sensitive: false, items: [], hotspots: [], markers: [], labels: [], total_marks: 1, marking_scheme: "m" };
  assert.deepEqual(draftRowToQuestion(full, "id1"), app.draftToQuestionRow(full, "id1"));
});

test("two publishes of the same unit at once put each question live only once", async () => {
  const w = world();
  const db = fakeSupabase(w);
  const [a, b] = await Promise.all([publishUnit(db, "p1", "r1"), publishUnit(db, "p1", "r2")]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  assert.equal(w.tables.questions.length, 3);
});

test("a single question approved twice at once goes live once", async () => {
  const w = world();
  w.tables.draft_questions.push(draft(9, null, { id: "solo", passage_id: null, set_position: null }));
  const db = fakeSupabase(w);
  await Promise.all([decideDraft(db, "solo", { decision: "approve" }, "a"), decideDraft(db, "solo", { decision: "approve" }, "b")]);
  assert.equal(w.tables.questions.length, 1);
});
