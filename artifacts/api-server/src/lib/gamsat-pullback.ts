// Keeping auto-checked GAMSAT sets honest after they go live (docs/superpowers/
// specs/2026-12-02-gamsat-autogen-design.md): questions hidden for these
// reasons are refused to students by the server; an unreviewed set is pulled
// back on 3 reports or a key students keep disagreeing with; and student
// reports are fixed automatically without ever breaking a set apart. Every
// change is logged on the set (passages.fix_log) for Spot-check to show and undo.

import type { SupabaseClient } from "@supabase/supabase-js";
import { describeStimulus, type Stimulus } from "./stimulus";
import { studentSolution, verifyQuestionPayload, withStimulus, type Verdict } from "./verify-question";
import { styleSpec, isGamsatStyle } from "./gamsat-units";
import { logger } from "./logger";

type Obj = Record<string, unknown>;

export const HIDDEN_REASONS = ["retired_spot_check", "pulled_back", "auto_removed"] as const;
const REPORTS_TO_PULL = 3;
const FIRST_ANSWER_CHECK = 20;
const CHECK_EVERY = 10;
const CHUNK = 200;

/** The ids among `ids` hidden for one of the auto-check reasons. */
export async function hiddenIds(db: SupabaseClient, ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data } = await db.from("curriculum_hidden_questions").select("question_id, reason").in("question_id", ids.slice(i, i + CHUNK));
    for (const h of (data || []) as Obj[]) if ((HIDDEN_REASONS as readonly string[]).includes(String(h.reason))) out.add(String(h.question_id));
  }
  return out;
}

/** What a caller may still be served: staff see everything; students lose hidden questions. */
export async function visibleTo(db: SupabaseClient, staff: boolean, ids: Set<string>): Promise<Set<string>> {
  if (staff || !ids.size) return ids;
  const hidden = await hiddenIds(db, [...ids]);
  return new Set([...ids].filter((id) => !hidden.has(id)));
}

/** A set's log row (gate results, fix log, needs_look), kept in gamsat_set_log, which only the server reads. */
export async function readSetLog(db: SupabaseClient, passageId: string): Promise<{ gate_report: unknown; fix_log: Obj[]; needs_look: boolean } | null> {
  const { data } = await db.from("gamsat_set_log").select("*").eq("passage_id", passageId).maybeSingle();
  const row = data as Obj | null;
  return row ? { gate_report: row.gate_report ?? null, fix_log: Array.isArray(row.fix_log) ? (row.fix_log as Obj[]) : [], needs_look: !!row.needs_look } : null;
}

export async function writeSetLog(db: SupabaseClient, passageId: string, patch: Obj): Promise<void> {
  const { data } = await db.from("gamsat_set_log").select("passage_id").eq("passage_id", passageId).maybeSingle();
  const row = { ...patch, updated_at: new Date().toISOString() };
  if (data) await db.from("gamsat_set_log").update(row).eq("passage_id", passageId);
  else await db.from("gamsat_set_log").insert({ passage_id: passageId, fix_log: [], ...row });
}

/** Log a change to a set; an automatic one flags the set for a reviewer to look at. */
async function appendFix(db: SupabaseClient, passageId: string, entry: Obj, automatic = true): Promise<void> {
  const log = (await readSetLog(db, passageId))?.fix_log ?? [];
  await writeSetLog(db, passageId, { fix_log: [...log, { at: new Date().toISOString(), ...entry }], ...(automatic ? { needs_look: true } : {}) });
}

async function hide(db: SupabaseClient, q: Obj, reason: string): Promise<void> {
  // A question holds one hidden row (key: curriculum, question); an already-hidden question stays as it is.
  const { data: already } = await db.from("curriculum_hidden_questions").select("question_id").eq("question_id", String(q.id));
  if (((already || []) as Obj[]).length) return;
  await db.from("curriculum_hidden_questions").insert({ curriculum_id: q.curriculum_id ?? null, question_id: String(q.id), reason });
}

