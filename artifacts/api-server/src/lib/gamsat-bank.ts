// The GAMSAT bank board: each topic's target against what's live and what's
// waiting in review, and the difficulty spread against its target. Fill to
// target (routes/gamsat-bank.ts) uses pickSubtopic and pickBand to decide
// what to generate next.

import type { SupabaseClient } from "@supabase/supabase-js";
import { isGamsatStyle, styleSpec } from "./gamsat-units";
import { generateGamsatToDrafts, MAX_UNITS_PER_REQUEST } from "./gamsat-generate";

export type Band = "easy" | "medium" | "hard";
export const BANDS: Band[] = ["easy", "medium", "hard"];
/** Target share of each difficulty band across a GAMSAT subject. */
export const DIFFICULTY_TARGET: Record<Band, number> = { easy: 0.25, medium: 0.45, hard: 0.30 };
export const MAX_TARGET = 2000;
const PAGE = 1000;

type Obj = Record<string, unknown>;
type Result = { status: number; body: Record<string, unknown> };

export type SubtopicStatus = { id: string; name: string; live: number; waiting: number };
export type TopicStatus = { id: string; name: string; style: string; target: number | null; live: number; waiting: number; deficit: number; subtopics: SubtopicStatus[] };
export type BankStatus = { curriculumId: string; name: string; topics: TopicStatus[]; difficulty: Record<Band, number> };

/** Difficulty 1–2 is easy, 3 medium, 4–5 hard; anything else counts as medium. */
export function bandOf(difficulty: number): Band {
  if (difficulty === 1 || difficulty === 2) return "easy";
  if (difficulty === 4 || difficulty === 5) return "hard";
  return "medium";
}

/** The subtopic with the fewest questions (ties: the first listed), or null. */
export function pickSubtopic(subs: { id: string; count: number }[]): string | null {
  let best: { id: string; count: number } | null = null;
  for (const s of subs) if (!best || s.count < best.count) best = s;
  return best?.id ?? null;
}

/** The band whose share is furthest below its target; medium when there is nothing yet. */
export function pickBand(counts: Record<Band, number>): Band {
  const total = BANDS.reduce((n, b) => n + (counts[b] || 0), 0);
  if (!total) return "medium";
  let best: Band = "medium", gap = -Infinity;
  for (const b of BANDS) {
    const g = DIFFICULTY_TARGET[b] - (counts[b] || 0) / total;
    if (g > gap) { gap = g; best = b; }
  }
  return best;
}

