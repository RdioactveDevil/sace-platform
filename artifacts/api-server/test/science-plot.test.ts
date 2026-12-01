import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeChemFigure, describeChemDiagram } from "../src/lib/chem-figures.ts";

const base = { type: "xy_plot", xRange: [0, 10], yRange: [0, 100], xLabel: "Time (min)", yLabel: "Rate" };

test("an existing chemistry plot is unchanged", () => {
  const fixture = {
    type: "xy_plot", xRange: [0, 10], yRange: [0, 2], xStep: 2, yStep: 0.5,
    xLabel: "Time (s)", yLabel: "[NO2] (mol/L)", showNumbers: true, grid: true,
    series: [
      { kind: "curve", points: [[0, 0], [2, 1], [4, 1.5], [6, 1.7]], label: "NO2" },
      { kind: "points", points: [[1, 0.5]], dashed: true },
    ],
    hlines: [{ y: 1.8, label: "equilibrium", dashed: true }],
    vlines: [{ x: 6, dashed: true }],
    labels: [{ x: 3, y: 1.2, text: "A" }],
    arrows: [{ from: [5, 1], to: [6, 1.6], text: "rise" }],
    caption: "Figure 1",
  };
  assert.deepEqual(sanitizeChemFigure(fixture), fixture);
});

test("model series are computed and kept", () => {
  const f = sanitizeChemFigure({ ...base, series: [{ kind: "curve", label: "Hb", model: { name: "hill", params: { bottom: 0, top: 100, ec50: 3, n: 2.8 } } }] });
  const s = (f?.series as Array<Record<string, unknown>>)[0];
  assert.equal((s.points as unknown[]).length, 80);
  assert.equal((s.model as { name: string }).name, "hill");
  assert.match(String(s.equation), /2\.8/);
});

test("non-positive values are dropped on a log axis", () => {
  const f = sanitizeChemFigure({ ...base, yRange: [1, 1000], yScale: "log", series: [{ kind: "points", points: [[1, 0], [2, 10], [3, -5], [4, 100]] }] });
  assert.equal(f?.yScale, "log");
  assert.deepEqual((f?.series as Array<{ points: unknown }>)[0].points, [[2, 10], [4, 100]]);
});

test("a log axis with a non-positive range falls back to linear", () => {
  const f = sanitizeChemFigure({ ...base, yScale: "log", series: [{ kind: "line", points: [[0, 1], [10, 50]] }] });
  assert.ok(f);
  assert.ok(!("yScale" in f) || f.yScale === "linear");
});

test("series can use the right-hand axis", () => {
  const f = sanitizeChemFigure({ ...base, y2: { range: [0, 5], label: "Lactate (mmol/L)" }, series: [
    { kind: "line", points: [[0, 10], [10, 90]] },
    { kind: "line", axis: "right", dash: "dashed", marker: "square", points: [[0, 1], [10, 4]] },
  ] });
  assert.deepEqual(f?.y2, { range: [0, 5], label: "Lactate (mmol/L)", scale: "linear" });
  const s = (f?.series as Array<Record<string, unknown>>)[1];
  assert.equal(s.axis, "right");
  assert.equal(s.dash, "dashed");
  assert.equal(s.marker, "square");
});

test("a right-hand series without a right-hand axis is drawn on the left", () => {
  const f = sanitizeChemFigure({ ...base, series: [{ kind: "line", axis: "right", points: [[0, 1], [10, 4]] }] });
  assert.ok(!("axis" in (f?.series as Array<Record<string, unknown>>)[0]));
});

test("error bars and bubble sizes must match the points", () => {
  const f = sanitizeChemFigure({ ...base, series: [
    { kind: "points", points: [[1, 10], [2, 20]], errors: [1, 2] },
    { kind: "points", points: [[1, 10], [2, 20]], errors: [1] },
    { kind: "points", points: [[1, 10], [2, 20]], sizes: [3, 12] },
  ] });
  const s = f?.series as Array<Record<string, unknown>>;
  assert.deepEqual(s[0].errors, [1, 2]);
  assert.ok(!("errors" in s[1]));
  assert.deepEqual(s[2].sizes, [3, 10]);
});

test("steps, areas, bars, stacks and regions are kept", () => {
  const f = sanitizeChemFigure({ ...base, regions: [{ points: [[0, 0], [5, 0], [5, 50]], label: "Solid" }], series: [
    { kind: "step", points: [[0, 100], [2, 80], [5, 60]] },
    { kind: "area", stack: "a", points: [[0, 10], [10, 20]] },
    { kind: "bar", points: [[1, 30], [2, 40]] },
  ] });
  const s = f?.series as Array<Record<string, unknown>>;
  assert.deepEqual(s.map((x) => x.kind), ["step", "area", "bar"]);
  assert.equal(s[1].stack, "a");
  assert.deepEqual(f?.regions, [{ points: [[0, 0], [5, 0], [5, 50]], label: "Solid" }]);
});

test("the checker hears the equation and the scale", () => {
  const figure = sanitizeChemFigure({ ...base, xRange: [0.1, 100], xScale: "log", yRange: [0, 100], series: [{ kind: "curve", label: "Response", model: { name: "hill", params: { bottom: 0, top: 100, ec50: 3, n: 1.5 } } }] });
  const d = describeChemDiagram({ figure });
  assert.match(d, /x axis: log scale/);
  assert.match(d, /x\^1\.5/);
  assert.match(d, /values at/);
});
