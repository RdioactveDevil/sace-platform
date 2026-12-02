// Publishing GAMSAT drafts. A unit (a stimulus and its questions) goes live
// all at once: reviewers record a decision on each question, and when every
// question in the unit is decided the approved ones are inserted together,
// renumbered 1..n, with the stimulus's parts moved to match. A question with
// no stimulus publishes as soon as it is approved.

import type { SupabaseClient } from "@supabase/supabase-js";
import { isGamsatStyle, styleSpec } from "./gamsat-units";
import type { StimulusPart } from "./stimulus";
import { copyToMock } from "./mock-papers";

type Obj = Record<string, unknown>;
type Result = { status: number; body: Record<string, unknown> };
export type Decision = "approve" | "reject";
export type PublishPlan =
  | { ok: true; approve: { id: string; position: number }[]; reject: string[]; parts: StimulusPart[] }
  | { ok: false; reason: string };

/** Columns that mean the same on a draft and a live question (as in the app's draftApproval.js). */
const CARRIED = [
  "options", "answer_index", "question_type",
  "answer_indices", "answer", "tolerance", "unit", "accept", "case_sensitive",
  "items", "hotspots", "markers", "labels",
  "total_marks", "marking_scheme",
  "graph", "table_data", "image_url", "diagram", "passage_id",
  "curriculum_id", "subtopic_id", "set_position", "skills",
];

/** The live `questions` row for an approved draft (a port of the app's draftToQuestionRow). */
export function draftRowToQuestion(draft: Obj, id: string): Obj {
  const subtopic = draft.subtopic || draft.topic;
  const row: Obj = {
    id,
    subject: draft.subject,
    topic: draft.topic,
    subtopic,
    concept_tag: `${draft.subject}|${draft.topic}|${subtopic}`.toLowerCase(),
    difficulty: draft.difficulty ?? 3,
    question: draft.question,
    solution: draft.solution ?? "",
    tip: null,
  };
  for (const k of CARRIED) if (draft[k] !== null && draft[k] !== undefined) row[k] = draft[k];
  return row;
}

const pos = (d: Obj) => (typeof d.set_position === "number" ? d.set_position : 0);

/** What publishing a fully decided unit would do, or why it can't be published yet. */
export function planUnitPublish(drafts: Obj[], parts: StimulusPart[], minQ: number): PublishPlan {
  const sorted = [...drafts].sort((a, b) => pos(a) - pos(b));
  const undecided = sorted.filter((d) => d.decision !== "approve" && d.decision !== "reject").length;
  if (undecided) return { ok: false, reason: `Still waiting on ${undecided} question(s)` };
  const approved = sorted.filter((d) => d.decision === "approve");
  if (approved.length < minQ) return { ok: false, reason: `Only ${approved.length} question(s) approved; this kind of unit needs at least ${minQ}` };
  const newPos = new Map<number, number>();
  approved.forEach((d, i) => newPos.set(pos(d), i + 1));
  for (const p of parts) {
    if (p.from_position != null && !newPos.has(p.from_position)) {
      return { ok: false, reason: `Part ${p.label} is introduced by question ${p.from_position}, which was rejected` };
    }
  }
  return {
    ok: true,
    approve: approved.map((d, i) => ({ id: String(d.id), position: i + 1 })),
    reject: sorted.filter((d) => d.decision === "reject").map((d) => String(d.id)),
    parts: parts.map((p) => (p.from_position != null ? { ...p, from_position: newPos.get(p.from_position) as number } : p)),
  };
}

/** Why a draft can't go live yet (topic, text, 1–3 skills), or null. `label` names it in the message. */
function notReady(d: Obj, label: string): string | null {
  if (!String(d.topic ?? "").trim()) return `${label} needs a topic`;
  if (!String(d.question ?? "").trim()) return `${label} has no question text`;
  if (!(Array.isArray(d.skills) && d.skills.length >= 1 && d.skills.length <= 3)) return `${label} needs at least one skill`;
  return null;
}

/** The fewest questions this draft's kind of unit may have (1 for non-GAMSAT formats, e.g. visual finder images). */
async function minQuestionsFor(db: SupabaseClient, draft: Obj): Promise<number> {
  if (!draft.subtopic_id) return 1;
  const { data: sub } = await db.from("curriculum_subtopics").select("topic_id").eq("id", draft.subtopic_id as string).maybeSingle();
  if (!sub) return 1;
  const { data: topic } = await db.from("curriculum_topics").select("question_style").eq("id", (sub as Obj).topic_id as string).maybeSingle();
  const style = (topic as Obj | null)?.question_style;
  return isGamsatStyle(style) ? styleSpec(style).minQ : 1;
}

