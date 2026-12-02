// GAMSAT auto-generation (docs/superpowers/specs/2026-12-02-gamsat-autogen-
// design.md): a run writes a couple of sets for one subtopic, gates each
// (gamsat-gates.ts), publishes the ones that pass straight into practice as
// "auto-checked" and queues the rest for review. Runs are recorded in
// gamsat_generation_runs, which holds one open run per topic and the daily
// caps (per topic, per student).

import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "./logger";
import { gateUnit, type GateResult } from "./gamsat-gates";
import { produceUnitChecked, isGamsatStyle, type GamsatStyle, type GamsatUnit } from "./gamsat-units";
import type { ExamCheck } from "./exam-likeness";
import { insertPassageSets } from "./passages";
import { autoVisualSets } from "./visual-stimulus";
import { withoutAnswers } from "./grade";
import { hiddenIds, writeSetLog } from "./gamsat-pullback";

type Obj = Record<string, unknown>;

export const SETS_PER_RUN = 2;
export const VISUAL_PER_RUN = 3;
export const TOPIC_DAILY_SETS = 40;
export const STUDENT_DAILY_RUNS = 10;
export const RUN_STALE_MS = 300_000;
/** A run stops starting or waiting on sets after this, so it finishes inside Vercel's 300 s. */
export const RUN_DEADLINE_MS = 240_000;
const PAGE = 1000;
const CHUNK = 200;
const plannedSets = (t: { style: string }) => (t.style === "visual" ? VISUAL_PER_RUN : SETS_PER_RUN);

export type RunKind = "topup" | "comeback" | "seed";
export type RunTarget = {
  curriculumId: string; topicId: string; subtopicId: string | null; subject: string; topic: string; subtopic: string;
  topicCode: string; style: GamsatStyle | "visual"; examContext?: string;
};
export type Produced = { unit: GamsatUnit; exam: ExamCheck[] | null };

const iso = (ms: number) => new Date(ms).toISOString();
const dayStart = (now: number) => { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };

/** A GAMSAT subject's subtopic code (T{n}.{m}) as a run target; null for anything else. */
export async function resolveTarget(db: SupabaseClient, subject: string, topicCode: string): Promise<RunTarget | null> {
  const m = /^T(\d+)\.(\d+)$/.exec(topicCode || "");
  if (!m) return null;
  const { data: curr } = await db.from("curricula").select("*").eq("name", subject).maybeSingle();
  const c = curr as Obj | null;
  if (!c || c.level_label !== "GAMSAT") return null;
  const { data: topics } = await db.from("curriculum_topics").select("*").eq("curriculum_id", c.id as string).order("order_index");
  const t = ((topics || []) as Obj[])[Number(m[1]) - 1];
  if (!t) return null;
  const { data: subs } = await db.from("curriculum_subtopics").select("*").eq("topic_id", t.id as string).order("order_index");
  const s = ((subs || []) as Obj[])[Number(m[2]) - 1];
  if (!s) return null;
  const style = isGamsatStyle(t.question_style) ? t.question_style : /^visual$/i.test(String(t.name)) ? "visual" : null;
  if (!style) return null;
  return {
    curriculumId: String(c.id), topicId: String(t.id), subtopicId: s.id ? String(s.id) : null, subject, topic: String(t.name), subtopic: String(s.name),
    topicCode, style, ...(typeof c.exam_context === "string" && c.exam_context.trim() ? { examContext: c.exam_context.trim().slice(0, 3000) } : {}),
  };
}

/**
 * Claim the topic's run: closes runs left open over 5 minutes, then refuses
 * when another run is open (busy) or, outside seeding, when the topic has used
 * its 40 sets today or the student their 10 top-ups (capped).
 */
