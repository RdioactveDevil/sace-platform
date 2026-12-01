// Model curves for science graphs: a figure names a standard relationship and
// its parameters, and the app computes the points, so curves are smooth and
// exact and the answer checker can be told the equation. Design:
// docs/superpowers/specs/2026-12-01-graph-builder-design.md.

export type ModelName = "hill" | "michaelis_menten" | "lineweaver_burk" | "exponential" | "logistic" | "linear" | "gaussian_peaks" | "titration";
export type ModelSpec = { name: ModelName; params: Record<string, unknown>; from?: number; to?: number; samples?: number };
type Fn = (x: number) => number;
type Built = { fn: Fn; equation: string; params: Record<string, unknown>; minX?: number };

export const MODEL_NAMES: readonly ModelName[] = ["hill", "michaelis_menten", "lineweaver_burk", "exponential", "logistic", "linear", "gaussian_peaks", "titration"];
const DEFAULT_SAMPLES = 80;
const MIN_SAMPLES = 20;
const MAX_SAMPLES = 200;
const MAX_PEAKS = 8;
const KW = 1e-14;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const pos = (v: unknown): number | null => { const n = num(v); return n != null && n > 0 ? n : null; };
const f = (n: number) => String(+n.toPrecision(4));

/** pH of a titration mixture by bisection on the charge balance [H+] + [Na+] = [A-] + [OH-]. */
function titrationPH(vb: number, p: { weak: boolean; ca: number; va: number; cb: number; ka: number }): number {
  const v = p.va + vb;
  const acid = (p.ca * p.va) / v;
  const na = (p.cb * vb) / v;
  const balance = (ph: number) => {
    const h = 10 ** -ph;
    const anion = p.weak ? (acid * p.ka) / (p.ka + h) : acid;
    return h + na - anion - KW / h;
  };
  let lo = 0, hi = 14;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (balance(mid) > 0) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

function build(name: string, raw: Obj): Built | null {
  switch (name) {
    case "hill": {
      const bottom = num(raw.bottom), top = num(raw.top), ec50 = pos(raw.ec50), n = pos(raw.n);
      if (bottom == null || top == null || !ec50 || !n) return null;
      return {
        fn: (x) => bottom + ((top - bottom) * x ** n) / (ec50 ** n + x ** n),
        equation: `y = ${f(bottom)} + (${f(top)} − ${f(bottom)})·x^${f(n)}/(${f(ec50)}^${f(n)} + x^${f(n)})`,
        params: { bottom, top, ec50, n }, minX: 0,
      };
    }
    case "michaelis_menten": {
      const vmax = pos(raw.vmax), km = pos(raw.km);
      if (!vmax || !km) return null;
      return { fn: (x) => (vmax * x) / (km + x), equation: `y = ${f(vmax)}·x/(${f(km)} + x)`, params: { vmax, km } };
    }
    case "lineweaver_burk": {
      const vmax = pos(raw.vmax), km = pos(raw.km);
      if (!vmax || !km) return null;
      return { fn: (x) => (km / vmax) * x + 1 / vmax, equation: `y = (${f(km)}/${f(vmax)})·x + 1/${f(vmax)}`, params: { vmax, km } };
    }
    case "exponential": {
      const a = num(raw.a), k = num(raw.k);
      if (a == null || k == null) return null;
      return { fn: (x) => a * Math.exp(k * x), equation: `y = ${f(a)}·e^(${f(k)}x)`, params: { a, k } };
    }
    case "logistic": {
      const cap = pos(raw.cap), r = pos(raw.r), x0 = num(raw.x0);
      if (!cap || !r || x0 == null) return null;
      return { fn: (x) => cap / (1 + Math.exp(-r * (x - x0))), equation: `y = ${f(cap)}/(1 + e^(−${f(r)}(x − ${f(x0)})))`, params: { cap, r, x0 } };
    }
    case "linear": {
      const m = num(raw.m), c = num(raw.c);
      if (m == null || c == null) return null;
      return { fn: (x) => m * x + c, equation: `y = ${f(m)}·x + ${f(c)}`, params: { m, c } };
    }
    case "gaussian_peaks": {
      const baseline = num(raw.baseline) ?? 0;
      const list = Array.isArray(raw.peaks) ? raw.peaks.map(obj) : [];
      if (!list.length || list.length > MAX_PEAKS) return null;
      const peaks = list.map((p) => ({ center: num(p.center), height: num(p.height), width: pos(p.width) }));
      if (peaks.some((p) => p.center == null || p.height == null || !p.width)) return null;
      const ok = peaks as Array<{ center: number; height: number; width: number }>;
      return {
        fn: (x) => baseline + ok.reduce((s, p) => s + p.height * Math.exp(-((x - p.center) ** 2) / (2 * p.width ** 2)), 0),
        equation: `y = ${f(baseline)} + Σ peaks (centre, height, width): ${ok.map((p) => `(${f(p.center)}, ${f(p.height)}, ${f(p.width)})`).join(", ")}`,
        params: { baseline, peaks: ok },
      };
    }
    case "titration": {
      const weak = raw.type === "weak_acid_strong_base";
      if (!weak && raw.type !== "strong_acid_strong_base") return null;
      const ca = pos(raw.ca), va = pos(raw.va), cb = pos(raw.cb), pka = num(raw.pka);
      if (!ca || !va || !cb || (weak && pka == null)) return null;
      const p = { weak, ca, va, cb, ka: weak ? 10 ** -(pka as number) : 1 };
      return {
        fn: (vb) => titrationPH(vb, p),
        equation: `pH against volume of ${f(cb)} mol/L strong base added to ${f(va)} mL of ${f(ca)} mol/L ${weak ? `weak acid (pKa ${f(pka as number)})` : "strong acid"}; equivalence at ${f((ca * va) / cb)} mL`,
        params: weak ? { type: raw.type, ca, va, cb, pka } : { type: raw.type, ca, va, cb }, minX: 0,
      };
    }
    default:
      return null;
  }
}

/** The model's points across its range (or the axis range), or null when the model or its parameters are invalid. */
export function computeModel(spec: unknown, xRange: [number, number], opts: { xLog?: boolean } = {}): { model: ModelSpec; points: [number, number][]; equation: string } | null {
  const s = obj(spec);
  if (typeof s.name !== "string" || !(MODEL_NAMES as readonly string[]).includes(s.name)) return null;
  const built = build(s.name, obj(s.params));
  if (!built) return null;
  let from = num(s.from) ?? xRange[0];
  const to = num(s.to) ?? xRange[1];
  if (!(to > from)) return null;
  if (built.minX != null && from <= built.minX) from = built.minX + (to - from) * 1e-6;
  const samples = Math.min(MAX_SAMPLES, Math.max(MIN_SAMPLES, Math.round(num(s.samples) ?? DEFAULT_SAMPLES)));
  const logX = !!opts.xLog && from > 0;
  const points: [number, number][] = [];
  for (let i = 0; i < samples; i++) {
    // On a log axis, space the samples evenly per decade so the curve is smooth where it's drawn.
    const x = logX ? from * (to / from) ** (i / (samples - 1)) : from + ((to - from) * i) / (samples - 1);
    const y = built.fn(x);
    if (Number.isFinite(y)) points.push([+x.toPrecision(6), +y.toPrecision(6)]);
  }
  if (points.length < 2) return null;
  const model: ModelSpec = { name: s.name as ModelName, params: built.params, ...(num(s.from) != null ? { from: num(s.from) as number } : {}), ...(num(s.to) != null ? { to: num(s.to) as number } : {}), samples };
  return { model, points, equation: built.equation };
}

/** The model's exact value at x (for the answer checker), or null. */
export function modelValueAt(spec: unknown, x: number): number | null {
  const s = obj(spec);
  if (typeof s.name !== "string" || !(MODEL_NAMES as readonly string[]).includes(s.name)) return null;
  const built = build(s.name, obj(s.params));
  if (!built || (built.minX != null && x < built.minX)) return null;
  const y = built.fn(x);
  return Number.isFinite(y) ? y : null;
}
