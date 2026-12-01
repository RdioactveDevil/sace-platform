# Graph Builder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Generated GAMSAT units can carry every agreed chart type, drawn to scale and described to the answer checker as numbers, and reviewers can fix a graph with a live-preview editor before approving.

**Architecture:**
- The server owns figure validation, model computation and descriptions.
- It extends the existing `xy_plot` in `chem-figures.ts` and adds six types in a new `science-figures.ts`. The existing `sanitizeChemFigure` / `describeChemDiagram` dispatch to them.
- Model curves are computed on the server. Their points are stored next to the model.
- The app extends `XYPlot` and adds `ScienceFigures.jsx`, dispatched from `FigureView`.
- The review editor previews through a server endpoint, so there is only one implementation of validation and models.

**Tech Stack:** Express + TypeScript (`tsx --test`), React + Vite with custom SVG (`node --test`; components checked by a Vite SSR smoke render), Supabase.

**Spec:** `docs/superpowers/specs/2026-12-01-graph-builder-design.md`

## Global Constraints

- No new chart dependency and no database migration.
- Existing `xy_plot`, maths and chemistry figures render and sanitise exactly as today. Every new field is optional, and missing means old behaviour.
- Monochrome exam style. Series are told apart by `dash` and `marker`, never colour alone. Works in both themes and on phones (viewBox scaling).
- Model curves store their computed `points` beside `model`. Samples default to 80, clamped to 20–200.
- Limits:

  | Item | Limit |
  |---|---|
  | `xy_plot` series | ≤ 6 |
  | radar spokes | 3–8 |
  | radar series | ≤ 4 |
  | box-plot groups | ≤ 8 |
  | heatmap | ≤ 12×12 |
  | nomogram scales | 2–4 |
  | multi-panel panels | 2–3 (no nesting) |
  | Gaussian peaks | ≤ 8 |

- Only GAMSAT prompts change.

## Review Focus

1. **A log axis receiving zero or negative values** (model or points). Expect those points dropped, the rest drawn, and no crash. Test: Task 2, "non-positive values are dropped on a log axis".
2. **Impossible model parameters** (ec50 ≤ 0, n ≤ 0, peak width 0, unknown model). Expect that series dropped, not a crash or a NaN path. Test: Task 1, "invalid parameters give no curve".
3. **Old figures.** Expect an existing chemistry `xy_plot` to sanitise to exactly the same object. Test: Task 2, "an existing chemistry plot is unchanged". Its default scale mapping must equal the old linear formula. Test: Task 3, "linear axes map as before".
4. **A reviewer pasting invalid raw figure data.** Expect the preview to show "This graph can't be drawn" and the save to be refused with that message. Test: Task 6, "invalid figures are refused".
5. **Editing a stimulus whose unit already has live questions.** Expect a warning with the count before saving. Test: Task 7, "the warning names how many live questions use this stimulus".

---

### Task 1: Model curves

**Files:**
- Create: `artifacts/api-server/src/lib/science-models.ts`
- Test: `artifacts/api-server/test/science-models.test.ts`

**Interfaces:**
- Produces:

  ```ts
  export type ModelName = "hill" | "michaelis_menten" | "lineweaver_burk" | "exponential" | "logistic" | "linear" | "gaussian_peaks" | "titration";
  export type ModelSpec = { name: ModelName; params: Record<string, unknown>; from?: number; to?: number; samples?: number };
  export function computeModel(spec: unknown, xRange: [number, number]): { model: ModelSpec; points: [number, number][]; equation: string } | null;
  ```

- Equations:

  | Model | Params | Equation |
  |---|---|---|
  | `hill` | bottom, top, ec50 > 0, n > 0 | y = bottom + (top − bottom)·xⁿ/(ec50ⁿ + xⁿ) |
  | `michaelis_menten` | vmax > 0, km > 0 | y = vmax·x/(km + x) |
  | `lineweaver_burk` | vmax > 0, km > 0 | y = (km/vmax)·x + 1/vmax |
  | `exponential` | a, k | y = a·e^(kx) |
  | `logistic` | cap > 0, r > 0, x0 | y = cap/(1 + e^(−r(x − x0))) |
  | `linear` | m, c | y = m·x + c |
  | `gaussian_peaks` | baseline, peaks: [{center, height, width > 0}] (1–8) | y = baseline + Σ height·e^(−(x − center)²/(2·width²)) |
  | `titration` | type `"weak_acid_strong_base"` or `"strong_acid_strong_base"`; ca > 0, va > 0 (mL), cb > 0; pka (weak only) | x = mL of base added, y = pH |

