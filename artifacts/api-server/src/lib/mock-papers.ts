// GAMSAT mock papers: their blueprint, how full each is, and copying a
// reviewed unit into one. Mock content lives in its own tables (mock_papers,
// mock_passages, mock_questions), so nothing in practice can read it.

import type { SupabaseClient } from "@supabase/supabase-js";
import { bandOf, type Band } from "./gamsat-bank";

type Obj = Record<string, unknown>;
export type Section = "s1" | "s3";
export type Blueprint = { s1: Record<string, number>; s3: Record<string, number> };
export type MockFill = { s1: Record<string, number>; s3: Record<string, number>; bands: Record<Band, number>; themes: { A: boolean; B: boolean } };

/** One mock's share of each topic: in proportion to the practice targets, totalling 62 and 75. */
export const MOCK_BLUEPRINT: Blueprint = {
  s1: { Prose: 19, Poetry: 7, "Drama & lyrics": 4, "Comparing texts": 5, Arguments: 5, Visual: 9, Diagrams: 3, "Short stimuli": 4, "Social science data": 6 },
  s3: { Biology: 30, "General Chemistry": 18, "Organic Chemistry": 12, Physics: 11, "Quantitative reasoning": 4 },
};
/** How far a topic may go over its blueprint (the paper must end within ±2). */
export const BLUEPRINT_SLACK = 2;

/** Which mock section a GAMSAT subject feeds. */
export function sectionOf(subjectName: string): Section | null {
  if (/GAMSAT Section 1\b/i.test(subjectName)) return "s1";
  if (/GAMSAT Section 3\b/i.test(subjectName)) return "s3";
  return null;
}

/** Questions per section and topic, the difficulty spread, and which themes are attached. */
export async function mockFill(db: SupabaseClient, paperId: string): Promise<MockFill> {
  const { data: rows } = await db.from("mock_questions").select("section, topic, difficulty").eq("paper_id", paperId);
  const fill: MockFill = { s1: {}, s3: {}, bands: { easy: 0, medium: 0, hard: 0 }, themes: { A: false, B: false } };
  for (const q of (rows || []) as Obj[]) {
    const sec = q.section === "s3" ? "s3" : "s1";
    const topic = String(q.topic || "");
    fill[sec][topic] = (fill[sec][topic] || 0) + 1;
    fill.bands[bandOf(Number(q.difficulty))]++;
  }
  const { data: paper } = await db.from("mock_papers").select("*").eq("id", paperId).maybeSingle();
  fill.themes = { A: !!(paper as Obj | null)?.theme_a_id, B: !!(paper as Obj | null)?.theme_b_id };
  return fill;
}

const sum = (o: Record<string, number> | undefined) => Object.values(o || {}).reduce((a, b) => a + b, 0);

/** Whether a topic can take `adding` more questions without going past blueprint + slack, or the section past its exact total. */
export function roomFor(fill: Pick<MockFill, "s1" | "s3">, blueprint: Blueprint, section: Section, topic: string, adding: number): boolean {
  const want = blueprint[section]?.[topic];
  if (want == null) return false;
  if (sum(fill[section]) + adding > sum(blueprint[section])) return false;
  return (fill[section][topic] || 0) + adding <= want + BLUEPRINT_SLACK;
}

/** The draft mock furthest below its blueprint for this topic (null when none is below blueprint with room). */
export function suggestMock(papers: Array<{ id: string; status: string; fill: Pick<MockFill, "s1" | "s3">; blueprint: Blueprint }>, section: Section, topic: string): string | null {
  let best: string | null = null, gap = -Infinity;
  for (const p of papers) {
    if (p.status !== "draft") continue;
    const g = (p.blueprint[section]?.[topic] ?? 0) - (p.fill[section][topic] || 0);
    if (g > 0 && g > gap && roomFor(p.fill, p.blueprint, section, topic, 1)) { gap = g; best = p.id; }
  }
  return best;
}

