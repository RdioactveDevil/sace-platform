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

type Obj = Record<string, unknown>;

export const SETS_PER_RUN = 2;
export const VISUAL_PER_RUN = 3;
export const TOPIC_DAILY_SETS = 40;
export const STUDENT_DAILY_RUNS = 10;
export const RUN_STALE_MS = 300_000;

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
    if (used + SETS_PER_RUN > TOPIC_DAILY_SETS) return { ok: false, status: "capped" };
    if (userId) {
      const { data: mine } = await db.from("gamsat_generation_runs").select("kind").eq("triggered_by", userId).gte("started_at", since);
      if (((mine || []) as Obj[]).filter((r) => r.kind === "topup" || r.kind === "comeback").length >= STUDENT_DAILY_RUNS) return { ok: false, status: "capped" };
    }
  }
  const { data: row, error } = await db.from("gamsat_generation_runs").insert({
    curriculum_id: target.curriculumId, topic_id: target.topicId, subtopic_id: target.subtopicId, triggered_by: userId, kind, started_at: iso(now),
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
  await db.from("passages").update({ auto_checked: true, gate_report: gateReport(g, exam, Date.now()) }).eq("id", passageId);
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
  if (passageId) await db.from("passages").update({ gate_report: gateReport(g, exam, Date.now()) }).eq("id", String(passageId));
}

/**
 * Write this run's sets in parallel, gate each, publish or queue it, and
 * finish the run whatever happens. Every set attempted counts toward the caps.
 */
export async function runTopUp(
  db: SupabaseClient, target: RunTarget, runId: string,
  deps: { produce?: () => Promise<Produced | null>; visual?: (target: RunTarget, count: number) => Promise<Produced[]>; sets?: number } = {},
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
    if (target.style === "visual") {
      const count = deps.sets ?? VISUAL_PER_RUN;
      out.attempted = count;
      if (!deps.visual) throw new Error("Visual sets need the visual finder");
      for (const p of await deps.visual(target, count)) {
        try { await handle(p); } catch (err) { logger.warn({ err: (err as Error).message }, "[gamsat-autogen] visual set failed"); }
      }
    } else {
      const style = target.style;
      const produce = deps.produce ?? (() => produceUnitChecked({ style, topicName: target.topic, subtopicName: target.subtopic, examContext: target.examContext }));
      const count = deps.sets ?? SETS_PER_RUN;
      out.attempted = count;
      await Promise.all(Array.from({ length: count }, async () => {
        try { await handle(await produce()); } catch (err) { logger.warn({ err: (err as Error).message, topic: target.topic }, "[gamsat-autogen] set failed"); }
      }));
    }
    await finishRun(db, runId, { attempted: out.attempted, live: out.live, queued: out.queued });
  } catch (err) {
    await finishRun(db, runId, { attempted: out.attempted, live: out.live, queued: out.queued }, (err as Error).message.slice(0, 300));
  }
  return out;
}
