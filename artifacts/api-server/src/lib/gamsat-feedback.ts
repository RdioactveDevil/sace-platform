// The GAMSAT feedback page's data (docs/superpowers/specs/2026-12-02-gamsat-
// feedback-design.md): who may see a student's page, and one summary of their
// estimates, weakest skills, mocks and essays. The maths lives in
// gamsat-feedback-math.ts; this file only loads and assembles.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Caller } from "./auth";
import {
  firstAnswers, practiceEstimate, pickMock, blend, writingEstimate, trendArrow, skillTallies,
  WINDOW_DAYS, TREND_OFFSET_DAYS, type PracticeAnswer, type MockPoint, type EssayMark, type Section,
} from "./gamsat-feedback-math";
import { estimatedScore, percentile, overallScore, scoreReasoning, COHORT_MIN } from "./mock-scoring";
import { cohortAttempts } from "./mock-cohort";
import { sectionOf } from "./mock-papers";
import { settle, type SittingState } from "./mock-sitting";
import { GAMSAT_SKILLS } from "./gamsat-skills";
import { hiddenIds } from "./gamsat-pullback";

type Obj = Record<string, unknown>;
type Who = Pick<Caller, "userId" | "isAdmin">;
type Result = { status: number; body: Record<string, unknown> };
const DAY = 86_400_000;
const PAGE = 1000;
const CHUNK = 200;
const LAST_ESSAY_ROWS = 5;
const GAMSAT_ESSAY_TYPES = ["gamsat_argument", "gamsat_reflective"];
const ms = (v: unknown) => (typeof v === "number" ? v : Date.parse(String(v)));

/** The student themself, an admin, or a tutor linked to the student. */
export async function canViewStudent(db: SupabaseClient, caller: Who, studentId: string): Promise<boolean> {
  if (caller.userId === studentId || caller.isAdmin) return true;
  const { data } = await db.from("tutor_students").select("student_id").eq("tutor_id", caller.userId).eq("student_id", studentId);
  return ((data || []) as Obj[]).length > 0;
}

/** Practice answers from the last 90 days, with each question's section, difficulty and skills. */
async function loadPractice(db: SupabaseClient, studentId: string, now: number): Promise<PracticeAnswer[]> {
  const rows: Obj[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data } = await db.from("answer_log").select("question_id, correct, answered_at").eq("user_id", studentId)
      .gte("answered_at", new Date(now - (WINDOW_DAYS + TREND_OFFSET_DAYS) * DAY).toISOString()).order("answered_at").range(from, from + PAGE - 1);
    const page = (data || []) as Obj[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  const ids = [...new Set(rows.map((r) => String(r.question_id)))];
  const qs = new Map<string, Obj>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data } = await db.from("questions").select("id, subject, skills, difficulty").in("id", ids.slice(i, i + CHUNK));
    for (const q of (data || []) as Obj[]) qs.set(String(q.id), q);
  }
  // Retired or pulled questions don't count: a wrong key shouldn't stay in a student's estimate.
  const hidden = await hiddenIds(db, ids);
  const out: PracticeAnswer[] = [];
  for (const r of rows) {
    if (hidden.has(String(r.question_id))) continue;
    const q = qs.get(String(r.question_id));
    const section = q ? sectionOf(String(q.subject || "")) : null;
    if (!q || !section) continue;
    out.push({ questionId: String(r.question_id), correct: !!r.correct, at: ms(r.answered_at), section, difficulty: Number(q.difficulty) || 3, skills: Array.isArray(q.skills) ? (q.skills as string[]) : [] });
  }
  return out;
}

type SectionResult = { score: number; submittedAt: number; percentile?: number; items: Array<{ skills: string[]; correct: boolean }> };