- **Titration algorithm:** solve the charge balance [H⁺] + [Na⁺] = [A⁻] + [OH⁻] (Kw = 1e−14) for pH ∈ [0, 14] by bisection, with 60 iterations, at each sampled volume.
- Sample `samples` evenly from `from ?? xRange[0]` to `to ?? xRange[1]`. For hill, sample from max(from, tiny positive) when from ≤ 0. Drop any non-finite y.

- [ ] **Step 1: Write the failing tests:**
  - `"hill passes through half-maximum at ec50"`: params {bottom 0, top 100, ec50 10, n 2.8} → the y at x = 10 is within 0.5 of 50, and points rise monotonically.
  - `"michaelis–menten reaches half vmax at km"`.
  - `"lineweaver–burk is the reciprocal straight line"`: the y-intercept equals 1/vmax and the slope equals km/vmax.
  - `"gaussian peaks peak at their centres"`: two peaks → the local maxima within one sample step of each centre.
  - `"titration curves have the right shape"`: weak acid with ca 0.1, va 25, cb 0.1, pka 4.76 →
    - pH at 0 mL within 0.1 of 2.88;
    - pH at 12.5 mL within 0.1 of 4.76;
    - pH at 25 mL within 0.3 of 8.72;
    - pH at 40 mL above 12.

    Strong/strong → pH at 25 mL within 0.2 of 7.
  - `"invalid parameters give no curve"`: ec50 0, n −1, width 0, unknown name and missing params → `null` for each.
  - `"samples are clamped and the equation is described"`: samples 5000 → 200 points; `equation` contains the parameter values.
- [ ] **Step 2:** Run `cd artifacts/api-server && npx tsx --test test/science-models.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the test, `npm test`, and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit: "Compute model curves for science graphs".

---

### Task 2: `xy_plot` extensions (server)

**Files:**
- Modify: `artifacts/api-server/src/lib/chem-figures.ts`. The `xy_plot` branch of `sanitizeChemFigure` (~line 149) and the `xy_plot` part of `describeChemDiagram` (~line 289).
- Test: `artifacts/api-server/test/science-plot.test.ts`

**Interfaces:**
- Consumes: `computeModel` (Task 1).
- Produces these new optional `xy_plot` fields:
  - `xScale` / `yScale`: `"linear" | "log"`
  - `y2`: `{ range: [a, b], label, scale }`
  - `regions`: `[{ points: [[x, y]…], label? }]`, up to 6
  - per series:
    - `kind`: adds `"step" | "area" | "bar"` to `points | line | curve`
    - `axis`: `"left" | "right"`
    - `errors`: `number[]`, ±y per point, same length as `points`
    - `sizes`: `number[]`, bubble sizes 1–10
    - `stack`: a string group name
    - `dash`: `"solid" | "dashed" | "dotted"`
    - `marker`: `"circle" | "square" | "triangle" | "diamond" | "none"`
    - `model`: a `ModelSpec`. When a model is present, `points` are replaced by the computed points and the series keeps `model` and `equation`.
- Rules:
  - A log axis needs both range ends > 0; otherwise the figure falls back to linear.
  - Points with a non-positive coordinate on a log axis are dropped.
  - A series whose model is invalid is dropped.
  - `errors` or `sizes` of the wrong length are dropped.
  - Existing fields are untouched.
- Describe adds:
  - `"x axis: log scale"` / `"y axis: log scale"`;
  - `"right-hand y axis: <label>, <range>"`;
  - for a model series, `"<label>: <equation>; values at gridlines: (x, y), …"`, sampled at the x gridlines, at most 12;
  - error bars as `±e`;
  - regions by label and vertices.

- [ ] **Step 1: Write the failing tests:**
  - `"an existing chemistry plot is unchanged"`: a fixture copied from today's output shape (two series, hlines, labels, arrows) → `sanitizeChemFigure(fixture)` deep-equals `fixture`.
  - `"model series are computed and kept"`: a hill series → `points.length === 80`, and `model.name === "hill"`.
  - `"non-positive values are dropped on a log axis"`: `yScale: "log"`, points [[1, 0], [2, 10], [3, −5], [4, 100]] → points [[2, 10], [4, 100]].
  - `"a log axis with a non-positive range falls back to linear"`.
  - `"series can use the right-hand axis"`: `y2` kept; a series with `axis: "right"` kept.
  - `"error bars and bubble sizes must match the points"`: a wrong length is dropped and the series is kept.
  - `"the checker hears the equation and the scale"`: `describeChemDiagram({ figure })` contains `"y axis: log scale"` and the hill equation.
- [ ] **Step 2:** Run `npx tsx --test test/science-plot.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the test, `npm test` (the existing chem-figures tests must still pass) and the typecheck. Expected: PASS.
- [ ] **Step 5:** Commit: "Extend the data plot: log and second axes, error bars, steps, areas, bars, bubbles and model curves".

