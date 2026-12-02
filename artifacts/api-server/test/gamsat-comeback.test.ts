import { test } from "node:test";
import assert from "node:assert/strict";
import { comebackSet } from "../src/lib/gamsat-feedback.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const T = Date.UTC(2026, 11, 2, 12, 0, 0), MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const q = (id: string, passage: string, pos: number, skills: string[]): Obj => ({ id, curriculum_id: "c1", subject: "GAMSAT Section 1", passage_id: passage, set_position: pos, skills });

function world(extra: Obj[] = []): FakeDb {
  return { tables: {
    curricula: [{ id: "c1", name: "GAMSAT Section 1", level_label: "GAMSAT" }],
    questions: [
      q("p0a", "P0", 1, ["inference"]), q("p0b", "P0", 2, ["inference"]), q("p0c", "P0", 3, ["tone_attitude"]),
      q("p1b", "P1", 2, ["main_idea"]), q("p1a", "P1", 1, ["inference"]),
      q("p2a", "P2", 1, ["tone_attitude"]), q("p2b", "P2", 2, ["tone_attitude"]),
      ...extra,
    ],
    curriculum_hidden_questions: [],
    answer_log: [
      { user_id: "stu", question_id: "p0a", correct: false, answered_at: iso(T - MIN) },
      { user_id: "stu", question_id: "p0b", correct: false, answered_at: iso(T - MIN) },
      { user_id: "stu", question_id: "p0c", correct: false, answered_at: iso(T - MIN) },
    ],
  } };
}

test("one whole unit on the most-missed skill, never the missed unit", async () => {
  const r = await comebackSet(fakeSupabase(world()), "stu", ["p0a", "p0b", "p0c"], T);
  assert.deepEqual(r, { ids: ["p1a", "p1b"], subject: "GAMSAT Section 1", skill: "inference" });
});

test("falls back to the next skill", async () => {
  const w = world();
  w.tables.curriculum_hidden_questions.push({ curriculum_id: "c1", question_id: "p1a", reason: "pulled_back" });
  const r = await comebackSet(fakeSupabase(w), "stu", ["p0a", "p0b", "p0c"], T);
  assert.deepEqual(r, { ids: ["p2a", "p2b"], subject: "GAMSAT Section 1", skill: "tone_attitude" });
});

test("nothing fits gives no ids", async () => {
  const w = world();
  w.tables.questions = w.tables.questions.filter((x) => x.passage_id === "P0");
  assert.deepEqual(await comebackSet(fakeSupabase(w), "stu", ["p0a"], T), { ids: [] });
  assert.deepEqual(await comebackSet(fakeSupabase(world()), "stu", [], T), { ids: [] });
});