/** A reasoning attempt's submitted sections (settled at `now`, so a section closed by time counts once its deadline passed). */
function reasoningSections(attempt: Obj, questions: Obj[], now: number): Partial<Record<Section, SectionResult>> {
  const state = settle(attempt.state as SittingState, now);
  const answers = (attempt.answers as Obj) || {};
  const stored = (attempt.scores as Record<string, Obj> | null) || {};
  const out: Partial<Record<Section, SectionResult>> = {};
  for (const sec of ["s1", "s3"] as const) {
    const submittedAt = state.sections[sec]?.submittedAt;
    if (submittedAt == null) continue;
    const qs = questions.filter((q) => q.section === sec && !q.voided_at);
    const items = qs.map((q) => ({ skills: Array.isArray(q.skills) ? (q.skills as string[]) : [], correct: ((answers[String(q.id)] as { choice?: number | null } | undefined)?.choice ?? null) === q.answer_index }));
    const storedScore = stored[sec]?.score;
    if (typeof storedScore !== "number" && !qs.length) continue;
    const score = typeof storedScore === "number" ? storedScore : estimatedScore(scoreReasoning(qs, answers)[sec].p);
    const pct = stored[sec]?.percentile;
    out[sec] = { score, submittedAt, items, ...(typeof pct === "number" ? { percentile: pct } : {}) };
  }
  return out;
}

const writingBands = (a: Obj) => {
  const e = (a.essays as Record<string, Obj> | null) || {};
  return { A: typeof e.A?.band === "number" ? (e.A.band as number) : null, B: typeof e.B?.band === "number" ? (e.B.band as number) : null };
};
const writingDone = (a: Obj, now: number) => !!a.finished_at || settle(a.state as SittingState, now).section === "done";

