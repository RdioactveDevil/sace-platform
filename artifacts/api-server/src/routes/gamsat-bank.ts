// GAMSAT bank board endpoints (admins and GAMSAT reviewers): bank status,
// topic targets (admins only), and later fill-to-target and unit publishing.

import { Router } from "express";
import { requireGamsatReviewer, getServiceClient } from "../lib/auth";
import { gamsatGate } from "../lib/gamsat-access";
import { bankStatus, setTopicTarget, fillStep } from "../lib/gamsat-bank";
import { logger } from "../lib/logger";

const router = Router();
const FORBIDDEN = { error: "Forbidden: GAMSAT subjects only" };

// GET /api/admin/gamsat/bank/:curriculumId
router.get("/admin/gamsat/bank/:curriculumId", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const db = getServiceClient();
    if (!(await gamsatGate(caller, db, { curriculumId: req.params.curriculumId }))) { res.status(403).json(FORBIDDEN); return; }
    const status = await bankStatus(db, req.params.curriculumId);
    if (!status) { res.status(404).json({ error: "Not a GAMSAT subject" }); return; }
    res.json(status);
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] status failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// PATCH /api/admin/gamsat/topics/:topicId/target { target: number | null } — admins only.
router.patch("/admin/gamsat/topics/:topicId/target", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const r = await setTopicTarget(getServiceClient(), caller, req.params.topicId, req.body);
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] target failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// POST /api/admin/gamsat/fill { topicId } — one step of Fill to target (the app loops).
router.post("/admin/gamsat/fill", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  const topicId = String(req.body?.topicId || "");
  try {
    const db = getServiceClient();
    const { data: topic } = await db.from("curriculum_topics").select("curriculum_id").eq("id", topicId).maybeSingle();
    if (!topic) { res.status(404).json({ error: "Topic not found" }); return; }
    if (!(await gamsatGate(caller, db, { curriculumId: String((topic as { curriculum_id: string }).curriculum_id) }))) { res.status(403).json(FORBIDDEN); return; }
    const r = await fillStep(db, topicId);
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err, topicId }, "[gamsat-bank] fill failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
