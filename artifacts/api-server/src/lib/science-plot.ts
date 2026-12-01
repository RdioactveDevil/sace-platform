// Extensions of the data plot (xy_plot) for science graphs: log axes, a
// right-hand axis, model curves, error bars, steps, areas, bars, bubbles,
// stacks and shaded regions. Every field is optional; a figure without them
// sanitises exactly as before (chem-figures.ts).

import { computeModel, modelValueAt } from "./science-models";

type Obj = Record<string, unknown>;
type Pt = [number, number];
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const short = (v: unknown, n = 60) => (v == null ? undefined : String(v).slice(0, n));
const range = (r: unknown): [number, number] | null =>
  Array.isArray(r) && isNum(r[0]) && isNum(r[1]) && r[1] > r[0] ? [r[0], r[1]] : null;

const KINDS = ["points", "line", "curve", "step", "area", "bar"] as const;
const DASHES = ["solid", "dashed", "dotted"];
const MARKERS = ["circle", "square", "triangle", "diamond", "none"];
const MAX_RAW_POINTS = 40;
const MAX_REGIONS = 6;

/** "log" when asked for and the range is all positive; undefined (linear) otherwise. */
export function axisScale(scale: unknown, r: [number, number] | null): "log" | undefined {
  return scale === "log" && r && r[0] > 0 ? "log" : undefined;
}

/** The right-hand y axis, or null. */
export function sanitizeY2(raw: unknown): { range: [number, number]; label: string; scale: "linear" | "log" } | null {
  const y = obj(raw);
  const r = range(y.range);
  if (!r) return null;
  return { range: r, label: short(y.label) ?? "", scale: axisScale(y.scale, r) ?? "linear" };
}

export type SeriesContext = { xRange: [number, number]; xLog: boolean; yLog: boolean; y2: { scale: string } | null };

/** One series, or null when it has nothing drawable. Old-style series come back exactly as before. */
export function sanitizeSeries(raw: unknown, ctx: SeriesContext): Obj | null {
  const s = obj(raw);
  const hasModel = s.model != null;
  const kind = (KINDS as readonly string[]).includes(s.kind as string) ? (s.kind as string) : hasModel ? "curve" : "points";
  const right = s.axis === "right" && !!ctx.y2;
  const yLog = right ? ctx.y2?.scale === "log" : ctx.yLog;

  let points: Pt[];
  let errors: number[] | undefined;
  let sizes: number[] | undefined;
  let model: unknown, equation: string | undefined;
  if (hasModel) {
    const m = computeModel(s.model, ctx.xRange, { xLog: ctx.xLog });
    if (!m) return null;
    points = m.points; model = m.model; equation = m.equation;
  } else {
    const rawPts = (Array.isArray(s.points) ? s.points : []).slice(0, MAX_RAW_POINTS);
    const ok = rawPts.map((p) => (Array.isArray(p) && isNum(p[0]) && isNum(p[1]) ? ([p[0], p[1]] as Pt) : null));
    const e = Array.isArray(s.errors) && s.errors.length === rawPts.length && s.errors.every((v) => isNum(v) && v >= 0) ? (s.errors as number[]) : undefined;
    const z = Array.isArray(s.sizes) && s.sizes.length === rawPts.length && s.sizes.every(isNum) ? (s.sizes as number[]).map((v) => Math.min(10, Math.max(1, v))) : undefined;
    const keep = ok.map((p, i) => (p ? i : -1)).filter((i) => i >= 0);
    points = keep.map((i) => ok[i] as Pt);
    errors = e && keep.map((i) => e[i]);
    sizes = z && keep.map((i) => z[i]);
  }
  if (ctx.xLog || yLog) {
    const keep = points.map((p, i) => ((!ctx.xLog || p[0] > 0) && (!yLog || p[1] > 0) ? i : -1)).filter((i) => i >= 0);
    points = keep.map((i) => points[i]);
    errors = errors && keep.map((i) => errors![i]);
    sizes = sizes && keep.map((i) => sizes![i]);
  }
  if (points.length < (kind === "points" || kind === "bar" ? 1 : 2)) return null;

  return {
    kind,
    points,
    ...(s.label ? { label: short(s.label, 40) } : {}),
    ...(s.dashed ? { dashed: true } : {}),
    ...(s.arrow ? { arrow: true } : {}),
    ...(right ? { axis: "right" } : {}),
    ...(errors ? { errors } : {}),
    ...(sizes ? { sizes } : {}),
    ...(typeof s.stack === "string" && s.stack.trim() ? { stack: s.stack.trim().slice(0, 20) } : {}),
    ...(DASHES.includes(s.dash as string) ? { dash: s.dash } : {}),
    ...(MARKERS.includes(s.marker as string) ? { marker: s.marker } : {}),
    ...(model ? { model, equation } : {}),
  };
}