/** One summary of a student's GAMSAT feedback, for them, their tutors or an admin. */
export async function gamsatFeedback(db: SupabaseClient, caller: Who, studentId: string, now: number): Promise<Result> {
  if (!studentId || !(await canViewStudent(db, caller, studentId))) return { status: 403, body: { error: "You can't see this student's feedback" } };
  const canEdit = caller.userId === studentId;
  // Attempt ids: the student (for their results links) and admins (for "Reset first attempt"); never tutors.
  const showIds = canEdit || caller.isAdmin;
  const windowFrom = now - WINDOW_DAYS * DAY;
  const before = now - TREND_OFFSET_DAYS * DAY;

  // Practice.
  const practice = await loadPractice(db, studentId, now);
  const firstNow = firstAnswers(practice, windowFrom, now + 1);
  const firstBefore = firstAnswers(practice, before - WINDOW_DAYS * DAY, before);

  // Mocks: the student's attempts, each paper's questions once.
  const { data: attemptRows } = await db.from("mock_attempts").select("*").eq("user_id", studentId);
  const attempts = (attemptRows || []) as Obj[];
  const paperIds = [...new Set(attempts.map((a) => String(a.paper_id)))];
  const questionsByPaper = new Map<string, Obj[]>();
  for (const pid of paperIds) {
    const { data } = await db.from("mock_questions").select("*").eq("paper_id", pid);
    questionsByPaper.set(pid, (data || []) as Obj[]);
  }
  const reasoning = attempts.filter((a) => a.sitting === "reasoning").map((a) => ({ a, secs: reasoningSections(a, questionsByPaper.get(String(a.paper_id)) || [], now) }));
  const points: Record<Section, MockPoint[]> = { s1: [], s3: [] };
  const mockItems: Array<{ skills: string[]; correct: boolean }> = [];
  for (const { a, secs } of reasoning) {
    for (const sec of ["s1", "s3"] as const) {
      const r = secs[sec];
      if (!r) continue;
      points[sec].push({ score: r.score, finishedAt: r.submittedAt, first: !!a.first_attempt });
      // Skills count a mock's questions once: first attempts only (retakes repeat seen questions).
      if (a.first_attempt && r.submittedAt >= windowFrom) mockItems.push(...r.items);
    }
  }

  // Essays: server-written practice marks and finished mock writing.
  const { data: markRows } = await db.from("gamsat_essay_marks").select("*").eq("user_id", studentId);
  const marksByAttempt = new Map(((markRows || []) as Obj[]).map((m) => [String(m.attempt_id), m]));
  const marks: EssayMark[] = ((markRows || []) as Obj[]).map((m) => ({ task: m.task === "B" ? "B" : "A", band: Number(m.band), at: ms(m.marked_at) }));
  const writingAttempts = attempts.filter((a) => a.sitting === "writing" && writingDone(a, now));
  for (const a of writingAttempts) {
    const b = writingBands(a);
    const at = ms(a.finished_at ?? a.created_at);
    if (b.A != null) marks.push({ task: "A", band: b.A, at });
    if (b.B != null) marks.push({ task: "B", band: b.B, at });
  }

  // Estimates.
  const estimate = (sec: Section) => {
    const pNow = practiceEstimate(firstNow, sec);
    const pBefore = practiceEstimate(firstBefore, sec);
    const bNow = blend(pickMock(points[sec], now), pNow.score);
    const bBefore = blend(pickMock(points[sec].filter((m) => m.finishedAt < before), before), pBefore.score);
    if (!bNow) return { score: null, basis: null, answered: pNow.answered, needed: "needed" in pNow ? pNow.needed : 0, trend: null, _before: bBefore?.score ?? null };
    return { score: bNow.score, basis: bNow.basis, answered: pNow.answered, trend: trendArrow(bNow.score, bBefore?.score ?? null), _before: bBefore?.score ?? null };
  };
  const s1 = estimate("s1"), s3 = estimate("s3");
  const wNow = writingEstimate(marks, now + 1), wBefore = writingEstimate(marks, before);
  const s2 = wNow.score == null
    ? { score: null, basis: null, essays: wNow.essays, needed: "needed" in wNow ? wNow.needed : 0, trend: null, _before: wBefore.score }
    : { score: wNow.score, basis: "essays", essays: wNow.essays, trend: trendArrow(wNow.score, wBefore.score), _before: wBefore.score };
  const { data: targetRow } = await db.from("gamsat_targets").select("target").eq("user_id", studentId).maybeSingle();
  const target = typeof (targetRow as Obj | null)?.target === "number" ? ((targetRow as Obj).target as number) : null;
  const all = [s1.score, s2.score, s3.score];
  const overallNow = all.every((x) => typeof x === "number") ? overallScore(s1.score as number, s2.score as number, s3.score as number) : null;
  const beforeAll = [s1._before, s2._before, s3._before];
  const overallBefore = beforeAll.every((x) => typeof x === "number") ? overallScore(beforeAll[0] as number, beforeAll[1] as number, beforeAll[2] as number) : null;
  const strip = ({ _before, ...rest }: { _before: unknown } & Obj) => rest;
  const estimates = {
    s1: strip(s1), s2: strip(s2), s3: strip(s3),
    overall: { score: overallNow, trend: trendArrow(overallNow, overallBefore), ...(overallNow != null && target != null ? { gap: target - overallNow } : {}) },
  };

  // Skills: first practice answers plus submitted mock sections, last 60 days.
  const skills = skillTallies([...firstNow.map((a) => ({ skills: a.skills, correct: a.correct })), ...mockItems]);

  // Mocks: one line per paper the student has a first attempt at.
  const mocks: Obj[] = [];
  for (const pid of paperIds) {
    const firstW = attempts.find((a) => a.paper_id === pid && a.sitting === "writing" && a.first_attempt && writingDone(a, now));
    const firstR = reasoning.find((x) => x.a.paper_id === pid && x.a.first_attempt && (x.secs.s1 || x.secs.s3));
    if (!firstW && !firstR) continue;
    const { data: paper } = await db.from("mock_papers").select("id, name").eq("id", pid).maybeSingle();
    const line: Obj = { paperId: pid, name: String((paper as Obj | null)?.name || "Mock") };
    let s2Score: number | null = null;
    if (firstW) {
      const b = writingBands(firstW);
      s2Score = b.A != null && b.B != null ? (b.A + b.B) / 2 : null;
      const w: Obj = { s2: s2Score, ...(showIds ? { attemptId: String(firstW.id) } : {}) };
      if (s2Score != null) {
        const cohort = await cohortFor(db, pid, questionsByPaper.get(pid) || [], now);
        if (cohort.s2.length >= COHORT_MIN) w.percentile = percentile(s2Score, cohort.s2);
      }
      line.writing = w;
    }
    if (firstR) {
      const { s1: r1, s3: r3 } = firstR.secs;
      line.reasoning = { s1: r1?.score ?? null, s3: r3?.score ?? null, ...(r1?.percentile != null ? { s1Percentile: r1.percentile } : {}), ...(r3?.percentile != null ? { s3Percentile: r3.percentile } : {}), ...(showIds ? { attemptId: String(firstR.a.id) } : {}) };
      if (s2Score != null && r1 && r3) {
        const score = overallScore(r1.score, s2Score, r3.score);
        const overall: Obj = { score };
        const cohort = await cohortFor(db, pid, questionsByPaper.get(pid) || [], now);
        if (cohort.overalls.length >= COHORT_MIN) overall.percentile = percentile(score, cohort.overalls);
        line.overall = overall;
      }
    }
    mocks.push(line);
  }

  // Essays: the last 5 GAMSAT essays, practice and mock.
  const { data: practiceEssays } = await db.from("writing_attempts").select("*").eq("user_id", studentId).in("essay_type", GAMSAT_ESSAY_TYPES).order("created_at", { ascending: false }).limit(LAST_ESSAY_ROWS);
  const essayRows: Obj[] = ((practiceEssays || []) as Obj[]).map((e) => {
    const fb = (e.feedback as Obj | null) || {};
    const mark = marksByAttempt.get(String(e.id));
    return { attemptId: String(e.id), source: "practice", task: e.essay_type === "gamsat_reflective" ? "B" : "A", band: mark ? Number(mark.band) : null,
      createdAt: e.created_at, overallImpression: fb.overallImpression ?? null, criteriaScores: Array.isArray(fb.criteriaScores) ? fb.criteriaScores : [] };
  });
  for (const a of writingAttempts) {
    const e = (a.essays as Record<string, Obj> | null) || {};
    for (const task of ["A", "B"] as const) {
      const fb = (e[task]?.feedback as Obj | null) || {};
      essayRows.push({ ...(showIds ? { attemptId: String(a.id) } : {}), source: "mock", task, band: typeof e[task]?.band === "number" ? e[task].band : null,
        createdAt: a.finished_at ?? a.created_at, overallImpression: fb.overallImpression ?? null, criteriaScores: Array.isArray(fb.criteriaScores) ? fb.criteriaScores : [] });
    }
  }
  const essays = essayRows.sort((x, y) => ms(y.createdAt) - ms(x.createdAt)).slice(0, LAST_ESSAY_ROWS);
  const crit = new Map<string, number[]>();
  for (const e of essays) for (const c of e.criteriaScores as Array<{ name?: unknown; score?: unknown }>) {
    if (typeof c?.name !== "string" || typeof c.score !== "number") continue;
    crit.set(c.name, [...(crit.get(c.name) || []), c.score]);
  }
  const criteriaAverages = [...crit.entries()].map(([name, xs]) => ({ name, avg: xs.reduce((s, x) => s + x, 0) / xs.length })).sort((a, b) => a.avg - b.avg);

  return { status: 200, body: { estimates, target, skills, mocks, essays, criteriaAverages, viewer: { canEdit, isAdmin: caller.isAdmin } } };
}