/** Hide every question in a set and mark it pulled, for Spot-check. */
export async function pullBackSet(db: SupabaseClient, passageId: string, why: string): Promise<void> {
  const { data: qs } = await db.from("questions").select("id, curriculum_id").eq("passage_id", passageId);
  for (const q of (qs || []) as Obj[]) await hide(db, q, "pulled_back");
  await db.from("passages").update({ pulled_at: new Date().toISOString() }).eq("id", passageId);
  await appendFix(db, passageId, { kind: "pulled", why });
}

/** The live, auto-checked, unreviewed, not-yet-pulled set a question belongs to (null otherwise). */
async function pullableSet(db: SupabaseClient, questionId: string): Promise<Obj | null> {
  const { data: q } = await db.from("questions").select("id, passage_id").eq("id", questionId).maybeSingle();
  const passageId = (q as Obj | null)?.passage_id;
  if (!passageId) return null;
  const { data: p } = await db.from("passages").select("*").eq("id", String(passageId)).maybeSingle();
  const set = p as Obj | null;
  if (!set || !set.auto_checked || set.reviewed_at || set.pulled_at) return null;
  return set;
}

/** After a report: pull the set when its questions have 3+ reports since it went live. */
export async function checkReportPullBack(db: SupabaseClient, questionId: string): Promise<boolean> {
  const set = await pullableSet(db, questionId);
  if (!set) return false;
  const { data: qs } = await db.from("questions").select("id").eq("passage_id", String(set.id));
  const ids = ((qs || []) as Obj[]).map((q) => String(q.id));
  const { data: reports } = await db.from("question_reports").select("question_id, reported_at").in("question_id", ids);
  const since = set.created_at ? Date.parse(String(set.created_at)) : 0;
  const count = ((reports || []) as Obj[]).filter((r) => !r.reported_at || Date.parse(String(r.reported_at)) >= since).length;
  if (count < REPORTS_TO_PULL) return false;
  await pullBackSet(db, String(set.id), `${count} reports`);
  return true;
}

/**
 * After an answer: at 20 students' first answers and every 10th after, pull
 * the set when a wrong option was picked more often than the key.
 */
export async function checkAnswerPullBack(db: SupabaseClient, questionId: string): Promise<boolean> {
  const set = await pullableSet(db, questionId);
  if (!set) return false;
  const { data: rows } = await db.from("answer_log").select("user_id, selected, answered_at").eq("question_id", questionId).order("answered_at");
  const first = new Map<string, number | null>();
  for (const r of (rows || []) as Obj[]) if (!first.has(String(r.user_id))) first.set(String(r.user_id), typeof r.selected === "number" ? r.selected : null);
  const n = first.size;
  if (n < FIRST_ANSWER_CHECK || (n - FIRST_ANSWER_CHECK) % CHECK_EVERY !== 0) return false;
  const { data: q } = await db.from("questions").select("answer_index").eq("id", questionId).maybeSingle();
  const key = Number((q as Obj | null)?.answer_index);
  const picks = new Map<number, number>();
  for (const s of first.values()) if (s != null) picks.set(s, (picks.get(s) || 0) + 1);
  const keyCount = picks.get(key) || 0;
  const wrongBeats = [...picks].some(([opt, c]) => opt !== key && c > keyCount);
  if (!wrongBeats) return false;
  await pullBackSet(db, String(set.id), `Question ${questionId}: a wrong option was picked more than the key by ${n} students`);
  return true;
}

/** The fewest questions a set of this topic's format may have. */
async function setMinimum(db: SupabaseClient, q: Obj): Promise<number> {
  const { data: t } = await db.from("curriculum_topics").select("question_style").eq("curriculum_id", String(q.curriculum_id ?? "")).eq("name", String(q.topic ?? "")).maybeSingle();
  const style = (t as Obj | null)?.question_style;
  return isGamsatStyle(style) ? styleSpec(style).minQ : 1;
}

type Verify = (q: { question: string; options: string[]; answer_index: number }, imageUrl?: string) => Promise<Verdict>;

/**
 * Fix a student's report on a question inside a GAMSAT set. The checker sees
 * the whole stimulus (text, parts, image, table, chart). A right key is
 * dismissed; a wrong key is rewritten; a bad question is hidden, or the whole
 * set pulled when hiding it would break the set. Nothing is deleted or
 * regenerated on its own.
 */