/** Stack groups whose series don't share the same x values can't be stacked: drop their stack. */
export function checkStacks(series: Obj[]): Obj[] {
  const xs = (s: Obj) => JSON.stringify((s.points as Pt[]).map((p) => p[0]));
  const bad = new Set<string>();
  const first = new Map<string, string>();
  for (const s of series) {
    if (typeof s.stack !== "string") continue;
    const k = xs(s);
    if (!first.has(s.stack)) first.set(s.stack, k);
    else if (first.get(s.stack) !== k) bad.add(s.stack);
  }
  return series.map((s) => (typeof s.stack === "string" && bad.has(s.stack) ? (({ stack: _drop, ...rest }) => rest)(s) : s));
}

/** Shaded labelled regions (phase diagrams), each at least a triangle. A region with a corner a log axis can't show is dropped. */
export function sanitizeRegions(raw: unknown, logs: { xLog?: boolean; yLog?: boolean } = {}): Array<{ points: Pt[]; label?: string }> {
  return (Array.isArray(raw) ? raw : []).slice(0, MAX_REGIONS).map(obj).filter((r) =>
    !(Array.isArray(r.points) ? r.points : []).some((p) => Array.isArray(p) && ((logs.xLog && !(p[0] > 0)) || (logs.yLog && !(p[1] > 0))))
  ).map((r) => ({
    points: (Array.isArray(r.points) ? r.points : []).slice(0, 20).filter((p): p is Pt => Array.isArray(p) && isNum(p[0]) && isNum(p[1])).map((p) => [p[0], p[1]] as Pt),
    ...(r.label ? { label: short(r.label, 40) } : {}),
  })).filter((r) => r.points.length >= 3);
}

/** The y value a series shows at x, by linear interpolation between its points; null outside them. */
function yAt(points: Pt[], x: number): number | null {
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1], [x1, y1] = points[i];
    if (x >= Math.min(x0, x1) && x <= Math.max(x0, x1)) return x1 === x0 ? y0 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return null;
}

/** Up to 12 x positions to read a model curve at: decades on a log axis, otherwise even steps. */
function readingXs(r: [number, number], log: boolean): number[] {
  if (log) {
    const out: number[] = [];
    for (let e = Math.floor(Math.log10(r[0])); e <= Math.ceil(Math.log10(r[1])); e++) {
      for (const m of [1, 2, 5]) { const v = m * 10 ** e; if (v >= r[0] && v <= r[1]) out.push(v); }
    }
    return out.slice(0, 12);
  }
  const n = 10;
  return Array.from({ length: n + 1 }, (_, i) => +(r[0] + ((r[1] - r[0]) * i) / n).toPrecision(6));
}

/** Extra description lines for the answer checker: scales, right-hand axis, models, error bars and regions. */
export function describePlotExtras(f: Obj): string[] {
  const lines: string[] = [];
  const xr = range(f.xRange);
  if (f.xScale === "log") lines.push("  x axis: log scale (read positions on a logarithmic axis).");
  if (f.yScale === "log") lines.push("  y axis: log scale (read positions on a logarithmic axis).");
  const y2 = obj(f.y2);
  if (range(y2.range)) lines.push(`  right-hand y axis: "${y2.label}" ${JSON.stringify(y2.range)}${y2.scale === "log" ? ", log scale" : ""}.`);
  (Array.isArray(f.series) ? f.series : []).map(obj).forEach((s) => {
    const name = s.label ? `"${s.label}"` : "a series";
    if (s.axis === "right") lines.push(`  ${name} is read against the right-hand axis.`);
    if (s.model && xr) {
      const pts = (s.points as Pt[]) || [];
      const lo = pts.length ? pts[0][0] : xr[0], hi = pts.length ? pts[pts.length - 1][0] : xr[1];
      const vals = readingXs(xr, f.xScale === "log").filter((x) => x >= lo && x <= hi)
        .map((x) => [x, modelValueAt(s.model, x) ?? yAt(pts, x)]).filter(([, y]) => y != null)
        .map(([x, y]) => `(${+(x as number).toPrecision(4)}, ${+(y as number).toPrecision(4)})`);
      lines.push(`  ${name} is the curve ${s.equation}; values at ${vals.join(", ")}.`);
    }
    if (Array.isArray(s.errors)) lines.push(`  ${name} error bars: ${(s.points as Pt[]).map((p, i) => `(${p[0]}, ${p[1]} ± ${(s.errors as number[])[i]})`).join(", ")}.`);
    if (Array.isArray(s.sizes)) lines.push(`  ${name} bubble sizes (1–10): ${(s.sizes as number[]).join(", ")}.`);
    if (s.kind === "area" && s.stack) lines.push(`  ${name} is stacked on the series before it in group "${s.stack}".`);
  });
  (Array.isArray(f.regions) ? f.regions : []).map(obj).forEach((r) => lines.push(`  Shaded region${r.label ? ` "${r.label}"` : ""} with corners ${JSON.stringify(r.points)}.`));
  return lines;
}