// A paper's cohort scores for percentiles: Section 2 of every finished first
// Writing sitting, and the overall of everyone with both first sittings.
// Fetched once per paper and kept for ten minutes, so page loads don't pull
// whole cohorts (essay texts included) every time.
const COHORT_TTL = 10 * 60_000;
type CohortScores = { at: number; s2: number[]; overalls: number[] };
const cohortCache = new Map<string, CohortScores>();

export function clearCohortCache(): void { cohortCache.clear(); }

async function cohortFor(db: SupabaseClient, paperId: string, questions: Obj[], now: number): Promise<CohortScores> {
  const hit = cohortCache.get(paperId);
  if (hit && now >= hit.at && now - hit.at < COHORT_TTL) return hit;
  const writing = new Map<string, number>();
  for (const a of await cohortAttempts(db, paperId, "writing")) {
    const b = writingBands(a);
    if (b.A != null && b.B != null) writing.set(String(a.user_id), (b.A + b.B) / 2);
  }
  const overalls: number[] = [];
  for (const a of await cohortAttempts(db, paperId, "reasoning")) {
    const w = writing.get(String(a.user_id));
    const secs = reasoningSections(a, questions, now);
    if (w == null || !secs.s1 || !secs.s3) continue;
    overalls.push(overallScore(secs.s1.score, w, secs.s3.score));
  }
  const entry = { at: now, s2: [...writing.values()], overalls };
  cohortCache.set(paperId, entry);
  return entry;
}