export async function resolveGamsatReport(db: SupabaseClient, reportId: string, questionId: string, deps: { verify?: Verify } = {}): Promise<void> {
  const verify: Verify = deps.verify ?? ((q, image) => verifyQuestionPayload(q, { maxTokens: 6000, timeoutMs: 120_000 }, image));
  const close = (fields: Obj) => db.from("question_reports").update({ resolved_at: new Date().toISOString(), ...fields }).eq("id", reportId);
  try {
    await db.from("question_reports").update({ ai_status: "processing" }).eq("id", reportId);
    const { data: qRow } = await db.from("questions").select("*").eq("id", questionId).maybeSingle();
    const q = qRow as Obj | null;
    if (!q) { await close({ ai_status: "deleted", resolution_note: "Question no longer exists" }); return; }
    const { data: pRow } = await db.from("passages").select("*").eq("id", String(q.passage_id)).maybeSingle();
    const passage = pRow as Obj | null;
    if (!passage) { await close({ ai_status: "error", resolution_note: "The question's stimulus is missing" }); return; }
    const verdict = await verify({ question: withStimulus(String(q.question), describeStimulus(passage as unknown as Stimulus)), options: q.options as string[], answer_index: Number(q.answer_index) },
      typeof passage.image_url === "string" ? passage.image_url : undefined);

    if (verdict.verdict === "correct") { await close({ ai_status: "dismissed", ai_verdict: verdict, resolution_note: "The key looks right" }); return; }

    const solution = verdict.verdict === "wrong_answer" ? studentSolution(verdict) : null;
    if (verdict.verdict === "wrong_answer" && verdict.correct_index != null && verdict.correct_index !== q.answer_index && solution) {
      await db.from("questions").update({ answer_index: verdict.correct_index, solution }).eq("id", questionId);
      await appendFix(db, String(passage.id), { kind: "key", questionId, from: q.answer_index, to: verdict.correct_index, oldSolution: q.solution ?? "" });
      await close({ ai_status: "fixed_index", ai_verdict: verdict, resolution_note: `answer_index updated to ${verdict.correct_index}` });
      return;
    }

    // A bad question: hide it, unless that would break the set.
    const { data: siblings } = await db.from("questions").select("id, set_position").eq("passage_id", String(passage.id));
    const hidden = await hiddenIds(db, ((siblings || []) as Obj[]).map((s) => String(s.id)));
    const left = ((siblings || []) as Obj[]).filter((s) => !hidden.has(String(s.id)) && String(s.id) !== questionId).length;
    const parts = Array.isArray(passage.parts) ? (passage.parts as Obj[]) : [];
    const anchors = parts.some((p) => Number(p.from_position) === Number(q.set_position));
    if (left < (await setMinimum(db, q)) || anchors) {
      await pullBackSet(db, String(passage.id), `Report on question ${q.set_position}: ${verdict.explanation || verdict.verdict}`.slice(0, 300));
      await close({ ai_status: "pulled", ai_verdict: verdict, resolution_note: "The set was pulled for review" });
      return;
    }
    await hide(db, q, "auto_removed");
    await appendFix(db, String(passage.id), { kind: "hidden", questionId, position: q.set_position ?? null, why: String(verdict.explanation || verdict.verdict).slice(0, 300) });
    await close({ ai_status: "hidden", ai_verdict: verdict, resolution_note: "The question was hidden" });
  } catch (err) {
    logger.error({ err: (err as Error).message, reportId }, "[gamsat-pullback] report fix failed");
    await db.from("question_reports").update({ ai_status: "error", resolution_note: (err as Error).message.slice(0, 300) }).eq("id", reportId);
  }
}

// ── Spot-check (admins and GAMSAT reviewers) ─────────────────────────────────

type Who = { userId: string; isAdmin: boolean; isTutor?: boolean; isGamsatReviewer?: boolean };
type Result = { status: number; body: Record<string, unknown> };
const FORBIDDEN: Result = { status: 403, body: { error: "GAMSAT reviewers only" } };

