// The maths behind the GAMSAT feedback page (docs/superpowers/specs/
// 2026-12-02-gamsat-feedback-design.md): estimated section scores from
// practice, blending in a recent mock, Section 2 from essay bands, the trend
// arrow, and accuracy per skill. Pure functions; lib/gamsat-feedback.ts loads
// the data.

import { estimatedScore } from "./mock-scoring";
import { bandOf, DIFFICULTY_TARGET } from "./gamsat-bank";
import { GAMSAT_SKILLS } from "./gamsat-skills";

const DAY = 86_400_000;
export const WINDOW_DAYS = 60;
export const TREND_OFFSET_DAYS = 30;
export const MIN_SECTION = 60;
export const MIN_BAND = 5;
export const MIN_ESSAYS = 2;
export const LAST_ESSAYS = 4;
export const MIN_SKILL = 10;
export const MOCK_DAYS = 56;
export const W_FIRST = 0.6;
export const W_RETAKE = 0.3;

export type Section = "s1" | "s3";
export type PracticeAnswer = { questionId: string; correct: boolean; at: number; section: Section; difficulty: number; skills: string[] };
export type MockPoint = { score: number; finishedAt: number; first: boolean };
export type EssayMark = { task: "A" | "B"; band: number; at: number };
export type Basis = "mock+practice" | "mock" | "retake" | "practice";

/** Each question's earliest answer with from ≤ at < to (redos and re-serves don't count again). */
export function firstAnswers(answers: PracticeAnswer[], from: number, to: number): PracticeAnswer[] {
  const first = new Map<string, PracticeAnswer>();
  for (const a of answers) {
    if (a.at < from || a.at >= to) continue;
    const seen = first.get(a.questionId);
    if (!seen || a.at < seen.at) first.set(a.questionId, a);
  }
  return [...first.values()];
}

/**
 * A section's estimate from practice: accuracy per difficulty band, recombined
 * in the mock's difficulty mix (a thin band uses the section's overall
 * accuracy), then the mock curve.
 */
export function practiceEstimate(answers: PracticeAnswer[], section: Section):
  { score: number; answered: number } | { score: null; answered: number; needed: number } {
  const mine = answers.filter((a) => a.section === section);
  if (mine.length < MIN_SECTION) return { score: null, answered: mine.length, needed: MIN_SECTION - mine.length };
  const overall = mine.filter((a) => a.correct).length / mine.length;
  let p = 0;
  for (const band of ["easy", "medium", "hard"] as const) {
    const inBand = mine.filter((a) => bandOf(a.difficulty) === band);
    const acc = inBand.length >= MIN_BAND ? inBand.filter((a) => a.correct).length / inBand.length : overall;
    p += DIFFICULTY_TARGET[band] * acc;
  }
  return { score: estimatedScore(p), answered: mine.length };
}

/** The mock that counts: the latest first attempt within 56 days, else the latest retake within 56 days. */
export function pickMock(points: MockPoint[], now: number): MockPoint | null {
  const recent = points.filter((m) => now - m.finishedAt <= MOCK_DAYS * DAY);
  const latest = (xs: MockPoint[]) => xs.reduce<MockPoint | null>((best, m) => (!best || m.finishedAt > best.finishedAt ? m : best), null);
  return latest(recent.filter((m) => m.first)) ?? latest(recent.filter((m) => !m.first));
}

/** Blend a mock with practice: w = 0.6 for a first attempt, 0.3 for a retake. */
export function blend(mock: MockPoint | null, practice: number | null): { score: number; basis: Basis } | null {
  if (mock && practice != null) {
    const w = mock.first ? W_FIRST : W_RETAKE;
    return { score: w * mock.score + (1 - w) * practice, basis: "mock+practice" };
  }
  if (mock) return { score: mock.score, basis: mock.first ? "mock" : "retake" };
  if (practice != null) return { score: practice, basis: "practice" };
  return null;
}

/** Section 2: the last 4 essay bands before `to`; Task A and Task B weighted evenly when both appear. */
export function writingEstimate(marks: EssayMark[], to: number):
  { score: number; essays: number } | { score: null; essays: number; needed: number } {
  const last = marks.filter((m) => m.at < to).sort((a, b) => b.at - a.at).slice(0, LAST_ESSAYS);
  if (last.length < MIN_ESSAYS) return { score: null, essays: last.length, needed: MIN_ESSAYS - last.length };
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const a = last.filter((m) => m.task === "A").map((m) => m.band);
  const b = last.filter((m) => m.task === "B").map((m) => m.band);
  const score = a.length && b.length ? (mean(a) + mean(b)) / 2 : mean(last.map((m) => m.band));
  return { score, essays: last.length };
}

/** Up or down against 30 days ago, when both exist and differ by at least 1. */
export function trendArrow(now: number | null, before: number | null): "up" | "down" | null {
  if (now == null || before == null || Math.abs(now - before) < 1) return null;
  return now > before ? "up" : "down";
}

const SKILL_INFO = new Map<string, { name: string; section: Section }>(
  (["s1", "s3"] as const).flatMap((section) => GAMSAT_SKILLS[section].map((s) => [s.id, { name: s.name, section }] as const)),
);

export type SkillRow = { id: string; name: string; section: Section | null; correct: number; total: number; pct: number };

/** Accuracy per skill (each answer counts toward every skill its question carries): 10+ answers only, weakest first. */
export function skillTallies(items: Array<{ skills: string[]; correct: boolean }>): SkillRow[] {
  const tally = new Map<string, { correct: number; total: number }>();
  for (const it of items) {
    for (const sk of new Set(it.skills || [])) {
      const t = tally.get(sk) ?? { correct: 0, total: 0 };
      t.total++;
      if (it.correct) t.correct++;
      tally.set(sk, t);
    }
  }
  return [...tally.entries()]
    .filter(([, t]) => t.total >= MIN_SKILL)
    .map(([id, t]) => ({ id, name: SKILL_INFO.get(id)?.name ?? id, section: SKILL_INFO.get(id)?.section ?? null, ...t, pct: Math.round((t.correct / t.total) * 100) }))
    .sort((x, y) => x.correct / x.total - y.correct / y.total || y.total - x.total);
}