/** Set the caller's own target overall score (an integer 0–100). */
export async function setTarget(db: SupabaseClient, caller: Who, body: unknown): Promise<Result> {
  const t = (body as { target?: unknown } | null)?.target;
  if (typeof t !== "number" || !Number.isInteger(t) || t < 0 || t > 100) return { status: 400, body: { error: "The target is a whole number from 0 to 100" } };
  const { data: existing } = await db.from("gamsat_targets").select("user_id").eq("user_id", caller.userId).maybeSingle();
  const row = { target: t, updated_at: new Date().toISOString() };
  const { error } = existing
    ? await db.from("gamsat_targets").update(row).eq("user_id", caller.userId)
    : await db.from("gamsat_targets").insert({ user_id: caller.userId, ...row });
  if (error) return { status: 500, body: { error: error.message } };
  return { status: 200, body: { target: t } };
}

const PRACTICE_SET = 10;
const RECENT_CORRECT_DAYS = 60;

/**
 * About 10 practice question ids that test one skill: whole units (a passage
 * set brings all its questions, in order), units the student hasn't answered
 * first, then units with a wrong latest answer, then units last got right more
 * than 60 days ago; units all right within 60 days are left out.
 */
type RankedUnit = { key: string; rank: number; taggedCount: number; ids: string[] };

/**
 * The live units that test one skill, ranked for this student: never answered
 * first, then a wrong latest answer, then all right more than 60 days ago
 * (all right within 60 days are left out). Hidden questions and the units in
 * `exclude` (unit keys: passage id, or a lone question's id) are skipped.
 */
