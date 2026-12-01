import { test } from "node:test";
import assert from "node:assert/strict";
import { GAMSAT_STYLES, isGamsatStyle, styleSpec, unitSystemPrompt, parseUnit, keepUnit } from "../src/lib/gamsat-units.ts";
import { extractJsonObject } from "../src/lib/json-latex.ts";

// One Section 1 and one Section 3 skill, so the same fixture is valid for every style.
const q = (n: number, options = ["A", "B", "C", "D"]) =>
  Array.from({ length: n }, (_, i) => ({ question: `Q${i + 1}?`, options, answer_index: 0, solution: "s", difficulty: 3, skills: ["main_idea", "reading_tables"] }));
const unit = (stimulus: Record<string, unknown>, questions: unknown[]) => JSON.stringify({ stimulus, questions });
const ctx = { topicName: "Poetry", subtopicName: "Imagery" };

test("every style has a spec", () => {
  assert.deepEqual([...GAMSAT_STYLES], ["gamsat_text", "gamsat_compare", "gamsat_short", "gamsat_debate", "gamsat_diagram", "gamsat_data", "gamsat_science"]);
  assert.deepEqual(styleSpec("gamsat_text"), { minQ: 3, maxQ: 6, kinds: ["prose", "poem", "drama", "lyrics"], minParts: 0 });
  assert.deepEqual(styleSpec("gamsat_compare"), { minQ: 4, maxQ: 6, kinds: ["prose", "poem", "drama", "lyrics"], minParts: 2 });
  assert.deepEqual(styleSpec("gamsat_short"), { minQ: 1, maxQ: 2, kinds: ["quote"], minParts: 0 });
  assert.deepEqual(styleSpec("gamsat_debate"), { minQ: 5, maxQ: 9, kinds: ["debate"], minParts: 0 });
  assert.deepEqual(styleSpec("gamsat_diagram"), { minQ: 1, maxQ: 3, kinds: ["diagram"], minParts: 0 });
  assert.deepEqual(styleSpec("gamsat_data"), { minQ: 2, maxQ: 5, kinds: ["prose"], minParts: 0 });
  assert.deepEqual(styleSpec("gamsat_science"), { minQ: 2, maxQ: 6, kinds: ["science"], minParts: 0 });
  assert.equal(isGamsatStyle("gamsat_debate"), true);
  assert.equal(isGamsatStyle("passage"), false);
});

test("every prompt asks for original writing and carries the exam context", () => {
  for (const style of GAMSAT_STYLES) {
    const p = unitSystemPrompt(style, { ...ctx, examContext: "ACER-style units only" });
    assert.match(p, /Original writing only/, style);
    assert.match(p, /ACER-style units only/, style);
  }
});

test("text prompts mix modern and older English", () => {
  for (const style of ["gamsat_text", "gamsat_compare"] as const) {
    assert.match(unitSystemPrompt(style, ctx), /mix of modern, twentieth-century and pre-1900/);
  }
  assert.match(unitSystemPrompt("gamsat_compare", ctx), /at least one question must compare the texts/);
});

test("debate prompts use For, Against and Neither", () => {
  const p = unitSystemPrompt("gamsat_debate", ctx);
  for (const w of ["For", "Against", "Neither"]) assert.match(p, new RegExp(`\\b${w}\\b`));
});

test("science prompts forbid calculators and demand data use", () => {
  for (let i = 0; i < 10; i++) {
    const p = unitSystemPrompt("gamsat_science", { topicName: "Biology", subtopicName: "Genetics" });
    assert.match(p, /without a calculator/);
    assert.match(p, /at least one question must need the data/);
    assert.match(p, /unfamiliar notation, system or equation|competing models|additional information/);
  }
});

test("organic chemistry science prompts ask for structures", () => {
  assert.match(unitSystemPrompt("gamsat_science", { topicName: "Organic Chemistry", subtopicName: "Stereochemistry" }), /SMILES/);
  assert.doesNotMatch(unitSystemPrompt("gamsat_science", { topicName: "Physics", subtopicName: "Optics" }), /SMILES/);
});

test("compare units need two texts", () => {
  const one = unit({ title: "T", kind: "poem", body: "", parts: [{ body: "a" }] }, q(4));
  const two = unit({ title: "T", kind: "poem", body: "", parts: [{ body: "a" }, { body: "b" }] }, q(4));
  assert.equal(parseUnit("gamsat_compare", one), null);
  assert.notEqual(parseUnit("gamsat_compare", two), null);
});