const PASSAGE_FIELDS = ["title", "kind", "body", "parts", "image_url", "alt_text", "credit", "source_url", "licence", "table_data", "graph", "diagram"];
const QUESTION_FIELDS = ["topic", "subtopic", "set_position", "question", "options", "answer_index", "solution", "difficulty", "skills", "diagram", "table_data", "graph", "image_url", "checks"];

/**
 * Copy a unit's approved questions (and its stimulus) into a draft mock paper.
 * Refuses when the paper isn't a draft, the topic is full, or a question is
 * below the reference level. Concurrent copies into the same paper are
 * settled by its fill_version: the one whose version check fails undoes its
 * copy and is told to try again.
 */
export async function copyToMock(
  db: SupabaseClient, paperId: string, passage: Obj | null, approved: Obj[], label: (d: Obj) => string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const { data: p } = await db.from("mock_papers").select("*").eq("id", paperId).maybeSingle();
  const paper = p as Obj | null;
  if (!paper) return { ok: false, reason: "Mock paper not found" };
  if (paper.status !== "draft") return { ok: false, reason: `${paper.name} is already published, so it takes no more questions` };
  const section = sectionOf(String(approved[0]?.subject || ""));
  if (!section) return { ok: false, reason: "Only GAMSAT Section 1 and Section 3 questions go into a mock" };
  const topic = String(approved[0]?.topic || "");
  for (const d of approved) {
    const flags = ((d.checks as Obj | null)?.exam as Obj | null)?.flags;
    if (Array.isArray(flags) && flags.includes("below_reference_level")) return { ok: false, reason: `${label(d)} is easier than the reference level: publish it to the bank instead` };
  }
  const version = Number(paper.fill_version) || 0;
  const fill = await mockFill(db, paperId);
  const blueprint = (paper.blueprint as Blueprint) || MOCK_BLUEPRINT;
  if (!roomFor(fill, blueprint, section, topic, approved.length)) {
    return { ok: false, reason: `${paper.name} already has its ${blueprint[section]?.[topic] ?? 0} ${topic} questions` };
  }

  let mockPassageId: string | null = null;
  if (passage) {
    const row: Obj = { paper_id: paperId };
    for (const k of PASSAGE_FIELDS) if (passage[k] != null) row[k] = passage[k];
    const { data: mp, error } = await db.from("mock_passages").insert(row).select("id").single();
    if (error || !mp) throw new Error(`Copying the stimulus failed: ${error?.message || "no row"}`);
    mockPassageId = String((mp as Obj).id);
  }
  const rows = approved.map((d) => {
    const row: Obj = { paper_id: paperId, section, mock_passage_id: mockPassageId, source_draft_id: d.id };
    for (const k of QUESTION_FIELDS) if (d[k] != null) row[k] = d[k];
    return row;
  });
  const { data: inserted, error: qErr } = await db.from("mock_questions").insert(rows).select("id");
  const undo = async () => {
    for (const r of (inserted || []) as Obj[]) await db.from("mock_questions").delete().eq("id", r.id as string);
    if (mockPassageId) await db.from("mock_passages").delete().eq("id", mockPassageId);
  };
  if (qErr) { await undo(); throw new Error(`Copying the questions failed: ${qErr.message}`); }
  // Claim the paper's next version; if someone else changed it meanwhile, undo.
  const { data: bumped } = await db.from("mock_papers").update({ fill_version: version + 1 }).eq("id", paperId).eq("fill_version", version).select("id");
  if (!bumped || !(bumped as Obj[]).length) {
    await undo();
    return { ok: false, reason: `Someone else just added to ${paper.name}. Try again.` };
  }
  return { ok: true };
}

export type MockSummary = { id: string; name: string; status: string; blueprint: Blueprint; fill: MockFill; published_at: string | null };

/** Every mock paper with its fill (oldest first). */
export async function listMocks(db: SupabaseClient): Promise<MockSummary[]> {
  const { data } = await db.from("mock_papers").select("*").order("created_at");
  const out: MockSummary[] = [];
  for (const p of (data || []) as Obj[]) {
    out.push({ id: String(p.id), name: String(p.name), status: String(p.status), blueprint: (p.blueprint as Blueprint) || MOCK_BLUEPRINT, fill: await mockFill(db, String(p.id)), published_at: (p.published_at as string) ?? null });
  }
  return out;
}