export async function rankUnitsForSkill(db: SupabaseClient, userId: string, skill: string, now: number, exclude: Set<string> = new Set()):
  Promise<{ units: RankedUnit[]; subject?: string }> {
  const section = skillSection(skill);
  if (!section) return { units: [] };
  const { data: curricula } = await db.from("curricula").select("id, name").eq("level_label", "GAMSAT");
  const matching = ((curricula || []) as Obj[]).filter((c) => sectionOf(String(c.name)) === section);
  const curriculumIds = matching.map((c) => String(c.id));
  if (!curriculumIds.length) return { units: [] };
  // The subject practice switches to, so the session loads this section's bank.
  const subject = String(matching[0].name);
  const all: Obj[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data } = await db.from("questions").select("id, skills, passage_id, set_position").in("curriculum_id", curriculumIds).range(from, from + PAGE - 1);
    const page = (data || []) as Obj[];
    all.push(...page);
    if (page.length < PAGE) break;
  }
  const hidden = new Set<string>();
  const allIds = all.map((x) => String(x.id));
  for (let i = 0; i < allIds.length; i += CHUNK) {
    const { data } = await db.from("curriculum_hidden_questions").select("question_id").in("question_id", allIds.slice(i, i + CHUNK));
    for (const h of (data || []) as Obj[]) hidden.add(String(h.question_id));
  }
  const units = new Map<string, Obj[]>();
  for (const x of all) {
    if (hidden.has(String(x.id))) continue;
    const key = String(x.passage_id || x.id);
    if (exclude.has(key)) continue;
    units.set(key, [...(units.get(key) || []), x]);
  }
  const tagged = (x: Obj) => Array.isArray(x.skills) && (x.skills as string[]).includes(skill);
  const candidates = [...units.entries()].filter(([, qs]) => qs.some(tagged));
  const candidateIds = candidates.flatMap(([, qs]) => qs.map((x) => String(x.id)));
  const latest = new Map<string, { correct: boolean; at: number }>();
  for (let i = 0; i < candidateIds.length; i += CHUNK) {
    const { data } = await db.from("answer_log").select("question_id, correct, answered_at").eq("user_id", userId).in("question_id", candidateIds.slice(i, i + CHUNK));
    for (const a of (data || []) as Obj[]) {
      const at = ms(a.answered_at), id = String(a.question_id);
      const seen = latest.get(id);
      if (!seen || at > seen.at) latest.set(id, { correct: !!a.correct, at });
    }
  }
  const ranked: RankedUnit[] = [];
  for (const [key, qs] of candidates) {
    const answers = qs.map((x) => latest.get(String(x.id))).filter((a): a is { correct: boolean; at: number } => !!a);
    let rank: number;
    if (!answers.length) rank = 0;
    else if (answers.some((a) => !a.correct)) rank = 1;
    else if (answers.some((a) => now - a.at <= RECENT_CORRECT_DAYS * DAY)) continue;
    else rank = 2;
    const ordered = [...qs].sort((a, b) => (Number(a.set_position) || 0) - (Number(b.set_position) || 0));
    ranked.push({ key, rank, taggedCount: qs.filter(tagged).length, ids: ordered.map((x) => String(x.id)) });
  }
  ranked.sort((a, b) => a.rank - b.rank || b.taggedCount - a.taggedCount || a.key.localeCompare(b.key));
  return { units: ranked, subject };
}

/** About 10 question ids that test one skill, in whole units (see rankUnitsForSkill). */
export async function practiceSet(db: SupabaseClient, userId: string, skill: string, now: number): Promise<{ ids: string[]; subject?: string }> {
  const { units, subject } = await rankUnitsForSkill(db, userId, skill, now);
  if (!subject) return { ids: [] };
  const ids: string[] = [];
  for (const u of units) {
    if (ids.length >= PRACTICE_SET) break;
    ids.push(...u.ids);
  }
  return { ids, subject };
}

/**
 * A GAMSAT comeback after a set with misses: one whole unseen unit on the
 * skill missed most (then the next skill), never the unit just missed.
 */
export async function comebackSet(db: SupabaseClient, userId: string, missedQuestionIds: string[], now: number): Promise<{ ids: string[]; subject?: string; skill?: string }> {
  if (!missedQuestionIds.length) return { ids: [] };
  const { data } = await db.from("questions").select("id, skills, passage_id").in("id", missedQuestionIds);
  const missed = (data || []) as Obj[];
  const exclude = new Set(missed.map((q) => String(q.passage_id || q.id)));
  const counts = new Map<string, number>();
  for (const q of missed) for (const sk of (Array.isArray(q.skills) ? (q.skills as string[]) : [])) counts.set(sk, (counts.get(sk) || 0) + 1);
  const order = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([sk]) => sk);
  for (const skill of order) {
    const { units, subject } = await rankUnitsForSkill(db, userId, skill, now, exclude);
    if (units.length) return { ids: units[0].ids, subject, skill };
  }
  return { ids: [] };
}

function skillSection(skill: string): Section | null {
  for (const sec of ["s1", "s3"] as const) if (GAMSAT_SKILLS[sec].some((s) => s.id === skill)) return sec;
  return null;
}
