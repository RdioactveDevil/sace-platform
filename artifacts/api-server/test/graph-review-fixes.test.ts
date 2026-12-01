import { test } from "node:test";
import assert from "node:assert/strict";
import { computeModel } from "../src/lib/science-models.ts";
import { sanitizeChemFigure, describeChemDiagram } from "../src/lib/chem-figures.ts";
import { saveStimulusFigure, recheckStimulus, recheckDraft } from "../src/routes/science-figures.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const hill = { name: "hill", params: { bottom: 0, top: 100, ec50: 1, n: 1 } };
const logPlot = { type: "xy_plot", xRange: [0.01, 100], yRange: [0, 100], xScale: "log", xLabel: "Dose", yLabel: "Response", series: [{ kind: "curve", model: hill }] };

test("a model curve on a log x axis is sampled evenly per decade", () => {
  const r = computeModel(hill, [0.01, 100], { xLog: true });
  assert.ok(r);
  const below1 = r!.points.filter((p) => p[0] < 1).length;
  assert.ok(below1 >= 35 && below1 <= 45, `expected about half the samples below x=1, got ${below1}`);
  const f = sanitizeChemFigure(logPlot) as Obj;
  const pts = (f.series as Obj[])[0].points as [number, number][];
  assert.ok(pts.filter((p) => p[0] < 1).length >= 35);
});

test("the checker reads a model's exact values on a log axis", () => {
  const text = describeChemDiagram({ figure: sanitizeChemFigure(logPlot) });
  assert.match(text, /\(1, 50\)/);
  assert.match(text, /\(0\.1, 9\.091\)/);
});

test("non-positive lines, labels, arrows and region corners are dropped on log axes", () => {
  const f = sanitizeChemFigure({ ...logPlot, yScale: "log", yRange: [1, 100], series: [{ kind: "points", points: [[1, 10]] }],
    hlines: [{ y: 0 }, { y: 50 }], vlines: [{ x: -1 }, { x: 10 }], labels: [{ x: 0, y: 5, text: "a" }, { x: 1, y: 5, text: "b" }],
    arrows: [{ from: [0, 5], to: [1, 5] }, { from: [1, 5], to: [2, 50] }],
    regions: [{ points: [[1, 0], [10, 10], [1, 10]] }, { points: [[1, 1], [10, 10], [1, 10]] }] }) as Obj;
  assert.deepEqual((f.hlines as Obj[]).map((l) => l.y), [50]);
  assert.deepEqual((f.vlines as Obj[]).map((l) => l.x), [10]);
  assert.deepEqual((f.labels as Obj[]).map((l) => l.text), ["b"]);
  assert.equal((f.arrows as Obj[]).length, 1);
  assert.equal((f.regions as Obj[]).length, 1);
});

test("a stack group whose series don't share x values is not stacked", () => {
  const f = sanitizeChemFigure({ type: "xy_plot", xRange: [0, 10], yRange: [0, 20], series: [
    { kind: "area", stack: "g", points: [[0, 1], [5, 2], [10, 3]] },
    { kind: "area", stack: "g", points: [[0, 1], [4, 2], [10, 3]] },
    { kind: "area", stack: "h", points: [[0, 1], [10, 3]] },
    { kind: "area", stack: "h", points: [[0, 2], [10, 4]] },
  ] }) as Obj;
  assert.deepEqual((f.series as Obj[]).map((s) => s.stack), [undefined, undefined, "h", "h"]);
});

test("the checker is told what each series looks like, not 'smooth curve' for steps, areas and bars", () => {
  const text = describeChemDiagram({ figure: sanitizeChemFigure({ type: "xy_plot", xRange: [0, 10], yRange: [0, 10], series: [
    { kind: "step", label: "S", points: [[0, 1], [5, 2]] }, { kind: "bar", label: "B", points: [[1, 3]] }, { kind: "area", label: "A", points: [[0, 1], [5, 2]] }] }) });
  assert.doesNotMatch(text, /Smooth curve "[SBA]"/);
  assert.match(text, /Stepped line "S"/);
  assert.match(text, /Bars "B"/);
  assert.match(text, /Shaded area "A"/);
});

test("radar and box plot ranges widen to include their data", () => {
  const r = sanitizeChemFigure({ type: "radar", axes: ["a", "b", "c"], range: [0, 10], series: [{ label: "x", values: [-2, 5, 12] }] }) as Obj;
  assert.deepEqual(r.range, [-2, 12]);
  const b = sanitizeChemFigure({ type: "box_plot", yRange: [0, 10], groups: [{ label: "A", min: -1, q1: 2, median: 3, q3: 4, max: 15 }] }) as Obj;
  assert.deepEqual(b.yRange, [-1, 15]);
});

test("saving a stimulus graph keeps the rest of its stored diagram", async () => {
  const db: FakeDb = { tables: { passages: [{ id: "p1", kind: "science", body: "x", diagram: { svg: "<svg/>", structures: [{ smiles: "CCO" }], caption: "old" } }] } };
  const r = await saveStimulusFigure(fakeSupabase(db), "p1", { figure: logPlot });
  assert.equal(r.status, 200);
  const d = db.tables.passages[0].diagram as Obj;
  assert.equal(d.svg, "<svg/>");
  assert.deepEqual(d.structures, [{ smiles: "CCO" }]);
  assert.equal(d.caption, "old");
  assert.ok(d.figure);
});

test("re-check runs questions in parallel and keeps their order", async () => {
  const db: FakeDb = { tables: {
    passages: [{ id: "p1", kind: "science", title: "", body: "Text.", diagram: null }],
    draft_questions: [1, 2, 3, 4].map((i) => ({ id: `d${i}`, passage_id: "p1", status: "pending", question: `Q${i}?`, options: ["a", "b"], answer_index: 0 })),
  } };
  let inFlight = 0, peak = 0;
  const r = await recheckStimulus(fakeSupabase(db), "p1", { verify: async () => {
    inFlight++; peak = Math.max(peak, inFlight);
    await new Promise((res) => setTimeout(res, 20));
    inFlight--;
    return { verdict: "correct", correct_index: null, explanation: "" };
  } });
  assert.ok(peak > 1, "checks should overlap");
  assert.deepEqual((r.body.results as Obj[]).map((x) => x.id), ["d1", "d2", "d3", "d4"]);
});

test("a question without a stimulus can be re-checked on its own", async () => {
  const db: FakeDb = { tables: { draft_questions: [{ id: "d1", status: "pending", question: "Read the graph.", options: ["a", "b"], answer_index: 1, diagram: { figure: logPlot } }] } };
  const seen: string[] = [];
  const r = await recheckDraft(fakeSupabase(db), "d1", { verify: async (q) => { seen.push(q.question); return { verdict: "wrong_answer", correct_index: 0, explanation: "no" }; } });
  assert.equal(r.status, 200);
  assert.deepEqual((r.body.results as Obj[]).map((x) => [x.id, x.verdict]), [["d1", "wrong_answer"]]);
  assert.match(seen[0], /Read the graph/);
  assert.match(seen[0], /log scale/);
  assert.equal((await recheckDraft(fakeSupabase(db), "nope", { verify: async () => ({ verdict: "correct" }) })).status, 404);
});
