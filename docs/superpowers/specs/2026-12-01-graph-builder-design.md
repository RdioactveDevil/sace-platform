# Graph builder: design

Status: draft for owner approval · 2026-12-01 · Piece 2 of 5 in the GAMSAT practice plan (skill tags ✓ → **graph builder** → filling the banks → full mock → feedback dashboard).

## Intent

GradeFarm is where GAMSAT candidates do all their practice, mocks and feedback. Section 3 counts double in the overall score, and its hardest questions turn on reading unusual scientific graphs. If the graphs don't look and behave like ACER's, students won't trust the practice. This piece gives generated Section 3 units (and Section 1 social-science data) the chart types ACER uses. It also lets reviewers fix a graph instead of throwing away a unit that is 90% right.

## Goals

1. Graphs AI-generated inside units can be any type in the agreed scope (below), drawn to scale in exam-paper style. They are stored as structured data, never as images.
2. Curves that follow a standard relationship are computed by the app from a named model and its parameters. They are smooth and correct by construction. Experimental results can still be raw points.
3. The answer checker receives every graph as numbers: for model curves, the equation and parameters plus sampled values; for raw data, the points and values.
4. Reviewers can edit a graph in the review queue, with a live preview, before approving: titles, axis labels, ranges, log on/off, which axis a series uses, model parameters, and data tables. An "advanced" raw view covers anything the form doesn't.
5. Existing chemistry `xy_plot` figures and maths figures keep rendering exactly as today.

## Scope (owner-agreed)

**Extensions of the existing data plot (`xy_plot`):**
- log-scale x and/or y (log-log and semi-log)
- a second (right-hand) y-axis, with each series assigned to an axis
- error bars
- stepped lines (Kaplan–Meier)
- shaded areas and stacked areas, including shaded regions for phase diagrams
- bubble points, where size encodes a third variable
- histograms and bar series
- cumulative frequency, as a line
- model curves:
  - sigmoidal/Hill, for dose–response and oxygen dissociation
  - Michaelis–Menten
  - reciprocal (Lineweaver–Burk), a straight line from Km/Vmax
  - exponential growth and decay
  - logistic
  - linear
  - Gaussian peaks, for spectra and chromatograms
  - titration (weak acid with strong base, and strong with strong)

  Pressure–volume loops and electrophysiology traces stay as raw points.

**New figure types:**
- `ternary`: three-component composition triangle, with points, labelled regions and grid
- `nomogram`: two to four parallel linked scales, linear or log, with an optional reading line
- `multi_panel`: two or three figures side by side or stacked, each panel any figure type except another `multi_panel`, each with a panel letter
- `box_plot`: one box-and-whisker per group, with optional outliers
- `heatmap`: labelled grid with a value per cell and a monochrome scale with legend
- `radar`: 3–8 spokes, with one or more series on a shared range

**Out of scope:** 3D surface/mesh, contour, vector fields, Sankey, sunburst, violin, polar plots and parallel coordinates. None of these appear in the ACER papers.

## Non-goals

- A standalone "Graph Studio" for building units from scratch. The owner chose option B: AI generation plus a review editor.
- A charting library. Recharts, Plotly and D3 can't draw ternary diagrams or linked scales, and wouldn't match the exam-paper look.
- Interactivity for students, such as hover or zoom. Exam graphs are read, not explored.
- Adding these types to SACE/VCE generation prompts. They become available to them, but prompts change only for GAMSAT.

## Anti-goals

- Lumpy or unrealistic model curves. If a curve follows a known relationship, the app computes it.
- A graph a student can't read to the precision a question needs. The checker is told which values are labelled and which are read off the grid.
- Colour-only distinctions. Every series is told apart by line style and marker as well, in monochrome exam style.
- Any change to how an existing chemistry or maths figure looks.

## Approaches considered

1. **Extend the data plot; the AI writes every point.** Smallest build, but hand-written curves come out lumpy and nothing guarantees their shape.
2. **The same extensions plus app-computed model curves.** *Chosen.* Curves are smooth and exact, and answers on them can be checked precisely. It costs a small fixed set of models to maintain.
3. **A charting library.** Rejected: no ternary or linked scales, a different look, and the existing data plot would be thrown away.