export async function claimRun(db: SupabaseClient, target: RunTarget, userId: string | null, kind: RunKind, now: number):
  Promise<{ ok: true; runId: string } | { ok: false; status: "busy" | "capped" }> {
  const { data: open } = await db.from("gamsat_generation_runs").select("id, started_at").eq("topic_id", target.topicId).is("finished_at", null);
  for (const r of (open || []) as Obj[]) {
    if (now - Date.parse(String(r.started_at)) > RUN_STALE_MS) {
      await db.from("gamsat_generation_runs").update({ finished_at: iso(now), error: "stale" }).eq("id", r.id as string).is("finished_at", null);
    } else {
      return { ok: false, status: "busy" };
    }
  }
  if (kind !== "seed") {
    const since = iso(dayStart(now));
    const { data: topicRuns } = await db.from("gamsat_generation_runs").select("kind, sets_attempted").eq("topic_id", target.topicId).gte("started_at", since);
    const used = ((topicRuns || []) as Obj[]).filter((r) => r.kind !== "seed").reduce((sum, r) => sum + (Number(r.sets_attempted) || 0), 0);
    if (used + plannedSets(target) > TOPIC_DAILY_SETS) return { ok: false, status: "capped" };
    if (userId) {
      const { data: mine } = await db.from("gamsat_generation_runs").select("kind").eq("triggered_by", userId).gte("started_at", since);
      if (((mine || []) as Obj[]).filter((r) => r.kind === "topup" || r.kind === "comeback").length >= STUDENT_DAILY_RUNS) return { ok: false, status: "capped" };
    }
  }
  const { data: row, error } = await db.from("gamsat_generation_runs").insert({
    curriculum_id: target.curriculumId, topic_id: target.topicId, subtopic_id: target.subtopicId, triggered_by: userId, kind, started_at: iso(now),
    // Counted now, so a run killed before it finishes still uses up the topic's cap.
    sets_attempted: plannedSets(target),
  }).select("id").single();
  if (error || !row) {
    if (error && (error as { code?: string }).code === "23505") return { ok: false, status: "busy" };
    throw new Error(`Starting the run failed: ${error?.message || "no row"}`);
  }
  return { ok: true, runId: String((row as Obj).id) };
}

export async function finishRun(db: SupabaseClient, runId: string, counts: { attempted: number; live: number; queued: number }, error?: string): Promise<void> {
  await db.from("gamsat_generation_runs").update({
    finished_at: new Date().toISOString(), sets_attempted: counts.attempted, sets_live: counts.live, sets_queued: counts.queued, ...(error ? { error } : {}),
  }).eq("id", runId);
}

/** Existing stimuli to check duplicates against: this subject's passages and every mock passage. */
async function existingStimuli(db: SupabaseClient, curriculumId: string): Promise<Array<{ title?: string | null; body?: string | null }>> {
  const { data: ps } = await db.from("passages").select("title, body").eq("curriculum_id", curriculumId);
  const { data: mps } = await db.from("mock_passages").select("title, body");
  return [...((ps || []) as Obj[]), ...((mps || []) as Obj[])].map((p) => ({ title: (p.title as string) ?? null, body: (p.body as string) ?? null }));
}

function gateReport(g: GateResult, exam: ExamCheck[] | null, now: number): Obj {
  return { at: iso(now), live: g.live, reasons: g.reasons, questions: g.questions, examChecked: !!exam };
}

/** Publish a passing set into practice, marked auto-checked. Returns the live question ids. */
async function publishLive(db: SupabaseClient, target: RunTarget, unit: GamsatUnit, g: GateResult, exam: ExamCheck[] | null): Promise<string[]> {
  const rows = await insertPassageSets(db, [{ passage: unit.stimulus as never, questions: g.keptQuestions }], {
    table: "questions", subject: target.subject, topic: target.topic, subtopic: target.subtopic,
    curriculumId: target.curriculumId, subtopicId: target.subtopicId, topicCode: target.topicCode, unitPositions: true,
  });
  const passageId = String(rows[0]?.passage_id ?? "");
  if (!passageId) return [];
  // Live questions carry their curriculum and subtopic, like reviewed ones (practice and comebacks look them up by it).
  await db.from("questions").update({ curriculum_id: target.curriculumId, subtopic_id: target.subtopicId }).eq("passage_id", passageId);
  await db.from("passages").update({ auto_checked: true }).eq("id", passageId);
  await writeSetLog(db, passageId, { gate_report: gateReport(g, exam, Date.now()) });
  return rows.map((r) => String(r.id));
}

