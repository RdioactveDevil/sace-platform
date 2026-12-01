// Science figure types beyond the data plot: ternary composition diagrams,
// nomograms (linked scales), multi-panel figures, box plots, heatmaps and
// radar charts. Each is checked here and described in words for the answer
// checker; chem-figures.ts dispatches to them. Design:
// docs/superpowers/specs/2026-12-01-graph-builder-design.md.

type Obj = Record<string, unknown>;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown, max = 40): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const text = (v: unknown, n = 60) => (v == null ? "" : String(v).slice(0, n));
const range = (r: unknown): [number, number] | null =>
  Array.isArray(r) && isNum(r[0]) && isNum(r[1]) && r[1] > r[0] ? [r[0], r[1]] : null;
const withCaption = (f: Obj, out: Obj): Obj => (f.caption ? { ...out, caption: text(f.caption, 160) } : out);
const r2 = (v: number) => +v.toFixed(2);

export const SCIENCE_FIGURE_TYPES = ["ternary", "nomogram", "multi_panel", "box_plot", "heatmap", "radar"] as const;

function ternaryPoint(raw: unknown): { a: number; b: number; c: number } | null {
  const p = obj(raw);
  if (![p.a, p.b, p.c].every((v) => isNum(v) && v >= 0)) return null;
  const sum = (p.a as number) + (p.b as number) + (p.c as number);
  if (sum <= 0) return null;
  return { a: r2(((p.a as number) * 100) / sum), b: r2(((p.b as number) * 100) / sum), c: r2(((p.c as number) * 100) / sum) };
}

/**
 * A new-type science figure, or null when nothing drawable remains.
 * `panel` sanitises the figures inside a multi-panel figure (chem-figures'
 * sanitizeChemFigure, passed in to avoid an import cycle).
 */
export function sanitizeScienceFigure(raw: unknown, panel: (r: unknown) => Obj | null = () => null): Obj | null {
  const f = obj(raw);
  switch (f.type) {
    case "ternary": {
      const corners = arr(f.corners, 3).map((c) => text(c, 40));
      if (corners.length !== 3 || corners.some((c) => !c)) return null;
      const points = arr(f.points, 20).map((p) => {
        const q = ternaryPoint(p);
        const label = text(obj(p).label, 30);
        return q && (label ? { ...q, label } : q);
      }).filter(Boolean) as Obj[];
      const regions = arr(f.regions, 8).map(obj).map((r) => ({
        vertices: arr(r.vertices, 12).map(ternaryPoint).filter(Boolean),
        ...(r.label ? { label: text(r.label, 40) } : {}),
      })).filter((r) => r.vertices.length >= 3);
      if (!points.length && !regions.length) return null;
      return withCaption(f, { type: "ternary", corners, points, ...(regions.length ? { regions } : {}), grid: f.grid === 20 ? 20 : 10 });
    }
    case "nomogram": {
      const scales = arr(f.scales, 4).map(obj).map((s) => {
        const r = range([s.min, s.max]);
        if (!r || !text(s.label)) return null;
        const log = s.scale === "log" && r[0] > 0;
        return { label: text(s.label), min: r[0], max: r[1], scale: log ? "log" : "linear" };
      });
      if (scales.length < 2 || scales.some((s) => !s)) return null;
      const ok = scales as Array<{ label: string; min: number; max: number; scale: string }>;
      const reading = Array.isArray(f.reading) && f.reading.length === ok.length && f.reading.every((v, i) => isNum(v) && v >= ok[i].min && v <= ok[i].max)
        ? (f.reading as number[]) : null;
      return withCaption(f, { type: "nomogram", scales: ok, ...(reading ? { reading } : {}) });
    }
    case "multi_panel": {
      const panels = arr(f.panels, 3).map(obj).map((p, i) => {
        if (obj(p.figure).type === "multi_panel") return null;
        const figure = panel(p.figure);
        return figure ? { letter: text(p.letter, 2) || String.fromCharCode(65 + i), figure } : null;
      });
      if (panels.length < 2 || panels.some((p) => !p)) return null;
      return withCaption(f, { type: "multi_panel", layout: f.layout === "column" ? "column" : "row", panels });
    }
    case "box_plot": {
      const yRange = range(f.yRange);
      if (!yRange) return null;
      const groups = arr(f.groups, 8).map(obj).filter((g) => {
        const v = [g.min, g.q1, g.median, g.q3, g.max];
        return v.every(isNum) && v.every((x, i) => i === 0 || (x as number) >= (v[i - 1] as number)) && text(g.label);
      }).map((g) => ({
        label: text(g.label, 30), min: g.min, q1: g.q1, median: g.median, q3: g.q3, max: g.max,
        ...(Array.isArray(g.outliers) && g.outliers.some(isNum) ? { outliers: g.outliers.filter(isNum).slice(0, 10) } : {}),
      }));
      if (!groups.length) return null;
      const lo = Math.min(yRange[0], ...groups.map((g) => g.min as number), ...groups.flatMap((g) => g.outliers ?? []));
      const hi = Math.max(yRange[1], ...groups.map((g) => g.max as number), ...groups.flatMap((g) => g.outliers ?? []));
      return withCaption(f, { type: "box_plot", yRange: [lo, hi], yLabel: text(f.yLabel), groups });
    }
    case "heatmap": {
      const xLabels = arr(f.xLabels, 12).map((v) => text(v, 20)), yLabels = arr(f.yLabels, 12).map((v) => text(v, 20));
      const values = arr(f.values, 12);
      if (!xLabels.length || !yLabels.length || values.length !== yLabels.length) return null;
      if (!values.every((row) => Array.isArray(row) && row.length === xLabels.length && row.every(isNum))) return null;
      const flat = (values as number[][]).flat();
      const min = isNum(f.min) ? f.min : Math.min(...flat), max = isNum(f.max) ? f.max : Math.max(...flat);
      return withCaption(f, {
        type: "heatmap", xLabels, yLabels, values, min, max: max > min ? max : min + 1,
        ...(f.xTitle ? { xTitle: text(f.xTitle) } : {}), ...(f.yTitle ? { yTitle: text(f.yTitle) } : {}),
        ...(f.legendLabel ? { legendLabel: text(f.legendLabel) } : {}),
      });
    }
    case "radar": {
      const axes = arr(f.axes, 8).map((a) => text(a, 30));
      const r = range(f.range);
      if (axes.length < 3 || axes.some((a) => !a) || !r) return null;
      const series = arr(f.series, 4).map(obj).filter((s) => Array.isArray(s.values) && s.values.length === axes.length && s.values.every(isNum))
        .map((s, i) => ({ label: text(s.label, 30) || `Series ${i + 1}`, values: s.values as number[] }));
      if (!series.length) return null;
      // Widen the range to the data, so no value lands on the wrong side of the centre.
      const all = series.flatMap((s) => s.values);
      return withCaption(f, { type: "radar", axes, range: [Math.min(r[0], ...all), Math.max(r[1], ...all)], series });
    }
    default:
      return null;
  }
}

