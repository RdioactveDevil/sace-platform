// Scoring GAMSAT mocks. Sections 1 and 3 turn the share correct into an
// estimated scaled score: a fixed curve until 50 candidates have finished the
// paper, then the candidate's percentile among them mapped onto a normal
// distribution. Section 2 is the mean of the two AI-marked essay bands. The
// overall score is (S1 + S2 + 2 × S3) / 4 from unrounded section scores.
// Every score is an estimate, never an official ACER result.

import type { SupabaseClient } from "@supabase/supabase-js";
import { cohortAttempts } from "./mock-cohort";
import { settle, type SittingState } from "./mock-sitting";
import { markEssay, type Feedback } from "./essay-marking";
import { formatThemePrompt, type Quote } from "./writing-themes";

type Obj = Record<string, unknown>;
type Result = { status: number; body: Record<string, unknown> };
type Who = { userId: string };
export type Mark = (task: "A" | "B", prompt: string, text: string) => Promise<Feedback>;

/** Finished first attempts needed before scores are scaled against the cohort. */
export const COHORT_MIN = 50;
const CURVE: Array<[number, number]> = [[0, 20], [0.3, 40], [0.5, 55], [0.65, 62], [0.75, 68], [0.9, 78], [1, 85]];
const COHORT_MEAN = 58, COHORT_SD = 10;

/** Fraction correct → estimated section score, on the fixed curve (unrounded). */
export function estimatedScore(p: number): number {
  const x = Math.min(1, Math.max(0, p));
  for (let i = 1; i < CURVE.length; i++) {
    const [x0, y0] = CURVE[i - 1], [x1, y1] = CURVE[i];
    if (x <= x1) return Math.min(100, Math.max(0, y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)));
  }
  return CURVE[CURVE.length - 1][1];
}

/** Percentile of a value among values: share strictly below plus half of ties, 0–100. */
export function percentile(value: number, values: number[]): number {
  if (!values.length) return 50;
  const below = values.filter((v) => v < value).length, ties = values.filter((v) => v === value).length;
  return ((below + ties / 2) / values.length) * 100;
}

/** Inverse of the standard normal CDF (Acklam's rational approximation). */
function inverseNormal(p: number): number {
  const a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924];
  const b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857];
  const c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497, 2.93816398269878];
  const d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742];
  const lo = 0.02425, hi = 1 - lo;
  if (p < lo) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > hi) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** A percentile mapped onto N(58, 10), clamped to 0–100. */
export function cohortScore(pct: number): number {
  const p = Math.min(99.5, Math.max(0.5, pct)) / 100;
  return Math.min(100, Math.max(0, COHORT_MEAN + COHORT_SD * inverseNormal(p)));
}

/** (S1 + S2 + 2 × S3) / 4, unrounded. */
export function overallScore(s1: number, s2: number, s3: number): number {
  return (s1 + s2 + 2 * s3) / 4;
}

type Tally = { correct: number; total: number; p: number };
/** Correct answers per section and per skill; voided questions are left out. */
export function scoreReasoning(questions: Obj[], answers: Obj): { s1: Tally; s3: Tally; skills: Record<string, { correct: number; total: number }> } {
  const t = { s1: { correct: 0, total: 0 }, s3: { correct: 0, total: 0 } };
  const skills: Record<string, { correct: number; total: number }> = {};
  for (const q of questions) {
    if (q.voided_at) continue;
    const sec = q.section === "s3" ? "s3" : "s1";
    const right = ((answers[String(q.id)] as { choice?: number | null } | undefined)?.choice ?? null) === q.answer_index;
    t[sec].total++;
    if (right) t[sec].correct++;
    for (const sk of (Array.isArray(q.skills) ? q.skills : []) as string[]) {
      skills[sk] ??= { correct: 0, total: 0 };
      skills[sk].total++;
      if (right) skills[sk].correct++;
    }
  }
  const tally = (x: { correct: number; total: number }): Tally => ({ ...x, p: x.total ? x.correct / x.total : 0 });
  return { s1: tally(t.s1), s3: tally(t.s3), skills };
}

const submitted = (state: SittingState, sec: string) => !!(state.sections as Obj)[sec] && (state.sections as Record<string, { submittedAt?: number }>)[sec].submittedAt != null;

