import { test } from "node:test";
import assert from "node:assert/strict";
import { markEssay, buildFeedbackSystem } from "../src/lib/essay-marking.ts";

const reply = JSON.stringify({
  overallImpression: "Clear and thoughtful.", overallScore: 7.4,
  criteriaScores: [{ name: "Thinking", score: 8, comment: "Good." }, { name: "Bad", score: "x", comment: "skip" }],
  annotations: [{ aspect: "Opening", comment: "Strong." }], improvements: ["Vary sentences."], band: 63.6,
});

test("Essay Marker's existing responses are unchanged", async () => {
  const r = await markEssay({ essayType: "persuasive", subject: "writing_y910", prompt: "P", content: "An essay of some length here.", mode: "full_essay" }, {}, { ask: async () => reply });
  assert.deepEqual(r, {
    overallImpression: "Clear and thoughtful.", overallScore: 7,
    criteriaScores: [{ name: "Thinking", score: 8, comment: "Good." }],
    annotations: [{ aspect: "Opening", comment: "Strong." }], improvements: ["Vary sentences."],
  });
});

test("a mock essay also gets a band out of 100", async () => {
  let system = "";
  const r = await markEssay({ essayType: "gamsat_argument", subject: "gamsat", prompt: "Power…", content: "An essay.", mode: "full_essay" }, { band: true }, { ask: async (s) => { system = s; return reply; } });
  assert.equal(r.band, 64);
  assert.match(system, /"band"/);
  await assert.rejects(markEssay({ essayType: "gamsat_argument", subject: "gamsat", prompt: "P", content: "E", mode: "full_essay" }, { band: true }, { ask: async () => JSON.stringify({ overallImpression: "ok" }) }), /band/);
  assert.match(buildFeedbackSystem("gamsat_reflective", "adult"), /Task B/);
});
