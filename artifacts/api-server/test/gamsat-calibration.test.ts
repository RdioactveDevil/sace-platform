import { test } from "node:test";
import assert from "node:assert/strict";
import { CALIBRATION, calibrationFor } from "../src/lib/gamsat-calibration.ts";
import { unitSystemPrompt } from "../src/lib/gamsat-units.ts";
import { examSystemPrompt, cleanExamChecks, EXAM_FLAGS } from "../src/lib/exam-likeness.ts";

const ctx = { topicName: "Biology", subtopicName: "Physiology" };

test("unit prompts carry the target level", () => {
  const sci = unitSystemPrompt("gamsat_science", ctx);
  assert.match(sci, /TARGET LEVEL/);
  assert.match(sci, /without a calculator/);
  const text = unitSystemPrompt("gamsat_text", { topicName: "Prose", subtopicName: "Essays" });
  assert.match(text, /TARGET LEVEL/);
  assert.match(text, /line/i);
  assert.equal(calibrationFor("gamsat_science"), CALIBRATION.s3);
  assert.equal(calibrationFor("gamsat_debate"), CALIBRATION.s1);
});

test("the exam check knows the reference level", () => {
  assert.ok((EXAM_FLAGS as readonly string[]).includes("below_reference_level"));
  assert.match(examSystemPrompt("gamsat_science"), /below_reference_level/);
  assert.match(examSystemPrompt("gamsat_science"), /TARGET LEVEL/);
  assert.deepEqual(cleanExamChecks({ questions: [{ score: 2, flags: ["below_reference_level"], note: "" }] }, 1), [{ score: 2, flags: ["below_reference_level"], note: "" }]);
});

test("the calibration copies no ACER wording", () => {
  const all = `${CALIBRATION.s1}\n${CALIBRATION.s3}`.toLowerCase();
  for (const phrase of ["infant system", "brummell", "flounder", "tsetse", "paclitaxel", "bungee", "pendulum", "conrad", "trypanosom", "platelet", "henry's law", "cipher"]) {
    assert.ok(!all.includes(phrase), `calibration mentions "${phrase}"`);
  }
});
