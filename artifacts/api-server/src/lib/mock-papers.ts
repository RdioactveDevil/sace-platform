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

/** Whether a topic can take `adding` more questions without going past blueprint + slack. */
export function roomFor(fill: Pick<MockFill, "s1" | "s3">, blueprint: Blueprint, section: Section, topic: string, adding: number): boolean {
  const want = blueprint[section]?.[topic];
  if (want == null) return false;
  return (fill[section][topic] || 0) + adding <= want + BLUEPRINT_SLACK;
}

/** The draft mock furthest below its blueprint for this topic (null when none has room). */
export function suggestMock(papers: Array<{ id: string; status: string; fill: Pick<MockFill, "s1" | "s3">; blueprint: Blueprint }>, section: Section, topic: string): string | null {
  let best: string | null = null, gap = -Infinity;
  for (const p of papers) {
    if (p.status !== "draft") continue;
    const g = (p.blueprint[section]?.[topic] ?? 0) - (p.fill[section][topic] || 0);
    if (g > gap && roomFor(p.fill, p.blueprint, section, topic, 1)) { gap = g; best = p.id; }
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