/** Section scores for a reasoning attempt: only for submitted sections, scaled once the cohort is big enough. */
async function reasoningScores(db: SupabaseClient, attempt: Obj, questions: Obj[]): Promise<Obj> {
  const state = attempt.state as SittingState;
  // Only submitted sections count, so nothing here moves with an open section's answers.
  const done = questions.filter((q) => submitted(state, q.section === "s3" ? "s3" : "s1"));
  const mine = scoreReasoning(done, (attempt.answers as Obj) || {});
  const cohort = await cohortAttempts(db, String(attempt.paper_id), "reasoning");
  const out: Obj = { skills: mine.skills };
  for (const sec of ["s1", "s3"] as const) {
    if (!submitted(state, sec)) continue;
    const t = mine[sec];
    if (cohort.length >= COHORT_MIN) {
      const ps = cohort.map((a) => scoreReasoning(questions, (a.answers as Obj) || {})[sec].p);
      const pct = percentile(t.p, ps);
      out[sec] = { ...t, score: cohortScore(pct), method: "scaled", percentile: pct, cohort: cohort.length };
    } else {
      out[sec] = { ...t, score: estimatedScore(t.p), method: "estimated", cohort: cohort.length };
    }
  }
  return out;
}

const defaultMark: Mark = (task, prompt, text) =>
  markEssay({ essayType: task === "A" ? "gamsat_argument" : "gamsat_reflective", subject: "gamsat", prompt, content: text, mode: "full_essay" }, { band: true });

/** Mark any unmarked essays of a submitted writing sitting (an empty task scores 0); failures stay pending for next time. */
async function markWriting(db: SupabaseClient, attempt: Obj, paper: Obj, mark: Mark): Promise<Obj> {
  const essays = { ...((attempt.essays as Obj) || {}) };
  if (!submitted(attempt.state as SittingState, "writing")) return essays;
  let changed = false;
  for (const [task, col] of [["A", "theme_a_id"], ["B", "theme_b_id"]] as const) {
    const e = { ...((essays[task] as Obj) || {}) };
    if (typeof e.band === "number") continue;
    const text = String(e.text || "").trim();
    if (!text) { essays[task] = { ...e, band: 0, feedback: null }; changed = true; continue; }
    const { data: theme } = await db.from("writing_themes").select("*").eq("id", String(paper[col] || "")).maybeSingle();
    const prompt = theme ? formatThemePrompt(String((theme as Obj).theme), (theme as Obj).quotes as Quote[], task) : "";
    try {
      const fb = await mark(task, prompt, text);
      essays[task] = { ...e, band: fb.band ?? null, feedback: fb };
      changed = true;
    } catch {
      essays[task] = { ...e, band: null };
    }
  }
  if (changed) {
    await db.from("mock_attempts").update({ essays }).eq("id", attempt.id as string);
    attempt.essays = essays;
  }
  return essays;
}

function writingScore(essays: Obj): Obj | null {
  const a = (essays.A as Obj | undefined)?.band, b = (essays.B as Obj | undefined)?.band;
  if (typeof a !== "number" || typeof b !== "number") return null;
  return { score: (a + b) / 2, method: "ai_marked" };
}

/** Recompute and store a reasoning attempt's scores (after a question is voided). */
export async function rescoreAttempt(db: SupabaseClient, attemptId: string): Promise<void> {
  const { data } = await db.from("mock_attempts").select("*").eq("id", attemptId).maybeSingle();
  const attempt = data as Obj | null;
  if (!attempt || attempt.sitting !== "reasoning") return;
  const { data: qs } = await db.from("mock_questions").select("*").eq("paper_id", attempt.paper_id as string);
  const scores = await reasoningScores(db, attempt, (qs || []) as Obj[]);
  await db.from("mock_attempts").update({ scores }).eq("id", attemptId);
}

/**
 * A sitting's results: scores for submitted sections, a review (with answers
 * and solutions) of submitted sections only, essay feedback, time used, and
 * the overall score once the candidate's first writing and first reasoning
 * sittings are both finished.
 */
