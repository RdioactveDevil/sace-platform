import { test } from "node:test";
import assert from "node:assert/strict";
import { markEssay } from "../src/lib/essay-marking.ts";
import { savePracticeEssay, taskOf } from "../src/lib/gamsat-practice-essays.ts";
import { fakeSupabase } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const input = { subject: "gamsat", essayType: "gamsat_argument", prompt: "Power…", content: "An essay.", mode: "full_essay" };

test("essay types map to tasks", () => {
  assert.equal(taskOf("gamsat_argument"), "A");
  assert.equal(taskOf("gamsat_reflective"), "B");
  assert.equal(taskOf("persuasive"), null);
});

test("a GAMSAT essay is saved with its band kept server-side", async () => {
  const w = { tables: { writing_attempts: [] as Obj[], gamsat_essay_marks: [] as Obj[] } };
  const id = await savePracticeEssay(fakeSupabase(w), "stu", input, { overallImpression: "Good.", band: 63 });
  assert.ok(id);
  assert.equal(w.tables.writing_attempts.length, 1);
  const row = w.tables.writing_attempts[0];
  assert.equal(row.user_id, "stu");
  assert.equal(row.essay_type, "gamsat_argument");
  assert.equal(row.timed, false);
  assert.equal("band" in (row.feedback as Obj), false, "the band isn't in the student-editable feedback");
  assert.equal(w.tables.gamsat_essay_marks.length, 1);
  const mark = w.tables.gamsat_essay_marks[0];
  assert.deepEqual([mark.attempt_id, mark.user_id, mark.task, mark.band], [row.id, "stu", "A", 63]);
});

test("a practice essay with no band is saved unscored", async () => {
  const noBand = async () => JSON.stringify({ overallImpression: "ok" });
  const fb = await markEssay(input, { band: "optional" }, { ask: noBand });
  assert.equal(fb.band, undefined);
  assert.equal(fb.overallImpression, "ok");
  const w = { tables: { writing_attempts: [] as Obj[], gamsat_essay_marks: [] as Obj[] } };
  await savePracticeEssay(fakeSupabase(w), "stu", input, fb);
  assert.equal(w.tables.writing_attempts.length, 1);
  assert.equal(w.tables.gamsat_essay_marks.length, 0);
  await assert.rejects(markEssay(input, { band: true }, { ask: noBand }), /band/, "mock marking still insists on a band");
});