test("debate questions share their options", () => {
  const same = ["For", "Against", "Neither"];
  const ok = unit({ title: "T", kind: "debate", body: "Proposition" }, q(5, same));
  const bad = unit({ title: "T", kind: "debate", body: "Proposition" }, [...q(4, same), ...q(1, ["Yes", "No", "Maybe"])]);
  assert.notEqual(parseUnit("gamsat_debate", ok), null);
  assert.equal(parseUnit("gamsat_debate", bad), null);
});

test("extra questions are trimmed to the style maximum", () => {
  const u = parseUnit("gamsat_short", unit({ title: "", kind: "quote", body: "If you suspect a man, don't employ him." }, q(4)));
  assert.equal(u?.questions.length, 2);
});

test("a kind outside the style is refused", () => {
  assert.equal(parseUnit("gamsat_short", unit({ title: "", kind: "prose", body: "x" }, q(1))), null);
});

test("malformed questions are left out", () => {
  const u = parseUnit("gamsat_text", unit({ title: "T", kind: "prose", body: "x" }, [...q(3), { question: "", options: [], answer_index: 9 }]));
  assert.equal(u?.questions.length, 3);
});

test("units below the style minimum are dropped", () => {
  assert.equal(keepUnit("gamsat_text", q(2)), false);
  assert.equal(keepUnit("gamsat_text", q(3)), true);
  assert.equal(keepUnit("gamsat_short", q(1)), true);
});

test("a fenced JSON object parses", () => {
  assert.deepEqual(extractJsonObject('Here:\n```json\n{"a": 1, "b": [2]}\n```'), { a: 1, b: [2] });
  assert.equal(extractJsonObject("no json"), null);
});

test("questions keep their place in the unit when one before them is dropped", async () => {
  const { cleanQuestions } = await import("../src/lib/gamsat-units.ts");
  const raw = [...q(1), { question: "", options: [], answer_index: 0 }, ...q(2)];
  assert.deepEqual(cleanQuestions(raw, 6).map((x) => x.position), [1, 3, 4]);
});

test("units without the figure their format is built on are refused", () => {
  const svg = { svg: "<svg viewBox='0 0 10 10'><text>A</text></svg>" };
  assert.equal(parseUnit("gamsat_diagram", unit({ title: "", kind: "diagram", body: "x" }, q(1))), null);
  assert.notEqual(parseUnit("gamsat_diagram", unit({ title: "", kind: "diagram", body: "x", diagram: svg }, q(1))), null);
  assert.equal(parseUnit("gamsat_data", unit({ title: "", kind: "prose", body: "x" }, q(2))), null);
  assert.notEqual(parseUnit("gamsat_data", unit({ title: "", kind: "prose", body: "x", table_data: { headers: ["a"], rows: [["1"]] } }, q(2))), null);
  assert.equal(parseUnit("gamsat_science", unit({ title: "", kind: "science", body: "x" }, q(2))), null);
  assert.notEqual(parseUnit("gamsat_science", unit({ title: "", kind: "science", body: "x", diagram: svg }, q(2))), null);
});

test("a question with no valid skill is dropped", () => {
  const qs = [...q(3), { ...q(1)[0], question: "Q4?", skills: ["nonsense"] }];
  assert.equal(parseUnit("gamsat_text", unit({ title: "T", kind: "prose", body: "x" }, qs))?.questions.length, 3);
});

test("unit questions keep their cleaned skills", () => {
  const qs = q(3).map((x) => ({ ...x, skills: ["tone_attitude", "tone_attitude"] }));
  assert.deepEqual(parseUnit("gamsat_text", unit({ title: "T", kind: "prose", body: "x" }, qs))?.questions[0].skills, ["tone_attitude"]);
  const sci = parseUnit("gamsat_science", unit({ title: "", kind: "science", body: "x", table_data: { headers: ["a"], rows: [["1"]] } }, q(2)));
  assert.deepEqual(sci?.questions[0].skills, ["reading_tables"]);
});

test("science prompts list the Section 3 skills", () => {
  const p = unitSystemPrompt("gamsat_science", { topicName: "Physics", subtopicName: "Optics" });
  assert.match(p, /calculation — Calculation/);
  assert.doesNotMatch(p, /tone_attitude/);
  assert.match(unitSystemPrompt("gamsat_text", ctx), /tone_attitude — Tone and attitude/);
});