export async function mockResult(db: SupabaseClient, c: Who, attemptId: string, now: number, deps: { mark?: Mark } = {}): Promise<Result> {
  const { data } = await db.from("mock_attempts").select("*").eq("id", attemptId).maybeSingle();
  const attempt = data as Obj | null;
  if (!attempt || attempt.user_id !== c.userId) return { status: 404, body: { error: "Attempt not found" } };
  const state = settle(attempt.state as SittingState, now);
  if (JSON.stringify(state) !== JSON.stringify(attempt.state)) {
    const finished = state.section === "done" && !attempt.finished_at ? { finished_at: new Date(now).toISOString() } : {};
    await db.from("mock_attempts").update({ state, ...finished }).eq("id", attemptId);
    Object.assign(attempt, { state, ...finished });
  }
  const { data: p } = await db.from("mock_papers").select("*").eq("id", attempt.paper_id as string).maybeSingle();
  const paper = (p || {}) as Obj;
  const mark = deps.mark ?? defaultMark;
  const times: Obj = {};
  for (const [sec, t] of Object.entries((state.sections || {}) as Record<string, { startedAt: number; submittedAt?: number }>)) {
    if (t.submittedAt != null) times[sec] = Math.round((t.submittedAt - t.startedAt) / 1000);
  }
  const retake = !attempt.first_attempt;
  const body: Obj = { attempt: { id: attempt.id, sitting: attempt.sitting, finished: !!attempt.finished_at }, retake, times, overall: null, label: "Estimated scores, not official ACER results" };

  if (attempt.sitting === "writing") {
    const essays = await markWriting(db, attempt, paper, mark);
    const s2 = writingScore(essays);
    body.essays = Object.fromEntries(["A", "B"].map((t) => {
      const e = (essays[t] as Obj) || {};
      return [t, { text: e.text ?? "", band: typeof e.band === "number" ? e.band : null, feedback: e.feedback ?? null, pending: submitted(state, "writing") && typeof e.band !== "number" }];
    }));
    body.scores = s2 ? { s2 } : {};
    if (s2) await db.from("mock_attempts").update({ scores: { s2 } }).eq("id", attemptId);
  } else {
    const { data: qs } = await db.from("mock_questions").select("*").eq("paper_id", attempt.paper_id as string);
    const questions = (qs || []) as Obj[];
    const scores = await reasoningScores(db, attempt, questions);
    await db.from("mock_attempts").update({ scores }).eq("id", attemptId);
    body.scores = { ...(scores.s1 ? { s1: scores.s1 } : {}), ...(scores.s3 ? { s3: scores.s3 } : {}) };
    body.skills = scores.skills;
    const order = (paper.item_order as Record<string, string[]>) || {};
    const byId = new Map(questions.map((q) => [String(q.id), q]));
    const answers = (attempt.answers as Obj) || {};
    const review: Obj[] = [];
    for (const sec of ["s1", "s3"]) {
      if (!submitted(state, sec)) continue;
      for (const id of order[sec] || []) {
        const q = byId.get(id);
        if (!q) continue;
        const a = (answers[id] as { choice?: number | null; flagged?: boolean } | undefined) || {};
        review.push({ id, section: sec, question: q.question, options: q.options, answer_index: q.answer_index, solution: q.solution ?? "",
          your_choice: a.choice ?? null, flagged: !!a.flagged, correct: (a.choice ?? null) === q.answer_index, voided: !!q.voided_at,
          mock_passage_id: q.mock_passage_id ?? null, diagram: q.diagram ?? null, table_data: q.table_data ?? null, graph: q.graph ?? null, skills: q.skills ?? [] });
      }
    }
    body.review = review;
    const passageIds = [...new Set(review.map((r) => r.mock_passage_id).filter(Boolean) as string[])];
    if (passageIds.length) {
      const { data: ps } = await db.from("mock_passages").select("*").in("id", passageIds);
      body.passages = ps || [];
    }
  }

  // The overall score: first writing + first reasoning, both finished.
  if (!retake) {
    const { data: firsts } = await db.from("mock_attempts").select("*").eq("user_id", c.userId).eq("paper_id", attempt.paper_id as string).eq("first_attempt", true);
    const w = ((firsts || []) as Obj[]).find((a) => a.sitting === "writing");
    const r = ((firsts || []) as Obj[]).find((a) => a.sitting === "reasoning");
    if (w?.finished_at && r?.finished_at) {
      const essays = w.id === attempt.id ? (attempt.essays as Obj) : await markWriting(db, w, paper, mark);
      const s2 = writingScore(essays || {});
      const { data: qs } = await db.from("mock_questions").select("*").eq("paper_id", attempt.paper_id as string);
      const rs = await reasoningScores(db, r, (qs || []) as Obj[]);
      const s1 = (rs.s1 as Obj | undefined)?.score, s3 = (rs.s3 as Obj | undefined)?.score;
      if (s2 && typeof s1 === "number" && typeof s3 === "number") {
        const score = overallScore(s1, s2.score as number, s3);
        body.overall = { score, rounded: Math.round(score), s1, s2: s2.score, s3 };
      } else {
        body.overall = { pending: true };
      }
    }
  }
  return { status: 200, body };
}
