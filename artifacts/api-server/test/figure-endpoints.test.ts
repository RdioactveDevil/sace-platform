import { test } from "node:test";
import assert from "node:assert/strict";
import { previewFigure, saveStimulusFigure, recheckStimulus } from "../src/routes/science-figures.ts";
import { scienceFigurePromptLines } from "../src/lib/figure-schema-prompt.ts";
import { unitSystemPrompt, parseUnit } from "../src/lib/gamsat-units.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

const hillPlot = { type: "xy_plot", xRange: [0, 20], yRange: [0, 100], xLabel: "PO2", yLabel: "Saturation", series: [{ kind: "curve", model: { name: "hill", params: { bottom: 0, top: 100, ec50: 3.5, n: 2.7 } } }] };

test("science prompts document every figure type and the models", () => {
  const text = scienceFigurePromptLines().join("\n");
  for (const t of ["xy_plot", "ternary", "nomogram", "multi_panel", "box_plot", "heatmap", "radar"]) assert.match(text, new RegExp(t));
  for (const m of ["hill", "michaelis_menten", "lineweaver_burk", "exponential", "logistic", "linear", "gaussian_peaks", "titration"]) assert.match(text, new RegExp(m));
  assert.match(unitSystemPrompt("gamsat_science", { topicName: "Biology", subtopicName: "Respiration" }), /gaussian_peaks/);
  assert.match(unitSystemPrompt("gamsat_data", { topicName: "Social science data", subtopicName: "Studies" }), /box_plot/);
});

test("a data unit may carry its data as a chart instead of a table", () => {
  const raw = JSON.stringify({ stimulus: { title: "", kind: "prose", body: "A survey.", diagram: { figure: { type: "box_plot", yRange: [0, 10], groups: [{ label: "A", min: 1, q1: 2, median: 3, q3: 4, max: 5 }] } } },
    questions: [1, 2].map((i) => ({ question: `Q${i}?`, options: ["a", "b", "c", "d"], answer_index: 0, skills: ["social_science_data"] })) });
  assert.notEqual(parseUnit("gamsat_data", raw), null);
});

test("invalid figures are refused", () => {
  assert.deepEqual(previewFigure({ figure: { type: "radar", axes: ["a"] } }), { status: 400, body: { error: "This graph can't be drawn" } });
  assert.equal(previewFigure({ figure: hillPlot }).status, 200);
});

test("a valid stimulus graph is saved with computed points", async () => {
  const db: FakeDb = { tables: { passages: [{ id: "p1", kind: "science", body: "x", diagram: null }] } };
  const r = await saveStimulusFigure(fakeSupabase(db), "p1", { figure: hillPlot, caption: "Figure 1" });
  assert.equal(r.status, 200);
  const d = db.tables.passages[0].diagram as { figure: { series: Array<{ points: unknown[] }> }; caption: string };
  assert.equal(d.figure.series[0].points.length, 80);
  assert.equal(d.caption, "Figure 1");
  const bad = await saveStimulusFigure(fakeSupabase(db), "p1", { figure: { type: "nonsense" } });
  assert.equal(bad.status, 400);
});

test("re-check reports each pending question's verdict", async () => {
  const db: FakeDb = { tables: {
    passages: [{ id: "p1", kind: "science", title: "", body: "Haemoglobin binds oxygen.", diagram: { figure: hillPlot } }],
    draft_questions: [
      { id: "d1", passage_id: "p1", status: "pending", question: "At what PO2 is saturation 50%?", options: ["1", "3.5", "10", "20"], answer_index: 1 },
      { id: "d2", passage_id: "p1", status: "approved", question: "Old?", options: ["a", "b"], answer_index: 0 },
    ],
  } };
  const seen: string[] = [];
  const r = await recheckStimulus(fakeSupabase(db), "p1", {
    verify: async (q) => { seen.push(q.question); return { verdict: "correct", correct_index: null, explanation: "ok" }; },
  });
  assert.equal(r.status, 200);
  assert.deepEqual((r.body.results as Array<{ id: string; verdict: string }>).map((x) => [x.id, x.verdict]), [["d1", "correct"]]);
  assert.match(seen[0], /Haemoglobin binds oxygen/);
  assert.match(seen[0], /ec50|3\.5/);
});
