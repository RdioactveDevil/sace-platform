import { test } from "node:test";
import assert from "node:assert/strict";
import { computeModel } from "../src/lib/science-models.ts";

const yAt = (points: [number, number][], x: number) => {
  let best = points[0];
  for (const p of points) if (Math.abs(p[0] - x) < Math.abs(best[0] - x)) best = p;
  return best[1];
};

test("hill passes through half-maximum at ec50", () => {
  const r = computeModel({ name: "hill", params: { bottom: 0, top: 100, ec50: 10, n: 2.8 }, from: 0, to: 40, samples: 401 }, [0, 40]);
  assert.ok(r);
  assert.ok(Math.abs(yAt(r.points, 10) - 50) < 0.5);
  for (let i = 1; i < r.points.length; i++) assert.ok(r.points[i][1] >= r.points[i - 1][1]);
});

test("michaelis–menten reaches half vmax at km", () => {
  const r = computeModel({ name: "michaelis_menten", params: { vmax: 8, km: 2 }, samples: 201 }, [0, 20]);
  assert.ok(r);
  assert.ok(Math.abs(yAt(r.points, 2) - 4) < 0.05);
});

test("lineweaver–burk is the reciprocal straight line", () => {
  const r = computeModel({ name: "lineweaver_burk", params: { vmax: 5, km: 2 }, samples: 21 }, [0, 10]);
  assert.ok(r);
  assert.ok(Math.abs(r.points[0][1] - 1 / 5) < 1e-9);
  const [p0, p1] = [r.points[0], r.points[1]];
  assert.ok(Math.abs((p1[1] - p0[1]) / (p1[0] - p0[0]) - 2 / 5) < 1e-9);
});

test("gaussian peaks peak at their centres", () => {
  const r = computeModel({ name: "gaussian_peaks", params: { baseline: 0, peaks: [{ center: 300, height: 1, width: 10 }, { center: 450, height: 0.6, width: 15 }] }, samples: 200 }, [200, 600]);
  assert.ok(r);
  const step = 400 / 199;
  const maxima = r.points.filter((p, i, a) => i > 0 && i < a.length - 1 && p[1] > a[i - 1][1] && p[1] >= a[i + 1][1]).map((p) => p[0]);
  assert.equal(maxima.length, 2);
  assert.ok(Math.abs(maxima[0] - 300) <= step);
  assert.ok(Math.abs(maxima[1] - 450) <= step);
});

test("titration curves have the right shape", () => {
  // 101 samples over 0–50 mL land exactly on 12.5, 25 and 40 mL (the curve is near-vertical at 25 mL).
  const weak = computeModel({ name: "titration", params: { type: "weak_acid_strong_base", ca: 0.1, va: 25, cb: 0.1, pka: 4.76 }, samples: 101 }, [0, 50]);
  assert.ok(weak);
  assert.ok(Math.abs(yAt(weak.points, 0) - 2.88) < 0.1);
  assert.ok(Math.abs(yAt(weak.points, 12.5) - 4.76) < 0.1);
  assert.ok(Math.abs(yAt(weak.points, 25) - 8.72) < 0.3);
  assert.ok(yAt(weak.points, 40) > 12);
  const strong = computeModel({ name: "titration", params: { type: "strong_acid_strong_base", ca: 0.1, va: 25, cb: 0.1 }, samples: 101 }, [0, 50]);
  assert.ok(strong);
  assert.ok(Math.abs(yAt(strong.points, 25) - 7) < 0.2);
});

test("invalid parameters give no curve", () => {
  assert.equal(computeModel({ name: "hill", params: { bottom: 0, top: 1, ec50: 0, n: 1 } }, [0, 10]), null);
  assert.equal(computeModel({ name: "hill", params: { bottom: 0, top: 1, ec50: 1, n: -1 } }, [0, 10]), null);
  assert.equal(computeModel({ name: "gaussian_peaks", params: { baseline: 0, peaks: [{ center: 1, height: 1, width: 0 }] } }, [0, 10]), null);
  assert.equal(computeModel({ name: "nonsense", params: {} }, [0, 10]), null);
  assert.equal(computeModel({ name: "linear" }, [0, 10]), null);
});

test("samples are clamped and the equation is described", () => {
  const r = computeModel({ name: "linear", params: { m: 2, c: 1 }, samples: 5000 }, [0, 10]);
  assert.ok(r);
  assert.equal(r.points.length, 200);
  assert.match(r.equation, /2/);
  assert.match(r.equation, /1/);
  assert.equal(computeModel({ name: "linear", params: { m: 2, c: 1 } }, [0, 10])?.points.length, 80);
});
