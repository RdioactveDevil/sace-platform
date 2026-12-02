import { test } from "node:test";
import assert from "node:assert/strict";
import { firstAnswers, practiceEstimate, pickMock, blend, writingEstimate, trendArrow, skillTallies, type PracticeAnswer } from "../src/lib/gamsat-feedback-math.ts";
import { estimatedScore } from "../src/lib/mock-scoring.ts";

const D = 86_400_000, T = 1_800_000_000_000;
let n = 0;
const ans = (difficulty: number, correct: boolean, extra: Partial<PracticeAnswer> = {}): PracticeAnswer =>
  ({ questionId: `q${n++}`, correct, at: T - D, section: "s1", difficulty, skills: [], ...extra });
const many = (count: number, difficulty: number, right: number) => Array.from({ length: count }, (_, i) => ans(difficulty, i < right));

test("only the first answer per question counts", () => {
  const xs = [
    ans(3, true, { questionId: "q1", at: T - 5 * D }),
    ans(3, false, { questionId: "q1", at: T - 10 * D }),
    ans(3, true, { questionId: "q2", at: T - 95 * D }),
  ];
  const got = firstAnswers(xs, T - 60 * D, T);
  assert.equal(got.length, 1);
  assert.deepEqual([got[0].questionId, got[0].correct], ["q1", false]);
});

test("the practice estimate reweights to the mock mix", () => {
  const xs = [...many(20, 1, 20), ...many(30, 3, 15), ...many(10, 5, 0)];
  const r = practiceEstimate(xs, "s1");
  assert.equal(r.answered, 60);
  assert.equal(r.score, estimatedScore(0.25 * 1 + 0.45 * 0.5 + 0.30 * 0));
  assert.equal(practiceEstimate(xs, "s3").score, null, "another section's answers don't count");
});

test("a thin band falls back to the section's overall accuracy", () => {
  const xs = [...many(27, 2, 18), ...many(30, 3, 15), ...many(3, 4, 3)];
  const overall = 36 / 60;
  assert.equal(practiceEstimate(xs, "s1").score, estimatedScore(0.25 * (18 / 27) + 0.45 * 0.5 + 0.30 * overall));
});

test("fewer than 60 answers is not enough yet", () => {
  assert.deepEqual(practiceEstimate(many(59, 3, 30), "s1"), { score: null, answered: 59, needed: 1 });
});

test("blending", () => {
  const first = { score: 60, finishedAt: T - 40 * D, first: true };
  const retake = { score: 70, finishedAt: T - 3 * D, first: false };
  assert.equal(pickMock([retake, first], T), first, "a recent first attempt beats a newer retake");
  assert.equal(pickMock([retake, { ...first, finishedAt: T - 60 * D }], T), retake, "a first attempt over 56 days old doesn't count");
  assert.equal(pickMock([{ ...retake, finishedAt: T - 57 * D }], T), null);
  assert.deepEqual(blend({ score: 60, finishedAt: T, first: true }, 50), { score: 56, basis: "mock+practice" });
  assert.deepEqual(blend({ score: 60, finishedAt: T, first: false }, 50), { score: 53, basis: "mock+practice" });
  assert.deepEqual(blend({ score: 60, finishedAt: T, first: false }, null), { score: 60, basis: "retake" });
  assert.deepEqual(blend({ score: 60, finishedAt: T, first: true }, null), { score: 60, basis: "mock" });
  assert.deepEqual(blend(null, 50), { score: 50, basis: "practice" });
  assert.equal(blend(null, null), null);
});

test("Section 2 uses the last 4 essays, tasks weighted evenly", () => {
  const marks = [
    { task: "A" as const, band: 40, at: T - 50 * D },
    { task: "A" as const, band: 60, at: T - 4 * D }, { task: "A" as const, band: 62, at: T - 3 * D },
    { task: "A" as const, band: 64, at: T - 2 * D }, { task: "B" as const, band: 50, at: T - D },
    { task: "B" as const, band: 99, at: T + D },
  ];
  assert.deepEqual(writingEstimate(marks, T), { score: 56, essays: 4 });
  assert.deepEqual(writingEstimate([{ task: "A", band: 60, at: T - D }], T), { score: null, essays: 1, needed: 1 });
});

test("trend", () => {
  assert.equal(trendArrow(58, 56.5), "up");
  assert.equal(trendArrow(55, 58), "down");
  assert.equal(trendArrow(58, 57.5), null);
  assert.equal(trendArrow(58, null), null);
  assert.equal(trendArrow(null, 50), null);
});

test("skills", () => {
  const items = [
    ...Array.from({ length: 12 }, (_, i) => ({ skills: ["inference"], correct: i < 6 })),
    ...Array.from({ length: 9 }, () => ({ skills: ["main_idea"], correct: true })),
    ...Array.from({ length: 15 }, (_, i) => ({ skills: ["reading_graphs", "mystery_skill"], correct: i < 12 })),
  ];
  const rows = skillTallies(items);
  assert.deepEqual(rows.map((r) => [r.id, r.pct, r.total]), [["inference", 50, 12], ["reading_graphs", 80, 15], ["mystery_skill", 80, 15]]);
  assert.equal(rows[0].name, "Inference and implication");
  assert.equal(rows[0].section, "s1");
  assert.equal(rows[1].section, "s3");
  assert.equal(rows[2].name, "mystery_skill");
});
