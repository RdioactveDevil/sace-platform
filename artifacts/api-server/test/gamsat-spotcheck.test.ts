import { test } from "node:test";
import assert from "node:assert/strict";
import { spotCheckList, spotCheckAction, fixKey, undoFix, pullBackSet } from "../src/lib/gamsat-pullback.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const T = Date.UTC(2026, 11, 2, 12, 0, 0), D = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const admin = { userId: "adm", isAdmin: true, isTutor: false, isGamsatReviewer: false };
const reviewer = { userId: "rev", isAdmin: false, isTutor: false, isGamsatReviewer: true };
const student = { userId: "stu", isAdmin: false, isTutor: false, isGamsatReviewer: false };

function world(): FakeDb {
  const set = (id: string, curr: string, extra: Obj = {}) => ({ id, curriculum_id: curr, title: `Set ${id}`, kind: "prose", body: "Text.", auto_checked: true, reviewed_at: null, pulled_at: null, fix_log: [], gate_report: { live: true, reasons: [] }, created_at: iso(T - D), ...extra });
  const qs = (p: string, curr: string) => [1, 2, 3].map((i) => ({ id: `${p}q${i}`, curriculum_id: curr, passage_id: p, set_position: i, question: `${p} Q${i}?`, options: ["a", "b", "c", "d"], answer_index: 0, solution: "old", topic: "Prose" }));
  return { tables: {
    curricula: [{ id: "c1", name: "GAMSAT Section 1", level_label: "GAMSAT" }, { id: "v1", name: "VCE Biology", level_label: "VCE" }],
    curriculum_topics: [{ id: "t1", curriculum_id: "c1", name: "Prose", question_style: "gamsat_text" }],
    passages: [set("A", "c1", { created_at: iso(T - 2 * D) }), set("B", "c1"), set("R", "c1", { reviewed_at: iso(T) }), set("V", "v1")],
    questions: [...qs("A", "c1"), ...qs("B", "c1"), ...qs("R", "c1"), ...qs("V", "v1")],
    question_reports: [{ id: "r1", question_id: "Bq1", reported_at: iso(T), resolved_at: null, ai_status: "pending" }],
    curriculum_hidden_questions: [], gamsat_set_log: [],
  } };
}

test("the list shows unreviewed auto-checked sets in GAMSAT subjects, newest first", async () => {
  const db = fakeSupabase(world());
  const r = await spotCheckList(db, reviewer as never, "GAMSAT Section 1");
  assert.equal(r.status, 200);
  assert.deepEqual((r.body.sets as Obj[]).map((s) => (s.passage as Obj).id), ["B", "A"]);
  assert.equal(r.body.count, 2);
  assert.equal(r.body.curriculumId, "c1", "for the seed control");
  const b = (r.body.sets as Obj[])[0];
  assert.equal((b.questions as Obj[]).length, 3);
  assert.equal((b.reports as Obj[]).length, 1);
  assert.equal((await spotCheckList(db, reviewer as never, "VCE Biology")).status, 403);
  assert.equal((await spotCheckList(db, student as never, "GAMSAT Section 1")).status, 403);
});

test("ok restores a pulled set and closes its reports", async () => {
  const w = world();
  const db = fakeSupabase(w);
  await pullBackSet(db, "B", "3 reports");
  assert.equal(w.tables.curriculum_hidden_questions.length, 3);
  const r = await spotCheckAction(db, reviewer as never, "B", "ok");
  assert.equal(r.status, 200);
  const b = w.tables.passages.find((p) => p.id === "B")!;
  assert.ok(b.reviewed_at);
  assert.equal(b.reviewed_by, "rev");
  assert.equal(b.pulled_at, null);
  assert.equal(w.tables.curriculum_hidden_questions.length, 0);
  assert.ok(w.tables.question_reports[0].resolved_at);
  assert.equal((await spotCheckAction(db, student as never, "B", "ok")).status, 403);
});

test("retire hides the whole set", async () => {
  const w = world();
  const db = fakeSupabase(w);
  await spotCheckAction(db, admin as never, "A", "retire");
  assert.deepEqual(w.tables.curriculum_hidden_questions.map((h) => [h.question_id, h.reason]).sort(), [["Aq1", "retired_spot_check"], ["Aq2", "retired_spot_check"], ["Aq3", "retired_spot_check"]]);
  assert.ok(w.tables.passages.find((p) => p.id === "A")!.reviewed_at, "it leaves the list");
});

test("fix key repairs and reviews a pulled set", async () => {
  const w = world();
  const db = fakeSupabase(w);
  await pullBackSet(db, "B", "wrong key");
  assert.equal((await fixKey(db, reviewer as never, "Bq2", { answerIndex: 9, solution: "x" })).status, 400);
  assert.equal((await fixKey(db, reviewer as never, "Bq2", { answerIndex: 3, solution: "" })).status, 400);
  const r = await fixKey(db, reviewer as never, "Bq2", { answerIndex: 3, solution: "D, because the text says so." });
  assert.equal(r.status, 200);
  const q = w.tables.questions.find((x) => x.id === "Bq2")!;
  assert.deepEqual([q.answer_index, q.solution], [3, "D, because the text says so."]);
  const b = w.tables.passages.find((p) => p.id === "B")!;
  assert.ok(b.reviewed_at);
  assert.equal(b.pulled_at, null);
  assert.equal(w.tables.curriculum_hidden_questions.length, 0);
  const last = (w.tables.gamsat_set_log.find((l) => l.passage_id === "B")!.fix_log as Obj[]).at(-1)!;
  assert.deepEqual([last.kind, last.questionId, last.from, last.to, last.by], ["key", "Bq2", 0, 3, "rev"]);
});

test("undo restores an automatic key fix, a hidden question and a pulled set", async () => {
  const w = world();
  const b = w.tables.passages.find((p) => p.id === "B")!;
  void b;
  w.tables.gamsat_set_log.push({ passage_id: "B", fix_log: [{ kind: "key", questionId: "Bq1", from: 1, to: 0, oldSolution: "the first" }, { kind: "hidden", questionId: "Bq3" }], needs_look: true });
  const logB = () => w.tables.gamsat_set_log.find((l) => l.passage_id === "B")!.fix_log as Obj[];
  w.tables.curriculum_hidden_questions.push({ curriculum_id: "c1", question_id: "Bq3", reason: "auto_removed" });
  const db = fakeSupabase(w);
  assert.equal((await undoFix(db, reviewer as never, "B", 0)).status, 200);
  const q = w.tables.questions.find((x) => x.id === "Bq1")!;
  assert.deepEqual([q.answer_index, q.solution], [1, "the first"]);
  assert.equal(logB()[0].undone, true);
  assert.equal((await undoFix(db, reviewer as never, "B", 0)).status, 409, "already undone");
  await undoFix(db, reviewer as never, "B", 1);
  assert.equal(w.tables.curriculum_hidden_questions.length, 0);
  await pullBackSet(db, "B", "x");
  const idx = logB().length - 1;
  await undoFix(db, admin as never, "B", idx);
  assert.equal(w.tables.curriculum_hidden_questions.length, 0);
  assert.equal(w.tables.passages.find((p) => p.id === "B")!.pulled_at, null);
  assert.equal((await undoFix(db, admin as never, "B", 99)).status, 404);
});