/** Start a new draft mock paper with the standard blueprint (admins only). */
export async function createMock(db: SupabaseClient, caller: { isAdmin: boolean }, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!caller.isAdmin) return { status: 403, body: { error: "Only admins create mock papers" } };
  const name = String((body as { name?: unknown } | null)?.name ?? "").trim().slice(0, 60);
  if (!name) return { status: 400, body: { error: "Give the mock a name" } };
  const { data: curricula } = await db.from("curricula").select("id, name").eq("level_label", "GAMSAT");
  const idFor = (sec: Section) => ((curricula || []) as Obj[]).find((c) => sectionOf(String(c.name)) === sec)?.id ?? null;
  const { data, error } = await db.from("mock_papers").insert({ name, blueprint: MOCK_BLUEPRINT, s1_curriculum_id: idFor("s1"), s3_curriculum_id: idFor("s3") }).select("*").single();
  if (error) return { status: 500, body: { error: error.message } };
  return { status: 200, body: data as Obj };
}

type Result = { status: number; body: Record<string, unknown> };

/** Whether a paper can be published, with the reasons it can't (sections exactly full, topics within ±2, both themes). */
export function paperReady(fill: MockFill, blueprint: Blueprint): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const labels: Record<Section, string> = { s1: "Section 1", s3: "Section 3" };
  const topicReasons: string[] = [];
  for (const sec of ["s1", "s3"] as Section[]) {
    const want = Object.values(blueprint[sec]).reduce((a, b) => a + b, 0);
    const has = Object.values(fill[sec]).reduce((a, b) => a + b, 0);
    if (has !== want) reasons.push(`${labels[sec]} has ${has} of ${want} questions`);
    const topics = new Set([...Object.keys(blueprint[sec]), ...Object.keys(fill[sec])]);
    for (const t of topics) {
      const n = fill[sec][t] || 0, w = blueprint[sec][t] ?? 0;
      if (Math.abs(n - w) > BLUEPRINT_SLACK) topicReasons.push(`${t} has ${n} (needs ${Math.max(0, w - BLUEPRINT_SLACK)}–${w + BLUEPRINT_SLACK})`);
    }
  }
  reasons.push(...topicReasons.sort());
  if (!fill.themes.A) reasons.push("No Task A theme yet");
  if (!fill.themes.B) reasons.push("No Task B theme yet");
  return { ok: reasons.length === 0, reasons };
}