async function closeReports(db: SupabaseClient, passageId: string, note: string): Promise<void> {
  const { data: qs } = await db.from("questions").select("id").eq("passage_id", passageId);
  const ids = ((qs || []) as Obj[]).map((q) => String(q.id));
  if (!ids.length) return;
  const { data: reps } = await db.from("question_reports").select("id, resolved_at").in("question_id", ids);
  for (const r of (reps || []) as Obj[]) {
    if (r.resolved_at) continue;
    await db.from("question_reports").update({ resolved_at: new Date().toISOString(), resolution_note: note }).eq("id", String(r.id));
  }
}

async function unhideSet(db: SupabaseClient, passageId: string, reasons: string[]): Promise<void> {
  const { data: qs } = await db.from("questions").select("id").eq("passage_id", passageId);
  for (const q of (qs || []) as Obj[]) for (const reason of reasons) await db.from("curriculum_hidden_questions").delete().eq("question_id", String(q.id)).eq("reason", reason);
}

async function markReviewed(db: SupabaseClient, passageId: string, by: string): Promise<void> {
  await db.from("passages").update({ reviewed_at: new Date().toISOString(), reviewed_by: by, pulled_at: null }).eq("id", passageId);
  await writeSetLog(db, passageId, { needs_look: false });
}

/** Live (or pulled) auto-checked sets nobody has reviewed yet in a GAMSAT subject, newest first. */
export async function spotCheckList(db: SupabaseClient, c: Who, subject: string): Promise<Result> {
  const { gamsatGate } = await import("./gamsat-access");
  if (!(await gamsatGate(c as never, db, { subject }))) return FORBIDDEN;
  const { data: curr } = await db.from("curricula").select("id").eq("name", subject).maybeSingle();
  if (!curr) return { status: 404, body: { error: "Subject not found" } };
  const curriculumId = String((curr as Obj).id);
  // Unreviewed auto-checked sets, any pulled set, and any set with an automatic fix nobody has looked at.
  const byId = new Map<string, Obj>();
  const { data: unreviewed } = await db.from("passages").select("*").eq("curriculum_id", curriculumId).eq("auto_checked", true).is("reviewed_at", null);
  for (const p of (unreviewed || []) as Obj[]) byId.set(String(p.id), p);
  const { data: pulled } = await db.from("passages").select("*").eq("curriculum_id", curriculumId).not("pulled_at", "is", null);
  for (const p of (pulled || []) as Obj[]) byId.set(String(p.id), p);
  const { data: flagged } = await db.from("gamsat_set_log").select("passage_id").eq("needs_look", true);
  const flaggedIds = ((flagged || []) as Obj[]).map((r) => String(r.passage_id)).filter((id) => !byId.has(id));
  if (flaggedIds.length) {
    const { data: more } = await db.from("passages").select("*").eq("curriculum_id", curriculumId).in("id", flaggedIds);
    for (const p of (more || []) as Obj[]) byId.set(String(p.id), p);
  }
  const passages = [...byId.values()].sort((a, b) => Date.parse(String(b.created_at)) - Date.parse(String(a.created_at)));
  const sets: Obj[] = [];
  for (const p of passages) {
    const { data: qs } = await db.from("questions").select("*").eq("passage_id", String(p.id)).order("set_position");
    const questions = (qs || []) as Obj[];
    const ids = questions.map((q) => String(q.id));
    const { data: reps } = ids.length ? await db.from("question_reports").select("*").in("question_id", ids) : { data: [] };
    const hidden = await hiddenIds(db, ids);
    const log = await readSetLog(db, String(p.id));
    sets.push({ passage: p, questions: questions.map((q) => ({ ...q, hidden: hidden.has(String(q.id)) })), gateReport: log?.gate_report ?? null, fixLog: log?.fix_log ?? [], reports: reps || [], pulled: !!p.pulled_at });
  }
  return { status: 200, body: { sets, count: sets.length, curriculumId } };
}

