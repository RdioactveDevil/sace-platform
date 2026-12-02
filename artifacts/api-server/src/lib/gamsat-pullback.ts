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

async function appendFix(db: SupabaseClient, passageId: string, entry: Obj): Promise<void> {
  const { data } = await db.from("passages").select("fix_log").eq("id", passageId).maybeSingle();
  const log = Array.isArray((data as Obj | null)?.fix_log) ? ((data as Obj).fix_log as Obj[]) : [];
  await db.from("passages").update({ fix_log: [...log, { at: new Date().toISOString(), ...entry }] }).eq("id", passageId);
}

async function hide(db: SupabaseClient, q: Obj, reason: string): Promise<void> {
  const { data: already } = await db.from("curriculum_hidden_questions").select("question_id").eq("question_id", String(q.id)).eq("reason", reason);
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
    await appendFix(db, String(passage.id), { kind: "hidden", questionId, why: String(verdict.explanation || verdict.verdict).slice(0, 300) });
    await close({ ai_status: "hidden", ai_verdict: verdict, resolution_note: "The question was hidden" });
  } catch (err) {
    logger.error({ err: (err as Error).message, reportId }, "[gamsat-pullback] report fix failed");
    await db.from("question_reports").update({ ai_status: "error", resolution_note: (err as Error).message.slice(0, 300) }).eq("id", reportId);
  }
}
