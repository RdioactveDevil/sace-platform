import { test } from "node:test";
import assert from "node:assert/strict";
import { canReviewGamsat, gamsatGate, isGamsatSubject, setGamsatReviewer } from "../src/lib/gamsat-access.ts";
import { recheckDraft } from "../src/routes/science-figures.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

const world = (): FakeDb => ({ tables: {
  curricula: [{ id: "c1", name: "GAMSAT Section 1", level_label: "GAMSAT" }, { id: "c2", name: "Chemistry", level_label: "Year 12" }],
  draft_questions: [{ id: "g1", subject: "GAMSAT Section 1", status: "pending", question: "Q?", options: ["a", "b"], answer_index: 0 },
    { id: "x1", subject: "Chemistry", status: "pending", question: "Q?", options: ["a", "b"], answer_index: 0 }],
  passages: [{ id: "pg", curriculum_id: "c1" }, { id: "px", curriculum_id: "c2" }],
  profiles: [{ id: "u1", is_admin: false, is_gamsat_reviewer: false }],
} });
const reviewer = { isAdmin: false, isGamsatReviewer: true };
const admin = { isAdmin: true, isGamsatReviewer: false };
const student = { isAdmin: false, isGamsatReviewer: false };

test("reviewers are refused outside GAMSAT", async () => {
  const db = fakeSupabase(world());
  assert.equal(await gamsatGate(reviewer, db, { draftId: "x1" }), false);
  assert.equal(await gamsatGate(reviewer, db, { passageId: "px" }), false);
  assert.equal(await gamsatGate(reviewer, db, { curriculumId: "c2" }), false);
  assert.equal(await gamsatGate(reviewer, db, { draftId: "missing" }), false);
  // The route logic only runs after the gate, so the checker never sees a non-GAMSAT draft.
  let called = false;
  if (await gamsatGate(reviewer, db, { draftId: "x1" })) await recheckDraft(db, "x1", { verify: async () => { called = true; return { verdict: "correct" }; } });
  assert.equal(called, false);
});

test("reviewers are allowed on GAMSAT drafts and passages", async () => {
  const db = fakeSupabase(world());
  assert.equal(await gamsatGate(reviewer, db, { draftId: "g1" }), true);
  assert.equal(await gamsatGate(reviewer, db, { passageId: "pg" }), true);
  assert.equal(await gamsatGate(reviewer, db, { curriculumId: "c1" }), true);
  assert.equal(await gamsatGate(reviewer, db, {}), true);
  assert.equal(await isGamsatSubject(db, "GAMSAT Section 1"), true);
  assert.equal(await isGamsatSubject(db, "Chemistry"), false);
});

test("students are refused and admins pass everywhere", async () => {
  const db = fakeSupabase(world());
  assert.equal(canReviewGamsat(student), false);
  assert.equal(canReviewGamsat(reviewer), true);
  assert.equal(await gamsatGate(student, db, { draftId: "g1" }), false);
  assert.equal(await gamsatGate(admin, db, { draftId: "x1" }), true);
});

test("admins toggle the reviewer flag", async () => {
  const w = world();
  const r = await setGamsatReviewer(fakeSupabase(w), "u1", { on: true });
  assert.equal(r.status, 200);
  assert.equal(w.tables.profiles[0].is_gamsat_reviewer, true);
  assert.equal((await setGamsatReviewer(fakeSupabase(w), "u1", { on: "yes" })).status, 400);
  assert.equal((await setGamsatReviewer(fakeSupabase(w), "nobody", { on: false })).status, 404);
});