/** Queue a failing set for review, every question with its checks and the gate's reasons. */
async function queueForReview(db: SupabaseClient, target: RunTarget, unit: GamsatUnit, g: GateResult, exam: ExamCheck[] | null): Promise<void> {
  const questions = unit.questions.map((q, i) => ({ ...q, checks: { answer: (q as Obj).checks ? ((q as Obj).checks as Obj).answer ?? null : null, exam: exam?.[i] ?? null } }));
  const rows = await insertPassageSets(db, [{ passage: unit.stimulus as never, questions: questions as never }], {
    table: "draft_questions", subject: target.subject, topic: target.topic, subtopic: target.subtopic,
    curriculumId: target.curriculumId, subtopicId: target.subtopicId, topicCode: target.topicCode, unitPositions: true,
  });
  const passageId = rows[0]?.passage_id;
  if (passageId) await writeSetLog(db, String(passageId), { gate_report: gateReport(g, exam, Date.now()) });
}

/**
 * Write this run's sets in parallel, gate each, publish or queue it, and
 * finish the run whatever happens. Every set attempted counts toward the caps.
 */
export async function runTopUp(
  db: SupabaseClient, target: RunTarget, runId: string,
  deps: {
    produce?: () => Promise<Produced | null>;
    /** Visual sets; each is handed to onSet as soon as it's ready, so it is saved even if the run is cut off. */
    visual?: (target: RunTarget, count: number, onSet: (p: Produced) => Promise<void>, deadline: number) => Promise<unknown>;
    sets?: number;
    deadlineMs?: number;
  } = {},
): Promise<{ liveQuestionIds: string[]; live: number; queued: number; attempted: number }> {
  const out = { liveQuestionIds: [] as string[], live: 0, queued: 0, attempted: 0 };
  try {
    const existing = await existingStimuli(db, target.curriculumId);
    const handle = async (p: Produced | null) => {
      if (!p) return;
      const g = gateUnit(p.unit, target.style, p.exam, existing);
      if (g.live) {
        const ids = await publishLive(db, target, p.unit, g, p.exam);
        out.liveQuestionIds.push(...ids);
        out.live++;
        existing.push({ title: p.unit.stimulus.title, body: p.unit.stimulus.body });
      } else {
        await queueForReview(db, target, p.unit, g, p.exam);
        out.queued++;
      }
    };
    const deadlineMs = deps.deadlineMs ?? RUN_DEADLINE_MS;
    const deadline = Date.now() + deadlineMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const overtime = new Promise<"deadline">((resolve) => { timer = setTimeout(() => resolve("deadline"), deadlineMs); });
    const safely = async (p: Produced | null) => {
      try { await handle(p); } catch (err) { logger.warn({ err: (err as Error).message, topic: target.topic }, "[gamsat-autogen] saving a set failed"); }
    };
    let work: Promise<unknown>;
    if (target.style === "visual") {
      out.attempted = deps.sets ?? VISUAL_PER_RUN;
      const visual = deps.visual ?? ((t: RunTarget, n: number, onSet: (p: Produced) => Promise<void>, d: number) =>
        autoVisualSets(db, t, n, { onSet: onSet as never, deadline: d }));
      work = visual(target, out.attempted, safely, deadline);
    } else {
      const style = target.style;
      const produce = deps.produce ?? (() => produceUnitChecked({ style, topicName: target.topic, subtopicName: target.subtopic, examContext: target.examContext }));
      out.attempted = deps.sets ?? SETS_PER_RUN;
      work = Promise.all(Array.from({ length: out.attempted }, async () => {
        try { await safely(await produce()); } catch (err) { logger.warn({ err: (err as Error).message, topic: target.topic }, "[gamsat-autogen] set failed"); }
      }));
    }
    let ended: "done" | "deadline";
    try { ended = await Promise.race([work.then(() => "done" as const), overtime]); } finally { clearTimeout(timer); }
    if (ended === "deadline") {
      await finishRun(db, runId, { attempted: out.attempted, live: out.live, queued: out.queued }, "deadline");
      return out;
    }
    await finishRun(db, runId, { attempted: out.attempted, live: out.live, queued: out.queued });
  } catch (err) {
    await finishRun(db, runId, { attempted: out.attempted, live: out.live, queued: out.queued }, (err as Error).message.slice(0, 300));
  }
  return out;
}

// ── Endpoints ────────────────────────────────────────────────────────────────

export const SEED_SETS = 30;
type Who = { userId: string; isAdmin: boolean; isTutor: boolean; isGamsatReviewer: boolean };
type Result = { status: number; body: Record<string, unknown> };
type RunDeps = Parameters<typeof runTopUp>[3];

