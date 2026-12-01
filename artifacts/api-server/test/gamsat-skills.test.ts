import { test } from "node:test";
import assert from "node:assert/strict";
import { GAMSAT_SKILLS, cleanSkills, skillSection } from "../src/lib/gamsat-skills.ts";

test("the API and app skill lists match", async () => {
  const app = await import("../../gradefarm/src/lib/gamsatSkills.js");
  assert.deepEqual(JSON.parse(JSON.stringify(app.GAMSAT_SKILLS)), JSON.parse(JSON.stringify(GAMSAT_SKILLS)));
});

test("skills are de-duplicated and capped at three", () => {
  assert.deepEqual(cleanSkills(["tone_attitude", "tone_attitude", "main_idea", "inference", "writers_purpose"], "s1"), ["tone_attitude", "main_idea", "inference"]);
});

test("only the section's own ids are kept", () => {
  assert.deepEqual(cleanSkills(["reading_graphs", "Tone", "main_idea"], "s1"), ["main_idea"]);
  assert.deepEqual(cleanSkills("main_idea", "s1"), []);
  assert.deepEqual(cleanSkills(undefined, "s3"), []);
});

test("science units use the Section 3 list", () => {
  assert.equal(skillSection("gamsat_science"), "s3");
  assert.equal(skillSection("gamsat_debate"), "s1");
  assert.equal(skillSection("visual"), "s1");
});
