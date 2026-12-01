import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeScienceFigure, describeScienceFigure } from "../src/lib/science-figures.ts";
import { sanitizeChemFigure } from "../src/lib/chem-figures.ts";

type Obj = Record<string, unknown>;

test("ternary points are normalised", () => {
  const f = sanitizeScienceFigure({ type: "ternary", corners: ["A", "B", "C"], points: [{ a: 20, b: 20, c: 10, label: "P" }, { a: -1, b: 50, c: 51 }, { a: 0, b: 0, c: 0 }] });
  assert.deepEqual((f?.points as Obj[]), [{ a: 40, b: 40, c: 20, label: "P" }]);
  assert.deepEqual(f?.corners, ["A", "B", "C"]);
});

test("impossible box plots are refused", () => {
  const f = sanitizeScienceFigure({ type: "box_plot", yLabel: "Mass (g)", yRange: [0, 100], groups: [
    { label: "Ok", min: 10, q1: 20, median: 30, q3: 40, max: 50, outliers: [80] },
    { label: "Bad", min: 10, q1: 35, median: 30, q3: 40, max: 50 },
  ] });
  assert.deepEqual((f?.groups as Obj[]).map((g) => g.label), ["Ok"]);
  assert.equal(sanitizeScienceFigure({ type: "box_plot", yRange: [0, 1], groups: [{ label: "Bad", min: 5, q1: 1, median: 2, q3: 3, max: 4 }] }), null);
});

test("multi-panel figures can't nest", () => {
  const plot = { type: "xy_plot", xRange: [0, 1], yRange: [0, 1], series: [{ kind: "line", points: [[0, 0], [1, 1]] }] };
  const ok = sanitizeChemFigure({ type: "multi_panel", layout: "row", panels: [{ letter: "A", figure: plot }, { letter: "B", figure: { type: "radar", axes: ["a", "b", "c"], range: [0, 10], series: [{ label: "s", values: [1, 2, 3] }] } }] });
  assert.equal((ok?.panels as Obj[]).length, 2);
  const nested = sanitizeChemFigure({ type: "multi_panel", panels: [{ figure: plot }, { figure: { type: "multi_panel", panels: [{ figure: plot }, { figure: plot }] } }] });
  assert.equal(nested, null);
});

test("radar values must match the axes", () => {
  const f = sanitizeScienceFigure({ type: "radar", axes: ["a", "b", "c", "d"], range: [0, 100], series: [{ label: "ok", values: [1, 2, 3, 4] }, { label: "short", values: [1, 2] }] });
  assert.deepEqual((f?.series as Obj[]).map((s) => s.label), ["ok"]);
  assert.equal(sanitizeScienceFigure({ type: "radar", axes: ["a", "b"], range: [0, 1], series: [{ values: [1, 2] }] }), null);
});

test("heatmaps must be rectangular", () => {
  assert.ok(sanitizeScienceFigure({ type: "heatmap", xLabels: ["4", "5"], yLabels: ["20", "30"], values: [[1, 2], [3, 4]] }));
  assert.equal(sanitizeScienceFigure({ type: "heatmap", xLabels: ["4", "5"], yLabels: ["20", "30"], values: [[1, 2], [3]] }), null);
});

test("nomogram readings stay inside each scale", () => {
  const scales = [{ label: "Mass (kg)", min: 10, max: 100, scale: "linear" }, { label: "Dose (mg)", min: 1, max: 1000, scale: "log" }];
  assert.deepEqual(sanitizeScienceFigure({ type: "nomogram", scales, reading: [50, 100] })?.reading, [50, 100]);
  assert.ok(!("reading" in (sanitizeScienceFigure({ type: "nomogram", scales, reading: [50, 5000] }) as Obj)));
  assert.equal(sanitizeScienceFigure({ type: "nomogram", scales: [scales[0]] }), null);
});

test("every new type is described", () => {
  const figs: Obj[] = [
    { type: "ternary", corners: ["Lipid", "Water", "Surfactant"], points: [{ a: 20, b: 50, c: 30, label: "P" }] },
    { type: "nomogram", scales: [{ label: "Height", min: 100, max: 200, scale: "linear" }, { label: "Area", min: 1, max: 3, scale: "linear" }] },
    { type: "box_plot", yRange: [0, 100], groups: [{ label: "Control", min: 10, q1: 20, median: 30, q3: 40, max: 50 }] },
    { type: "heatmap", xLabels: ["pH 4"], yLabels: ["20 °C"], values: [[0.7]] },
    { type: "radar", axes: ["Glycolysis", "ATP", "Respiration"], range: [0, 100], series: [{ label: "A", values: [80, 65, 75] }] },
  ];
  const needles = ["Lipid", "Height", "Control", "pH 4", "Glycolysis"];
  figs.forEach((raw, i) => {
    const f = sanitizeScienceFigure(raw);
    assert.ok(f, String(raw.type));
    assert.match(describeScienceFigure(f!), new RegExp(needles[i]));
  });
});

test("chemistry figures dispatch to the new types", () => {
  assert.ok(sanitizeChemFigure({ type: "radar", axes: ["a", "b", "c"], range: [0, 1], series: [{ label: "s", values: [0.1, 0.2, 0.3] }] }));
});
