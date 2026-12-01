// Admin endpoints for the review queue's graph editor: preview a figure as
// students will see it, save a unit stimulus's figure (only the API can write
// passages), and re-check a unit's pending questions after its graph changed.

import { Router } from "express";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireAdmin } from "../lib/auth";
import { logger } from "../lib/logger";
import { sanitizeChemFigure, describeChemDiagram } from "../lib/chem-figures";
import { sanitizeStimulus, describeStimulus } from "../lib/stimulus";
import { verifyQuestionPayload, withStimulus, type Verdict } from "../lib/verify-question";

const router = Router();
const SUPABASE_URL = "https://pslpxawrfpcuwnupdfbs.supabase.co";
const CANT_DRAW = "This graph can't be drawn";
type Result = { status: number; body: Record<string, unknown> };
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});

const admin = () => createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY!, { auth: { persistSession: false } });

/** The figure as it will be stored (models computed), or a 400 when it can't be drawn. */
export function previewFigure(body: unknown): Result {
  const figure = sanitizeChemFigure(obj(body).figure);
  return figure ? { status: 200, body: { figure } } : { status: 400, body: { error: CANT_DRAW } };
}

/** Save a stimulus's figure (passages.diagram), checked and with model curves computed. */
export async function saveStimulusFigure(db: SupabaseClient, id: string, body: unknown): Promise<Result> {
  const b = obj(body);
  const figure = sanitizeChemFigure(b.figure);
  if (!figure) return { status: 400, body: { error: CANT_DRAW } };
  const { data: row } = await db.from("passages").select("id").eq("id", id).maybeSingle();
  if (!row) return { status: 404, body: { error: "Stimulus not found" } };
  const diagram = { figure, ...(typeof b.caption === "string" && b.caption.trim() ? { caption: b.caption.trim().slice(0, 200) } : {}) };
  const { error } = await db.from("passages").update({ diagram }).eq("id", id);
  if (error) return { status: 500, body: { error: error.message } };
  return { status: 200, body: { diagram } };
}

type Verify = (q: { question: string; options: string[]; answer_index: number }) => Promise<Verdict>;

/** Re-run the answer checker on a unit's pending questions against its current stimulus. */
export async function recheckStimulus(db: SupabaseClient, id: string, deps: { verify?: Verify } = {}): Promise<Result> {
  const verify: Verify = deps.verify ?? ((q) => verifyQuestionPayload(q, { maxTokens: 6000, timeoutMs: 120_000 }));
  const { data: row } = await db.from("passages").select("*").eq("id", id).maybeSingle();
  const stimulus = row ? sanitizeStimulus(row) : null;
  if (!stimulus) return { status: 404, body: { error: "Stimulus not found" } };
  const context = describeStimulus(stimulus);
  const { data: drafts } = await db.from("draft_questions").select("*").eq("passage_id", id).eq("status", "pending");
  const results = [];
  for (const d of (drafts || []) as Obj[]) {
    if (!Array.isArray(d.options) || typeof d.answer_index !== "number") continue;
    const shown = d.diagram ? describeChemDiagram(d.diagram) : "";
    try {
      const v = await verify({ question: withStimulus(shown ? `${d.question}\n\n${shown}` : String(d.question), context), options: d.options as string[], answer_index: d.answer_index });
      results.push({ id: d.id, verdict: v.verdict, correct_index: v.correct_index ?? null, explanation: v.explanation ?? "" });
    } catch (err) {
      results.push({ id: d.id, verdict: "error", correct_index: null, explanation: (err as Error).message });
    }
  }
  return { status: 200, body: { results } };
}

router.post("/admin/figures/preview", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const r = previewFigure(req.body);
  res.status(r.status).json(r.body);
});

router.post("/admin/passages/:id/diagram", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  try {
    const r = await saveStimulusFigure(admin(), req.params.id, req.body);
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[science-figures] save failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

router.post("/admin/passages/:id/recheck", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  try {
    const r = await recheckStimulus(admin(), req.params.id);
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[science-figures] recheck failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