async function mayGenerate(db: SupabaseClient, c: Who, subject: string): Promise<boolean> {
  if (c.isAdmin || c.isTutor || c.isGamsatReviewer) return true;
  const { data } = await db.from("user_subscriptions").select("subject_name, active").eq("user_id", c.userId).eq("subject_name", subject).eq("active", true);
  return ((data || []) as Obj[]).length > 0;
}

const PASSAGE_FOR_STUDENTS = "id, title, kind, body, parts, image_url, alt_text, credit, source_url, licence, table_data, graph, diagram";

/** Questions as a student may see them: their passage attached, answers and solutions removed (staff keep them). */
async function forStudents(db: SupabaseClient, rows: Obj[], staff: boolean): Promise<Obj[]> {
  const ids = [...new Set(rows.map((r) => r.passage_id).filter(Boolean).map(String))];
  const passages = new Map<string, Obj>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data } = await db.from("passages").select(PASSAGE_FOR_STUDENTS).in("id", ids.slice(i, i + CHUNK));
    for (const p of (data || []) as Obj[]) {
      // Only the columns a student may read (the fake database ignores the column list).
      passages.set(String(p.id), Object.fromEntries(PASSAGE_FOR_STUDENTS.split(", ").map((k) => [k, p[k] ?? null])));
    }
  }
  return rows.map((r) => {
    const q = staff ? r : (withoutAnswers(r) as Obj);
    return r.passage_id ? { ...q, passage: passages.get(String(r.passage_id)) ?? null } : q;
  });
}

const isStaff = (c: Who) => c.isAdmin || c.isTutor || c.isGamsatReviewer;

async function liveRows(db: SupabaseClient, ids: string[], c: Who): Promise<Obj[]> {
  if (!ids.length) return [];
  const { data } = await db.from("questions").select("*").in("id", ids);
  return forStudents(db, (data || []) as Obj[], isStaff(c));
}

/** POST /api/gamsat/topup — write a couple of sets for a subtopic the student is running low on. */
export async function topUp(db: SupabaseClient, c: Who, body: unknown, now: number, deps: RunDeps = {}): Promise<Result> {
  const b = (body || {}) as { subject?: unknown; topicCode?: unknown; reason?: unknown };
  const subject = String(b.subject || ""), topicCode = String(b.topicCode || "");
  const target = await resolveTarget(db, subject, topicCode);
  if (!target) return { status: 400, body: { error: "Not a GAMSAT topic" } };
  if (!(await mayGenerate(db, c, subject))) return { status: 403, body: { error: "You don't have access to this subject" } };
  const kind: RunKind = b.reason === "comeback" ? "comeback" : "topup";
  const claim = await claimRun(db, target, c.userId, kind, now);
  if (!claim.ok) return { status: 200, body: { status: claim.status } };
  try {
    const r = await runTopUp(db, target, claim.runId, deps);
    return { status: 200, body: { status: "done", questions: await liveRows(db, r.liveQuestionIds, c), live: r.live, queued: r.queued } };
  } catch (err) {
    logger.error({ err: (err as Error).message }, "[gamsat-autogen] top-up failed");
    return { status: 200, body: { status: "failed" } };
  }
}

/** GET /api/gamsat/topup/status — whether a run is going for the subtopic's topic, and what went live since `since`. */
export async function topUpStatus(db: SupabaseClient, c: Who, subject: string, topicCode: string, since: number, now: number): Promise<Result> {
  const target = await resolveTarget(db, subject, topicCode);
  if (!target) return { status: 400, body: { error: "Not a GAMSAT topic" } };
  if (!(await mayGenerate(db, c, subject))) return { status: 403, body: { error: "You don't have access to this subject" } };
  const { data: open } = await db.from("gamsat_generation_runs").select("started_at").eq("topic_id", target.topicId).is("finished_at", null);
  const running = ((open || []) as Obj[]).some((r) => now - Date.parse(String(r.started_at)) <= RUN_STALE_MS);
  let q = db.from("questions").select("*").eq("curriculum_id", target.curriculumId).gte("created_at", new Date(since).toISOString());
  if (target.subtopicId) q = q.eq("subtopic_id", target.subtopicId);
  const { data } = await q;
  const rows = (data || []) as Obj[];
  const hidden = await hiddenIds(db, rows.map((r) => String(r.id)));
  return { status: 200, body: { running, questions: await forStudents(db, rows.filter((r) => !hidden.has(String(r.id))), isStaff(c)) } };
}

