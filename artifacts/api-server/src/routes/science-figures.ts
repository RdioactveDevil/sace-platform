// Admin endpoints for the review queue's graph editor: preview a figure as
// students will see it, save a unit stimulus's figure (only the API can write
// passages), and re-check a unit's pending questions after its graph changed.

import { Router } from "express";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireGamsatReviewer } from "../lib/auth";
import { gamsatGate } from "../lib/gamsat-access";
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
  const { data: row } = await db.from("passages").select("id, diagram").eq("id", id).maybeSingle();
  if (!row) return { status: 404, body: { error: "Stimulus not found" } };
  // Keep whatever else the stored diagram holds (svg, structures, caption); replace only the figure.
  const diagram = { ...obj((row as Obj).diagram), figure, ...(typeof b.caption === "string" && b.caption.trim() ? { caption: b.caption.trim().slice(0, 200) } : {}) };
  const { error } = await db.from("passages").update({ diagram }).eq("id", id);
  if (error) return { status: 500, body: { error: error.message } };
  return { status: 200, body: { diagram } };
}

type Verify = (q: { question: string; options: string[]; answer_index: number }) => Promise<Verdict>;
const RECHECK_CONCURRENCY = 4;
const defaultVerify: Verify = (q) => verifyQuestionPayload(q, { maxTokens: 6000, timeoutMs: 120_000 });

/**
 * Check each draft against its graph (and the stimulus text, if any), a few at
 * a time, keeping their order, and store each verdict in draft_questions.checks.answer.
 */
async function checkDrafts(db: SupabaseClient, drafts: Obj[], context: string | null, verify: Verify) {
  const todo = drafts.filter((d) => Array.isArray(d.options) && typeof d.answer_index === "number");
  const results: Obj[] = new Array(todo.length);
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const i = next++;
      const d = todo[i];
      const shown = d.diagram ? describeChemDiagram(d.diagram) : "";
      const text = shown ? `${d.question}\n\n${shown}` : String(d.question);
      try {
        const v = await verify({ question: context ? withStimulus(text, context) : text, options: d.options as string[], answer_index: d.answer_index as number });
        results[i] = { id: d.id, verdict: v.verdict, correct_index: v.correct_index ?? null, explanation: v.explanation ?? "" };
        const checks = { ...obj(d.checks), answer: { verdict: v.verdict, explanation: v.explanation ?? "" } };
        await db.from("draft_questions").update({ checks }).eq("id", d.id as string);
      } catch (err) {
        results[i] = { id: d.id, verdict: "error", correct_index: null, explanation: (err as Error).message };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(RECHECK_CONCURRENCY, todo.length) }, worker));
  return results;
}

/** Re-run the answer checker on a unit's pending questions against its current stimulus. */
export async function recheckStimulus(db: SupabaseClient, id: string, deps: { verify?: Verify } = {}): Promise<Result> {
  const verify = deps.verify ?? defaultVerify;
  const { data: row } = await db.from("passages").select("*").eq("id", id).maybeSingle();
  const stimulus = row ? sanitizeStimulus(row) : null;
  if (!stimulus) return { status: 404, body: { error: "Stimulus not found" } };
  const context = describeStimulus(stimulus);
  const { data: drafts } = await db.from("draft_questions").select("*").eq("passage_id", id).eq("status", "pending");
  return { status: 200, body: { results: await checkDrafts(db, (drafts || []) as Obj[], context, verify) } };
}

/** Re-check one draft question (one with no stimulus, or after its own graph changed). */
export async function recheckDraft(db: SupabaseClient, id: string, deps: { verify?: Verify } = {}): Promise<Result> {
  const { data: d } = await db.from("draft_questions").select("*").eq("id", id).maybeSingle();
  if (!d) return { status: 404, body: { error: "Question not found" } };
  let context: string | null = null;
  if ((d as Obj).passage_id) {
    const { data: row } = await db.from("passages").select("*").eq("id", (d as Obj).passage_id).maybeSingle();
    const stimulus = row ? sanitizeStimulus(row) : null;
    if (stimulus) context = describeStimulus(stimulus);
  }
  return { status: 200, body: { results: await checkDrafts(db, [d as Obj], context, deps.verify ?? defaultVerify) } };
}

router.post("/admin/figures/preview", async (req, res) => {
  if (!(await requireGamsatReviewer(req, res))) return;
  const r = previewFigure(req.body);
  res.status(r.status).json(r.body);
});

router.post("/admin/passages/:id/diagram", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const db = admin();
    if (!(await gamsatGate(caller, db, { passageId: req.params.id }))) { res.status(403).json({ error: "Forbidden: GAMSAT subjects only" }); return; }
    const r = await saveStimulusFigure(db, req.params.id, req.body);
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[science-figures] save failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

router.post("/admin/passages/:id/recheck", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const db = admin();
    if (!(await gamsatGate(caller, db, { passageId: req.params.id }))) { res.status(403).json({ error: "Forbidden: GAMSAT subjects only" }); return; }
    const r = await recheckStimulus(db, req.params.id);
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[science-figures] recheck failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

router.post("/admin/drafts/:id/recheck", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const db = admin();
    if (!(await gamsatGate(caller, db, { draftId: req.params.id }))) { res.status(403).json({ error: "Forbidden: GAMSAT subjects only" }); return; }
    const r = await recheckDraft(db, req.params.id);
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[science-figures] draft recheck failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