/** "Looks good" (reviewed; a pulled set comes back) or "Retire" (hidden for good). Both close the set's reports. */
export async function spotCheckAction(db: SupabaseClient, c: Who, passageId: string, action: string): Promise<Result> {
  const { gamsatGate } = await import("./gamsat-access");
  if (!(await gamsatGate(c as never, db, { passageId }))) return FORBIDDEN;
  if (action === "ok") {
    await unhideSet(db, passageId, ["pulled_back"]);
    await markReviewed(db, passageId, c.userId);
    await closeReports(db, passageId, "Reviewed in Spot-check");
    return { status: 200, body: { ok: true } };
  }
  if (action === "retire") {
    const { data: qs } = await db.from("questions").select("id, curriculum_id").eq("passage_id", passageId);
    for (const q of (qs || []) as Obj[]) await hide(db, q, "retired_spot_check");
    await db.from("passages").update({ reviewed_at: new Date().toISOString(), reviewed_by: c.userId }).eq("id", passageId);
    await closeReports(db, passageId, "Retired in Spot-check");
    await appendFix(db, passageId, { kind: "retired", by: c.userId }, false);
    await writeSetLog(db, passageId, { needs_look: false });
    return { status: 200, body: { retired: true } };
  }
  return { status: 400, body: { error: "action must be ok or retire" } };
}

/** Fix a question's answer key by hand; the set counts as reviewed and comes back if it was pulled. */
export async function fixKey(db: SupabaseClient, c: Who, questionId: string, body: unknown): Promise<Result> {
  const { data: qRow } = await db.from("questions").select("*").eq("id", questionId).maybeSingle();
  const q = qRow as Obj | null;
  if (!q || !q.passage_id) return { status: 404, body: { error: "Question not found" } };
  const passageId = String(q.passage_id);
  const { gamsatGate } = await import("./gamsat-access");
  if (!(await gamsatGate(c as never, db, { passageId }))) return FORBIDDEN;
  const b = (body || {}) as { answerIndex?: unknown; solution?: unknown };
  const options = Array.isArray(q.options) ? q.options : [];
  if (!Number.isInteger(b.answerIndex) || (b.answerIndex as number) < 0 || (b.answerIndex as number) >= options.length) return { status: 400, body: { error: "Pick one of the question's options" } };
  const solution = typeof b.solution === "string" ? b.solution.trim() : "";
  if (!solution) return { status: 400, body: { error: "Write the worked solution for the right answer" } };
  await db.from("questions").update({ answer_index: b.answerIndex, solution }).eq("id", questionId);
  await appendFix(db, passageId, { kind: "key", questionId, from: q.answer_index, to: b.answerIndex, oldSolution: q.solution ?? "", by: c.userId }, false);
  await unhideSet(db, passageId, ["pulled_back"]);
  await markReviewed(db, passageId, c.userId);
  await closeReports(db, passageId, "Key fixed in Spot-check");
  return { status: 200, body: { ok: true } };
}

/** Undo one logged change: a key fix, a hidden question or a pulled set. */
export async function undoFix(db: SupabaseClient, c: Who, passageId: string, fixIndex: number): Promise<Result> {
  const { gamsatGate } = await import("./gamsat-access");
  if (!(await gamsatGate(c as never, db, { passageId }))) return FORBIDDEN;
  const log = [...((await readSetLog(db, passageId))?.fix_log ?? [])];
  const entry = log[fixIndex];
  if (!entry) return { status: 404, body: { error: "No such change" } };
  if (entry.undone) return { status: 409, body: { error: "Already undone" } };
  if (entry.kind === "key") {
    await db.from("questions").update({ answer_index: entry.from, solution: entry.oldSolution ?? "" }).eq("id", String(entry.questionId));
  } else if (entry.kind === "hidden") {
    await db.from("curriculum_hidden_questions").delete().eq("question_id", String(entry.questionId)).eq("reason", "auto_removed");
  } else if (entry.kind === "pulled") {
    await unhideSet(db, passageId, ["pulled_back"]);
    await db.from("passages").update({ pulled_at: null }).eq("id", passageId);
  } else {
    return { status: 400, body: { error: "This change can't be undone here" } };
  }
  log[fixIndex] = { ...entry, undone: true, undoneBy: c.userId, undoneAt: new Date().toISOString() };
  await writeSetLog(db, passageId, { fix_log: log });
  return { status: 200, body: { ok: true } };
}