---

### Task 3: `xy_plot` extensions (app)

**Files:**
- Create: `artifacts/gradefarm/src/lib/plotScale.js` + `plotScale.test.js`
- Modify: `artifacts/gradefarm/src/components/ChemFigure.jsx` (`XYPlot`, line 98)

**Interfaces:**
- Produces:
  - `makeScale(range: [n, n], scale: 'linear'|'log', [p0, p1]) → (v) => px`: linear is identical to today's formula; log maps log10.
  - `logTicks(range) → { major: number[], minor: number[] }`: decades, plus 2–9 minors.
  - `stackSeries(series) → series`: stacked areas get cumulative y in series order within each `stack` group.
  - `dashArray(dash) → string|undefined`.
- XYPlot renders, using these helpers:
  - log axes;
  - the right axis, drawn on the right with its own ticks and label;
  - step, area (filled to the axis, or to the previous stacked series) and bar series;
  - error bars with caps;
  - bubble radius `3 + 2·size`;
  - markers and dash styles;
  - regions as a light fill with a centred label.

  Untouched paths stay byte-for-byte as they are.

- [ ] **Step 1: Write the failing tests:**
  - `"linear axes map as before"`: `makeScale([0, 10], 'linear', [60, 436])(5) === 248`.
  - `"log axes map decades evenly"`: [1, 1000] → 10 and 100 sit at one third and two thirds.
  - `"log ticks are decades with 2–9 minors"`: [1, 100] → major [1, 10, 100]; minor includes 2 and 50.
  - `"stacked areas add up in order"`.