/** Every row a query returns, a page at a time (the database returns at most 1000 per request). */
async function all(query: () => { order: (c: string) => { range: (a: number, b: number) => PromiseLike<{ data: unknown; error: { message?: string } | null }> } }): Promise<Obj[]> {
  const out: Obj[] = [];
  for (let from = 0; ; from += PAGE) {
    // Ordered so pages don't overlap; a failed count is an error, never a zero.
    const { data, error } = await query().order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(`Couldn't count the bank: ${error.message || "query failed"}`);
    const rows = (data || []) as Obj[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

/** The board for one GAMSAT curriculum, or null when it isn't a GAMSAT subject. */
export async function bankStatus(db: SupabaseClient, curriculumId: string): Promise<BankStatus | null> {
  const { data: cur } = await db.from("curricula").select("*").eq("id", curriculumId).maybeSingle();
  const c = cur as Obj | null;
  if (!c || c.level_label !== "GAMSAT") return null;
  const name = String(c.name);
  const { data: topicRows } = await db.from("curriculum_topics").select("*").eq("curriculum_id", curriculumId).order("order_index");
  const { data: subRows } = await db.from("curriculum_subtopics").select("*").eq("curriculum_id", curriculumId).order("order_index");
  const live = await all(() => db.from("questions").select("subtopic_id, difficulty").eq("subject", name) as never);
  const waiting = await all(() => db.from("draft_questions").select("subtopic_id, difficulty").eq("subject", name).eq("status", "pending") as never);

  const tally = (rows: Obj[]) => {
    const m = new Map<string, number>();
    for (const r of rows) if (r.subtopic_id) m.set(String(r.subtopic_id), (m.get(String(r.subtopic_id)) || 0) + 1);
    return m;
  };
  const liveBy = tally(live), waitBy = tally(waiting);
  const subs = (subRows || []) as Obj[];
  const topics: TopicStatus[] = ((topicRows || []) as Obj[]).map((t) => {
    const subtopics = subs.filter((s) => s.topic_id === t.id).map((s) => ({
      id: String(s.id), name: String(s.name), live: liveBy.get(String(s.id)) || 0, waiting: waitBy.get(String(s.id)) || 0,
    }));
    const l = subtopics.reduce((n, s) => n + s.live, 0), w = subtopics.reduce((n, s) => n + s.waiting, 0);
    const target = typeof t.target_questions === "number" ? t.target_questions : null;
    return { id: String(t.id), name: String(t.name), style: String(t.question_style || "standard"), target, live: l, waiting: w, deficit: target == null ? 0 : Math.max(0, target - l - w), subtopics };
  });
  const difficulty: Record<Band, number> = { easy: 0, medium: 0, hard: 0 };
  for (const r of [...live, ...waiting]) difficulty[bandOf(Number(r.difficulty))]++;
  return { curriculumId, name, topics, difficulty };
}

/** Change a topic's target (admins only: targets decide how much generation runs). */
export async function setTopicTarget(db: SupabaseClient, caller: { isAdmin: boolean }, topicId: string, body: unknown): Promise<Result> {
  if (!caller.isAdmin) return { status: 403, body: { error: "Only admins change targets" } };
  const target = (body as { target?: unknown } | null)?.target;
  if (target !== null && !(Number.isInteger(target) && (target as number) >= 0 && (target as number) <= MAX_TARGET)) {
    return { status: 400, body: { error: `target must be a whole number from 0 to ${MAX_TARGET}, or null` } };
  }
  const { data } = await db.from("curriculum_topics").select("id").eq("id", topicId).maybeSingle();
  if (!data) return { status: 404, body: { error: "Topic not found" } };
  const { error } = await db.from("curriculum_topics").update({ target_questions: target }).eq("id", topicId);
  if (error) return { status: 500, body: { error: error.message } };
  return { status: 200, body: { target } };
}

/** How each difficulty band is asked for when filling. */
export const BAND_INSTRUCTION: Record<Band, string> = {
  easy: "All questions easy: difficulty 1–2.",
  medium: "All questions medium: difficulty 3.",
  hard: "All questions hard: difficulty 4–5.",
};

type Generate = typeof generateGamsatToDrafts;
type FillBody = { inserted: number; deficit: number; subtopic?: string; band?: Band; error?: string };

/**
 * One step of Fill to target for a topic: generate a request's worth of units
 * for its emptiest subtopic, at the difficulty band the subject is shortest of.
 * Nothing is generated when the topic is at its target.
 */
export async function fillStep(db: SupabaseClient, topicId: string, deps: { generate?: Generate } = {}): Promise<{ status: number; body: FillBody }> {
  const generate = deps.generate ?? generateGamsatToDrafts;
  const { data: topicRow } = await db.from("curriculum_topics").select("*").eq("id", topicId).maybeSingle();
  if (!topicRow) return { status: 404, body: { inserted: 0, deficit: 0, error: "Topic not found" } };
  const status = await bankStatus(db, String((topicRow as Obj).curriculum_id));
  const topic = status?.topics.find((t) => t.id === topicId);
  if (!status || !topic) return { status: 404, body: { inserted: 0, deficit: 0, error: "Not a GAMSAT topic" } };
  if (!isGamsatStyle(topic.style)) return { status: 400, body: { inserted: 0, deficit: topic.deficit, error: "Use the visual finder for this topic" } };
  if (topic.deficit <= 0) return { status: 200, body: { inserted: 0, deficit: 0 } };

  const subId = pickSubtopic(topic.subtopics.map((s) => ({ id: s.id, count: s.live + s.waiting })));
  const sub = topic.subtopics.find((s) => s.id === subId);
  if (!sub) return { status: 400, body: { inserted: 0, deficit: topic.deficit, error: "This topic has no subtopics" } };
  const band = pickBand(status.difficulty);
  const { data: cur } = await db.from("curricula").select("*").eq("id", status.curriculumId).maybeSingle();
  const examContext = typeof (cur as Obj | null)?.exam_context === "string" ? String((cur as Obj).exam_context) : "";
  const count = Math.min(topic.deficit, styleSpec(topic.style).maxQ * MAX_UNITS_PER_REQUEST);

  const r = await generate(db, {
    style: topic.style, topicName: topic.name, subtopicName: sub.name, count, examContext,
    difficultyInstruction: BAND_INSTRUCTION[band],
    target: { subject: status.name, topic: topic.name, subtopic: sub.name, curriculumId: status.curriculumId, subtopicId: sub.id, topicCode: sub.id },
  });
  return { status: 200, body: { inserted: r.inserted, deficit: Math.max(0, topic.deficit - r.inserted), subtopic: sub.name, band } };
}