Owner decisions: graphs are made by AI, with an editor in the review queue (B over AI-only or a Graph Studio); approach 2; the scope above.

## Design

### Data

Figures keep living where they do now:
- a unit's stimulus `diagram.figure` (`passages.diagram`);
- a question's `diagram.figure`.

`xy_plot` gains optional fields only; anything missing means today's behaviour:
- `xScale` / `yScale`: `"linear" | "log"`
- `y2Range`, `y2Label`, `y2Scale`, for the right-hand axis
- on each series:
  - `axis: "left" | "right"`
  - `kind`, which adds `step`, `area` and `bar` to `points | line | curve`
  - `errors`, with ± per point
  - `sizes`, for bubbles
  - `stack` group
  - `marker` and `dash` style
  - `model: { name, params, from?, to?, samples? }`, in place of `points`
- `regions`: shaded polygons with labels, for phase diagrams

The new types each get their own shape (left to the builder), with a sanitiser and a describer.

**Models** are pure functions: name and params in, points out. Their params are validated; for example, Hill needs `top`, `bottom`, `ec50 > 0` and `n > 0`. An invalid model drops the series, the same way an invalid figure is dropped today. Computed points are stored next to the model when the unit is saved. Students never wait for computation, and the checker sees exactly what is drawn.

### Rendering

- `xy_plot` is extended in its current component (`ChemFigure.jsx`'s `XYPlot`). Default behaviour is unchanged.
- The new types are new components, dispatched from the existing figure switch (`FigureView` / `DiagramView`).
- The style is monochrome exam style:
  - series told apart by dash pattern and marker;
  - minor grid as on graph paper;
  - log axes with decade ticks and minor ticks at 2–9.
- Everything works in light and dark themes and on phones (it scales by viewBox, as now).

### Generation

The GAMSAT science-unit prompt (and the social-science data prompt) documents the figure schema and the models. It instructs:
- use a model for any curve that follows a standard relationship;
- use raw points for measured data;
- choose the chart type that a real paper would use for this data.

The rule that "at least one question must need the data" stays. So does the no-calculator rule: readings should be at labelled or gridline values.

### Answer checking

`describe` covers every type and tells the checker:
- for models, the equation, parameters and a table of sampled values;
- for log axes, that it is reading a log scale;
- for ternary, the components of each point;
- for nomograms, the scales and the relation they encode.

This is the same contract as `describeGraph` and `describeChemDiagram`: labelled values are exact, and anything else is read approximately from the grid.

### Review editor

In the review panel, wherever a question or its stimulus has a figure, show **Edit graph**. It opens a form for the figure's type:
- title and caption, axis labels and ranges, log toggles, axis assignment;
- each series' model parameters or data table;
- region, point and label lists.

A live preview sits beside the form, using the same renderer students see. The **Advanced** tab shows and edits the raw figure data, with validation on save.

Saving works like this:
- **a question's figure:** saved with the draft (the existing draft save);
- **the stimulus's figure:** saved through a new admin endpoint `POST /api/admin/passages/:id/diagram`, because only the API can write `passages`. The endpoint re-runs the sanitiser and recomputes model points.

If some of the unit's questions are already live, saving a stimulus graph warns how many students will see the change (designer's call: allow with a warning rather than block, so a wrong graph can be corrected).

After an edit, the reviewer can **Re-check answers**, which re-runs the answer checker on the unit's questions against the new graph. Changing a graph can change an answer, so approving after a graph edit without re-checking shows a warning.

## Constraints

- Stack unchanged: React + Vite with custom SVG; Express/TypeScript; Supabase. No new chart dependency.
- No database migration expected, since figures already live in jsonb columns.
- Existing chemistry, maths and GAMSAT units keep working. A regression test renders today's figure shapes and compares.

## Left to the builder

- The exact JSON shape of each new type, within the fields listed above.
- Model parameter names and validation ranges.
- How many samples a model curve stores (enough to look smooth; about 60–100).
- Editor form layout, using the existing admin styles (`adminUi`).
- How the checker's sampled-value table is spaced (for example, at gridline x-values).