- [ ] **Step 2:** Run `cd artifacts/gradefarm && node --test src/lib/plotScale.test.js`. Expected: FAIL.
- [ ] **Step 3:** Implement the helpers and extend `XYPlot`.
- [ ] **Step 4:** Run the tests, `npm test` and `npx vite build`. Then run the Vite SSR smoke render (the same approach as the GAMSAT plan's Task 11 check): render a log plot, a right-axis plot, a stacked area and the unchanged chemistry fixture, and check each produces an `<svg`. Expected: PASS and a successful build.
- [ ] **Step 5:** Commit: "Draw log and second axes, steps, areas, bars, error bars and bubbles".

---

### Task 4: New figure types (server)

**Files:**
- Create: `artifacts/api-server/src/lib/science-figures.ts`
- Modify: `chem-figures.ts`, so that `sanitizeChemFigure` and `describeChemDiagram` dispatch the six new types to `science-figures.ts`
- Test: `artifacts/api-server/test/science-figures.test.ts`

**Interfaces:**
- Produces: `export function sanitizeScienceFigure(raw: unknown): Obj | null` and `export function describeScienceFigure(fig: Obj): string`, with these shapes:

  | Type | Shape |
  |---|---|
  | `ternary` | `{ corners: [a, b, c] (labels), points: [{a, b, c, label?}], regions?: [{ vertices: [{a, b, c}…], label }], grid?: 10\|20 }`. Each point is normalised to a + b + c = 100; a point with a negative value or sum 0 is dropped. |
  | `nomogram` | `{ scales: [{ label, min, max, scale: "linear"\|"log" }] (2–4), reading?: number[] }`. A reading has one value per scale, each inside its range. |
  | `multi_panel` | `{ layout: "row"\|"column", panels: [{ letter?, figure }] (2–3) }`. Each panel's figure goes through `sanitizeChemFigure`; nested `multi_panel` is rejected. |
  | `box_plot` | `{ yLabel, yRange, groups: [{ label, min, q1, median, q3, max, outliers?: number[] }] (1–8) }`. Requires min ≤ q1 ≤ median ≤ q3 ≤ max. |
  | `heatmap` | `{ xLabels, yLabels, values: number[][], xTitle?, yTitle?, legendLabel?, min?, max? }` (≤ 12×12, rectangular) |
  | `radar` | `{ axes: [label] (3–8), range: [min, max], series: [{ label, values }] (1–4, values.length = axes.length) }` |

  `caption` is optional on all of them.

- [ ] **Step 1: Write the failing tests:**
  - `"ternary points are normalised"`: {a 20, b 20, c 10} → {a 40, b 40, c 20}.
  - `"impossible box plots are refused"`: q1 > median → that group is dropped; no groups → null.
  - `"multi-panel figures can't nest"`.
  - `"radar values must match the axes"`.
  - `"heatmaps must be rectangular"`.
  - `"nomogram readings stay inside each scale"`.
  - `"every new type is described"`: each describe output contains its labels and values.
  - `"chemistry figures dispatch to the new types"`: `sanitizeChemFigure({ type: "radar", … })` is not null.
- [ ] **Step 2:** Run the test. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the test, `npm test` and the typecheck. Expected: PASS.
- [ ] **Step 5:** Commit: "Add ternary, nomogram, multi-panel, box plot, heatmap and radar figures".

---

### Task 5: New figure types (app)

**Files:**
- Create: `artifacts/gradefarm/src/components/ScienceFigures.jsx` (`Ternary`, `Nomogram`, `MultiPanel`, `BoxPlot`, `Heatmap`, `Radar`; each `({ fig, c })`)
- Create: `artifacts/gradefarm/src/lib/scienceGeometry.js` + test
- Modify: `artifacts/gradefarm/src/components/FigureView.jsx`. Add the six types to `isDrawableFigure` and to the dispatch; `MultiPanel` renders each panel through `FigureView`.

**Interfaces:**
- Produces:
  - `ternaryXY({a, b, c}, size) → {x, y}`: a at the top, b at bottom-left, c at bottom-right; equilateral.
  - `radarXY(value, i, n, range, r, cx, cy) → {x, y}`: spoke 0 points straight up, clockwise.
  - `heatShade(v, min, max) → 'rgb(…)'`: grey from 245 (min) to 45 (max).
  - `nomogramPos(v, scale, [p0, p1])`: uses `makeScale` from Task 3.

- [ ] **Step 1: Write the failing tests:**
  - `"ternary corners land on the triangle's corners"`.
  - `"radar spoke 0 points up and values scale with the range"`.
  - `"heat shades run light to dark"`.
  - `"nomogram positions follow log scales"`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the helpers and components.
- [ ] **Step 4:** Run the tests, `npm test`, `npx vite build`, and an SSR smoke render of one of each new type. Expected: PASS, a successful build, and each renders an `<svg`.
- [ ] **Step 5:** Commit: "Draw the new science figure types".

---

### Task 6: Prompts, preview and save endpoints, re-check

**Files:**
- Modify: `artifacts/api-server/src/lib/gamsat-units.ts` (the `FORMAT.gamsat_science` and `gamsat_data` prompt lines)
- Create: `artifacts/api-server/src/lib/figure-schema-prompt.ts`
- Create: `artifacts/api-server/src/routes/science-figures.ts`; register it in `routes/index.ts`
- Test: `artifacts/api-server/test/figure-endpoints.test.ts`

**Interfaces:**
- Consumes: `sanitizeChemFigure` (Tasks 2 and 4); `verifyQuestionPayload`, `withStimulus`, `describeStimulus`.
- Produces:
  - `scienceFigurePromptLines(): string[]`. This is the schema of `xy_plot` (with models) and the six types, plus three rules:
    - "use a model for any curve that follows a standard relationship; raw points for measured data";
    - "choose the chart a real paper would use";
    - "put readings at labelled or gridline values".
  - The science and data prompts put the figure at `stimulus.diagram.figure`. `parseUnit` already requires a figure for these styles.
  - The handlers are exported for tests: `previewFigure(body) → { status, body }`, `saveStimulusFigure(admin, id, body)` and `recheckStimulus(admin, id, deps?)`.
  - Endpoints (all `requireAdmin`):
    - `POST /api/admin/figures/preview { figure }` → `{ figure }`, or 400 `{ error: "This graph can't be drawn" }`.
    - `POST /api/admin/passages/:id/diagram { figure, caption? }`: sanitise, then save `passages.diagram = { figure, caption }`. Returns `{ diagram }`, or 400 with the same message.
    - `POST /api/admin/passages/:id/recheck`: for each pending draft with this `passage_id`, run the checker against `describeStimulus(passage)`. Returns `{ results: [{ id, verdict, correct_index }] }`.

- [ ] **Step 1: Write the failing tests:**
  - `"science prompts document every figure type and the models"`: the prompt text contains each type name and each model name.
  - `"invalid figures are refused"`: preview with `{ type: "radar", axes: ["a"] }` → 400 "This graph can't be drawn".
  - `"a valid stimulus graph is saved with computed points"`: fake db; save a hill series → the passage's `diagram.figure.series[0].points.length === 80`.
  - `"re-check reports each pending question's verdict"`: inject a fake verifier.
- [ ] **Step 2:** Run the test. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the API suite and typecheck. Expected: PASS.
- [ ] **Step 5:** Commit: "Prompt for science graphs; preview, save and re-check endpoints".

---

### Task 7: Review editor

**Files:**
- Create: `artifacts/gradefarm/src/components/GraphEditor.jsx`
- Create: `artifacts/gradefarm/src/lib/graphEditor.js` + test
- Modify: `artifacts/gradefarm/src/components/AdminReviewScreen.jsx`

**Interfaces:**
- Consumes: the Task 6 endpoints, via `adminApiPost` from `lib/adminApi.js`, and `FigureView`.
- Produces:
  - `parsePointsTable(text) → [[x, y]…]`, one "x, y" per line, ignoring bad lines, and `formatPointsTable(points) → string`.
  - `setAt(fig, path: (string|number)[], value) → newFig`, immutable.
  - `liveWarning(count) → string`: `''` for 0, otherwise `"N live question(s) use this stimulus — students will see the change."`
  - `GraphEditor({ figure, onChange, theme })`:
    - **Form tab** for each type: title/caption, axis labels and ranges, log toggles, `y2`, a series list (kind, axis, dash, marker, a model picker with parameter fields, or a points table), plus the ternary, box, heatmap, radar, nomogram and panel lists.
    - **Advanced tab:** a JSON textarea.
    - **Preview:** a 400 ms debounced call to `/api/admin/figures/preview`, showing `FigureView` or the error text.
  - In `AdminReviewScreen`:
    - Show **Edit graph** under the question when `editState.diagram?.figure` is set, and under the stimulus when `editState.passage?.diagram?.figure` is set.
    - A question figure is saved with the draft. A stimulus figure is saved via `/api/admin/passages/:id/diagram`, after showing `liveWarning(count)`. `count` is the number of rows in `questions` with that `passage_id`.
    - **Re-check answers** calls `/recheck` and lists each verdict.
    - Approving after a graph edit without a re-check asks to confirm: "You changed a graph and haven't re-checked the answers. Approve anyway?"

- [ ] **Step 1: Write the failing tests:**
  - `"points tables round-trip and skip bad lines"`.
  - `"setAt changes one field without touching the original"`.
  - `"the warning names how many live questions use this stimulus"`: 0 → `''`; 3 → contains "3 live questions".
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the helpers, the editor and the review-screen wiring.
- [ ] **Step 4:** Run `npm test`, `npx vite build`, and an SSR smoke render of `GraphEditor` with an `xy_plot` and a `radar`. Expected: PASS, a successful build, and the form renders.
- [ ] **Step 5:** Commit: "Edit graphs in the review queue with a live preview".

---

### Task 8: Ship

- [ ] **Step 1:** Run both suites, the typecheck and the build once more.
- [ ] **Step 2:** Push the branch and open the PR, with no migration needed. The owner merges it.