/** A small seeded random generator (mulberry32 over a string hash), so a paper's order is stable. */
function seeded(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffled<T>(list: T[], rand: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

export type MockUnit = { key: string; section: Section; topic: string; questionIds: string[] };

/**
 * The fixed order of a paper's questions per section: units kept whole, topics
 * spread out (the topic with the most units left goes next, never the same
 * topic twice running when another is left), stable for a given seed.
 */
export function orderItems(units: MockUnit[], seed: string): { s1: string[]; s3: string[] } {
  const rand = seeded(seed);
  const out = { s1: [] as string[], s3: [] as string[] };
  for (const sec of ["s1", "s3"] as Section[]) {
    const byTopic = new Map<string, MockUnit[]>();
    for (const u of shuffled(units.filter((u) => u.section === sec), rand)) {
      if (!byTopic.has(u.topic)) byTopic.set(u.topic, []);
      byTopic.get(u.topic)!.push(u);
    }
    const topics = shuffled([...byTopic.keys()], rand);
    let last = "";
    for (;;) {
      const open = topics.filter((t) => byTopic.get(t)!.length);
      if (!open.length) break;
      const choices = open.filter((t) => t !== last);
      const pool = choices.length ? choices : open;
      const next = pool.reduce((best, t) => (byTopic.get(t)!.length > byTopic.get(best)!.length ? t : best), pool[0]);
      out[sec].push(...byTopic.get(next)!.shift()!.questionIds);
      last = next;
    }
  }
  return out;
}

/** Publish a ready draft paper: fix its order and make it live (admins only). */
export async function publishPaper(db: SupabaseClient, caller: { isAdmin: boolean }, paperId: string): Promise<Result> {
  if (!caller.isAdmin) return { status: 403, body: { error: "Only admins publish mock papers" } };
  const { data: p } = await db.from("mock_papers").select("*").eq("id", paperId).maybeSingle();
  const paper = p as Obj | null;
  if (!paper) return { status: 404, body: { error: "Mock paper not found" } };
  if (paper.status !== "draft") return { status: 409, body: { error: "This mock is already published" } };
  const version = Number(paper.fill_version) || 0;
  const ready = paperReady(await mockFill(db, paperId), (paper.blueprint as Blueprint) || MOCK_BLUEPRINT);
  if (!ready.ok) return { status: 409, body: { error: "This mock isn't ready yet", reasons: ready.reasons } };
  const { data: qs } = await db.from("mock_questions").select("id, section, topic, mock_passage_id, set_position").eq("paper_id", paperId);
  const units = new Map<string, MockUnit & { pos: Map<string, number> }>();
  for (const q of (qs || []) as Obj[]) {
    const key = String(q.mock_passage_id || q.id);
    if (!units.has(key)) units.set(key, { key, section: q.section === "s3" ? "s3" : "s1", topic: String(q.topic || ""), questionIds: [], pos: new Map() });
    const u = units.get(key)!;
    u.questionIds.push(String(q.id));
    u.pos.set(String(q.id), Number(q.set_position) || 0);
  }
  for (const u of units.values()) u.questionIds.sort((a, b) => u.pos.get(a)! - u.pos.get(b)!);
  const item_order = orderItems([...units.values()], paperId);
  // The version check stops a unit being added while the paper is being published.
  const { data: done } = await db.from("mock_papers").update({ item_order, status: "live", published_at: new Date().toISOString(), fill_version: version + 1 })
    .eq("id", paperId).eq("fill_version", version).select("id");
  if (!done || !(done as Obj[]).length) return { status: 409, body: { error: "The mock changed while publishing. Try again." } };
  return { status: 200, body: { status: "live", item_order } };
}

/** Each question's share answered correctly by the paper's cohort; items over 90% (from 10 attempts) are flagged too easy. */
export async function mockItemStats(db: SupabaseClient, paperId: string): Promise<Record<string, { attempts: number; correct: number; p: number; tooEasy: boolean }>> {
  const { cohortAttempts } = await import("./mock-cohort");
  const attempts = await cohortAttempts(db, paperId, "reasoning");
  const { data: qs } = await db.from("mock_questions").select("id, answer_index").eq("paper_id", paperId);
  const out: Record<string, { attempts: number; correct: number; p: number; tooEasy: boolean }> = {};
  for (const q of (qs || []) as Obj[]) {
    const id = String(q.id);
    let n = 0, c = 0;
    for (const a of attempts) {
      const ans = ((a.answers as Obj) || {})[id] as { choice?: number | null } | undefined;
      n++;
      if (ans && ans.choice === q.answer_index) c++;
    }
    const p = n ? c / n : 0;
    out[id] = { attempts: n, correct: c, p, tooEasy: n >= 10 && p > 0.9 };
  }
  return out;
}

/** Void a published mock question (it counts for nobody) and re-score every attempt at the paper (admins only). */
export async function voidMockQuestion(db: SupabaseClient, caller: { isAdmin: boolean }, questionId: string): Promise<Result> {
  if (!caller.isAdmin) return { status: 403, body: { error: "Only admins void questions" } };
  const { data: q } = await db.from("mock_questions").select("id, paper_id").eq("id", questionId).maybeSingle();
  if (!q) return { status: 404, body: { error: "Question not found" } };
  await db.from("mock_questions").update({ voided_at: new Date().toISOString() }).eq("id", questionId);
  const { rescoreAttempt } = await import("./mock-scoring");
  const { data: attempts } = await db.from("mock_attempts").select("id").eq("paper_id", (q as Obj).paper_id as string).eq("sitting", "reasoning");
  for (const a of (attempts || []) as Obj[]) await rescoreAttempt(db, String(a.id));
  return { status: 200, body: { voided: questionId, rescored: (attempts || []).length } };
}

export type DraftUnit = { key: string; section: Section; topic: string; title: string; count: number };

/** The units in a paper (a stimulus with its questions, or a single question), for taking one back out. */
export async function mockUnits(db: SupabaseClient, paperId: string): Promise<DraftUnit[]> {
  const { data: qs } = await db.from("mock_questions").select("id, section, topic, mock_passage_id, question").eq("paper_id", paperId);
  const { data: ps } = await db.from("mock_passages").select("id, title").eq("paper_id", paperId);
  const titles = new Map(((ps || []) as Obj[]).map((p) => [String(p.id), String(p.title || "Untitled stimulus")]));
  const units = new Map<string, DraftUnit>();
  for (const q of (qs || []) as Obj[]) {
    const key = String(q.mock_passage_id || q.id);
    if (!units.has(key)) {
      const title = q.mock_passage_id ? titles.get(key) || "Untitled stimulus" : String(q.question || "").slice(0, 80);
      units.set(key, { key, section: q.section === "s3" ? "s3" : "s1", topic: String(q.topic || ""), title, count: 0 });
    }
    units.get(key)!.count++;
  }
  return [...units.values()].sort((a, b) => a.section.localeCompare(b.section) || a.topic.localeCompare(b.topic) || a.title.localeCompare(b.title));
}

/** Take a unit (by stimulus id, or a lone question's id) out of a draft paper; it is deleted, not returned to the bank (admins only). */
export async function removeMockUnit(db: SupabaseClient, caller: { isAdmin: boolean }, paperId: string, key: string): Promise<Result> {
  if (!caller.isAdmin) return { status: 403, body: { error: "Only admins take units out of a mock" } };
  const { data: p } = await db.from("mock_papers").select("*").eq("id", paperId).maybeSingle();
  const paper = p as Obj | null;
  if (!paper) return { status: 404, body: { error: "Mock paper not found" } };
  if (paper.status !== "draft") return { status: 409, body: { error: "This mock is published, so its questions are fixed" } };
  const { data: qs } = await db.from("mock_questions").select("id, mock_passage_id").eq("paper_id", paperId);
  const ids = ((qs || []) as Obj[]).filter((q) => String(q.mock_passage_id || q.id) === key).map((q) => String(q.id));
  if (!ids.length) return { status: 404, body: { error: "That unit isn't in this mock" } };
  // Move the version on first, so a publish running now fails its check rather than fixing a stale order.
  const version = Number(paper.fill_version) || 0;
  const { data: bumped } = await db.from("mock_papers").update({ fill_version: version + 1 }).eq("id", paperId).eq("fill_version", version).eq("status", "draft").select("id");
  if (!bumped || !(bumped as Obj[]).length) return { status: 409, body: { error: "The mock changed meanwhile. Try again." } };
  for (const id of ids) await db.from("mock_questions").delete().eq("id", id);
  await db.from("mock_passages").delete().eq("id", key).eq("paper_id", paperId);
  return { status: 200, body: { removed: ids.length } };
}

/** Make a student's first attempt at a sitting count as a retake, so their next start is first again (admins only). */
export async function resetFirstAttempt(db: SupabaseClient, caller: { isAdmin: boolean }, attemptId: string): Promise<Result> {
  if (!caller.isAdmin) return { status: 403, body: { error: "Only admins reset a first attempt" } };
  const { data } = await db.from("mock_attempts").select("id, first_attempt").eq("id", attemptId).maybeSingle();
  if (!data) return { status: 404, body: { error: "Attempt not found" } };
  if (!(data as Obj).first_attempt) return { status: 409, body: { error: "This attempt is already a retake" } };
  await db.from("mock_attempts").update({ first_attempt: false }).eq("id", attemptId);
  return { status: 200, body: { reset: attemptId } };
}