/** Live sets per topic of a subject: distinct passages among its live questions. */
async function liveQuestions(db: SupabaseClient, curriculumId: string): Promise<Obj[]> {
  const rows: Obj[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data } = await db.from("questions").select("id, topic, subtopic_id, passage_id").eq("curriculum_id", curriculumId).order("id").range(from, from + PAGE - 1);
    const page = (data || []) as Obj[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  const hidden = await hiddenIds(db, rows.map((r) => String(r.id)));
  return rows.filter((r) => !hidden.has(String(r.id)));
}

async function liveSetsByTopic(db: SupabaseClient, curriculumId: string): Promise<Map<string, number>> {
  const sets = new Map<string, Set<string>>();
  for (const r of await liveQuestions(db, curriculumId)) {
    if (!r.passage_id) continue;
    const t = String(r.topic || "");
    if (!sets.has(t)) sets.set(t, new Set());
    sets.get(t)!.add(String(r.passage_id));
  }
  return new Map([...sets].map(([t, s]) => [t, s.size]));
}

/** POST /api/admin/gamsat/seed — one seed run for the first topic under 30 live sets (admins only). */
export async function seedStep(db: SupabaseClient, c: Who, body: unknown, now: number, deps: RunDeps = {}): Promise<Result> {
  if (!c.isAdmin) return { status: 403, body: { error: "Only admins seed the GAMSAT banks" } };
  const curriculumId = String((body as { curriculumId?: unknown } | null)?.curriculumId || "");
  const { data: curr } = await db.from("curricula").select("*").eq("id", curriculumId).maybeSingle();
  if (!curr || (curr as Obj).level_label !== "GAMSAT") return { status: 400, body: { error: "Not a GAMSAT subject" } };
  const subject = String((curr as Obj).name);
  const { data: topics } = await db.from("curriculum_topics").select("*").eq("curriculum_id", curriculumId).order("order_index");
  const counts = await liveSetsByTopic(db, curriculumId);
  const list = (topics || []) as Obj[];
  // Topics the admin's loop gave up on this time (no progress, or an error) are passed over.
  const skip = new Set(Array.isArray((body as { skip?: unknown } | null)?.skip) ? ((body as { skip: unknown[] }).skip).map(String) : []);
  const ti = list.findIndex((t) => !skip.has(String(t.name)) && (counts.get(String(t.name)) || 0) < SEED_SETS);
  if (ti < 0) return { status: 200, body: { done: true, target: SEED_SETS } };
  const topic = list[ti];
  // The subtopic with the fewest live sets.
  const { data: subs } = await db.from("curriculum_subtopics").select("*").eq("topic_id", topic.id as string).order("order_index");
  const subList = (subs || []) as Obj[];
  const perSub = new Map<string, Set<string>>();
  for (const r of await liveQuestions(db, curriculumId)) if (r.passage_id && r.subtopic_id) { const k = String(r.subtopic_id); if (!perSub.has(k)) perSub.set(k, new Set()); perSub.get(k)!.add(String(r.passage_id)); }
  let si = 0;
  subList.forEach((s, i) => { if ((perSub.get(String(s.id))?.size || 0) < (perSub.get(String(subList[si].id))?.size || 0)) si = i; });
  const target = await resolveTarget(db, subject, `T${ti + 1}.${si + 1}`);
  if (!target) return { status: 400, body: { error: `${topic.name} isn't set up for generation`, topic: topic.name } };
  const claim = await claimRun(db, target, c.userId, "seed", now);
  if (!claim.ok) return { status: 200, body: { topic: topic.name, liveSets: counts.get(String(topic.name)) || 0, target: SEED_SETS, done: false, busy: true } };
  await runTopUp(db, target, claim.runId, deps);
  const after = await liveSetsByTopic(db, curriculumId);
  return { status: 200, body: { topic: topic.name, liveSets: after.get(String(topic.name)) || 0, target: SEED_SETS, done: false } };
}