/** The figure in words, for the answer checker. `panel` describes a multi-panel figure's panels. */
export function describeScienceFigure(f: Obj, panel: (fig: Obj) => string = () => ""): string {
  switch (f.type) {
    case "ternary": {
      const [a, b, c] = f.corners as string[];
      const lines = [`Ternary diagram: each point's three components (${a}, ${b}, ${c}) add to 100%; grid every ${f.grid}%.`];
      (f.points as Obj[]).forEach((p) => lines.push(`  Point${p.label ? ` ${p.label}` : ""}: ${a} ${p.a}%, ${b} ${p.b}%, ${c} ${p.c}%.`));
      ((f.regions as Obj[]) || []).forEach((r) => lines.push(`  Region${r.label ? ` "${r.label}"` : ""} with corners ${(r.vertices as Obj[]).map((v) => `(${v.a}, ${v.b}, ${v.c})`).join(", ")}.`));
      return lines.join("\n");
    }
    case "nomogram": {
      const scales = f.scales as Array<{ label: string; min: number; max: number; scale: string }>;
      const lines = [`Nomogram with ${scales.length} parallel scales; a straight line across them links corresponding values:`];
      scales.forEach((s) => lines.push(`  Scale "${s.label}": ${s.min} to ${s.max}${s.scale === "log" ? ", logarithmic" : ""}.`));
      if (Array.isArray(f.reading)) lines.push(`  A reading line is drawn through ${scales.map((s, i) => `${s.label} = ${(f.reading as number[])[i]}`).join(", ")}.`);
      return lines.join("\n");
    }
    case "multi_panel":
      return [`Figure with ${(f.panels as Obj[]).length} panels:`, ...(f.panels as Obj[]).map((p) => `Panel ${p.letter}:\n${panel(obj(p.figure))}`)].join("\n");
    case "box_plot":
      return [`Box-and-whisker plot, y axis "${f.yLabel}" ${JSON.stringify(f.yRange)}:`,
        ...(f.groups as Obj[]).map((g) => `  ${g.label}: minimum ${g.min}, lower quartile ${g.q1}, median ${g.median}, upper quartile ${g.q3}, maximum ${g.max}${Array.isArray(g.outliers) ? `, outliers ${(g.outliers as number[]).join(", ")}` : ""}.`)].join("\n");
    case "heatmap": {
      const lines = [`Heatmap${f.legendLabel ? ` of ${f.legendLabel}` : ""} (darker = higher, scale ${f.min} to ${f.max}); columns ${f.xTitle ? `(${f.xTitle}) ` : ""}${(f.xLabels as string[]).join(", ")}; rows ${f.yTitle ? `(${f.yTitle}) ` : ""}:`];
      (f.yLabels as string[]).forEach((y, i) => lines.push(`  ${y}: ${(f.values as number[][])[i].join(", ")}`));
      return lines.join("\n");
    }
    case "radar":
      return [`Radar chart, spokes ${(f.axes as string[]).join(", ")}, each from ${(f.range as number[])[0]} at the centre to ${(f.range as number[])[1]} at the rim:`,
        ...(f.series as Obj[]).map((s) => `  ${s.label}: ${(f.axes as string[]).map((a, i) => `${a} ${(s.values as number[])[i]}`).join(", ")}.`)].join("\n");
    default:
      return "";
  }
}