/** Insert drafts as live questions, skipping any already live with the same text on the same stimulus. */
async function insertLive(db: SupabaseClient, drafts: Obj[]): Promise<void> {
  for (const d of drafts) {
    const { data: same } = await db.from("questions").select("id, passage_id").eq("subject", d.subject as string).eq("question", String(d.question).trim()).limit(50);
    if (((same || []) as Obj[]).some((r) => (r.passage_id ?? null) === (d.passage_id ?? null))) continue;
    const id = `gamsat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const { error } = await db.from("questions").insert(draftRowToQuestion(d, id));
    if (error) throw new Error(`Publishing failed: ${error.message}`);
  }
}

/** Put claimed drafts back to waiting (when publishing stops part-way). */
async function release(db: SupabaseClient, ids: string[]): Promise<void> {
  for (const id of ids) await db.from("draft_questions").update({ status: "pending" }).eq("id", id).eq("status", "publishing");
}

/**
 * Publish a unit whose questions are all decided; 409 with the reason when it
 * can't be. The unit's waiting drafts are first claimed in one update
 * (status 'publishing'), so two reviewers publishing at once can't both put
 * the same questions live: the second finds nothing to claim.
 */
export async function publishUnit(db: SupabaseClient, passageId: string, reviewerId: string, destination: string = "bank"): Promise<Result> {
  const { data: claimedRows, error: claimErr } = await db.from("draft_questions").update({ status: "publishing" }).eq("passage_id", passageId).eq("status", "pending").select("*");
  if (claimErr) return { status: 500, body: { error: claimErr.message } };
  const drafts = (claimedRows || []) as Obj[];
  if (!drafts.length) return { status: 409, body: { error: "Nothing in this unit is waiting" } };
  const ids = drafts.map((d) => String(d.id));
  const refuse = async (error: string): Promise<Result> => { await release(db, ids); return { status: 409, body: { error } }; };

  const { data: passage } = await db.from("passages").select("*").eq("id", passageId).maybeSingle();
  const parts = (Array.isArray((passage as Obj | null)?.parts) ? (passage as Obj).parts : []) as StimulusPart[];
  const plan = planUnitPublish(drafts, parts, await minQuestionsFor(db, drafts[0]));
  if (!plan.ok) return refuse(plan.reason);

  const byId = new Map(drafts.map((d) => [String(d.id), d]));
  const approved: Obj[] = plan.approve.map((a) => ({ ...byId.get(a.id)!, set_position: a.position }));
  for (const d of approved) {
    const why = notReady(d, `Question ${pos(byId.get(String(d.id))!)}`);
    if (why) return refuse(why);
  }
  const toMock = destination !== "bank";
  try {
    if (toMock) {
      const label = (d: Obj) => `Question ${pos(byId.get(String(d.id))!)}`;
      const copied = await copyToMock(db, destination, passage ? { ...(passage as Obj), parts: plan.parts } : null, approved, label);
      if (!copied.ok) return refuse(copied.reason);
    } else {
      await insertLive(db, approved);
    }
  } catch (err) {
    await release(db, ids);
    throw err;
  }
  const now = new Date().toISOString();
  const where = toMock ? { published_to: destination } : {};
  for (const d of approved) {
    await db.from("draft_questions").update({ status: "approved", set_position: d.set_position, reviewed_at: now, reviewed_by: reviewerId, ...where }).eq("id", d.id as string);
  }
  for (const id of plan.reject) {
    await db.from("draft_questions").update({ status: "rejected", reviewed_at: now, reviewed_by: reviewerId }).eq("id", id);
  }
  if (toMock) {
    // The stimulus now belongs to the mock: remove the practice copy.
    await db.from("passages").delete().eq("id", passageId);
  } else if (JSON.stringify(plan.parts) !== JSON.stringify(parts)) {
    await db.from("passages").update({ parts: plan.parts }).eq("id", passageId);
  }
  return { status: 200, body: { published: approved.length, ...(toMock ? { destination } : {}) } };
}

/**
 * Record a reviewer's decision on a waiting draft. A question in a unit only
 * records it (the unit publishes when all are decided); a question with no
 * stimulus is published or rejected straight away.
 */
export async function decideDraft(db: SupabaseClient, id: string, body: unknown, reviewerId: string): Promise<Result> {
  const decision = (body as { decision?: unknown } | null)?.decision;
  const dest = (body as { destination?: unknown } | null)?.destination;
  const destination = typeof dest === "string" && dest ? dest : "bank";
  if (decision !== "approve" && decision !== "reject" && decision !== null) return { status: 400, body: { error: "decision must be approve, reject or null" } };
  const { data } = await db.from("draft_questions").select("*").eq("id", id).maybeSingle();
  const d = data as Obj | null;
  if (!d) return { status: 404, body: { error: "Question not found" } };
  if (d.status !== "pending") return { status: 409, body: { error: "This question has already been reviewed" } };
  if (d.passage_id) {
    const { error } = await db.from("draft_questions").update({ decision }).eq("id", id);
    if (error) return { status: 500, body: { error: error.message } };
    return { status: 200, body: { decision, published: 0 } };
  }
  const now = new Date().toISOString();
  if (decision === "reject") {
    await db.from("draft_questions").update({ status: "rejected", reviewed_at: now, reviewed_by: reviewerId }).eq("id", id);
    return { status: 200, body: { decision, published: 0 } };
  }
  if (decision === null) return { status: 200, body: { decision, published: 0 } };
  const why = notReady(d, "This question");
  if (why) return { status: 409, body: { error: why } };
  // Claim it first, so approving twice at once can't put it live twice.
  const { data: claimed } = await db.from("draft_questions").update({ status: "publishing" }).eq("id", id).eq("status", "pending").select("id");
  if (!claimed || !(claimed as Obj[]).length) return { status: 409, body: { error: "This question has already been reviewed" } };
  try {
    if (destination !== "bank") {
      const copied = await copyToMock(db, destination, null, [d], () => "This question");
      if (!copied.ok) { await release(db, [id]); return { status: 409, body: { error: copied.reason } }; }
    } else {
      await insertLive(db, [d]);
    }
  } catch (err) {
    await release(db, [id]);
    throw err;
  }
  await db.from("draft_questions").update({ status: "approved", reviewed_at: now, reviewed_by: reviewerId, ...(destination !== "bank" ? { published_to: destination } : {}) }).eq("id", id);
  return { status: 200, body: { decision, published: 1, ...(destination !== "bank" ? { destination } : {}) } };
}
