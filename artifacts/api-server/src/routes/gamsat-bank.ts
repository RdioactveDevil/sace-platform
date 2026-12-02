// GAMSAT bank board endpoints (admins and GAMSAT reviewers): bank status,
// topic targets (admins only), and later fill-to-target and unit publishing.

import { Router } from "express";
import { requireGamsatReviewer, getServiceClient } from "../lib/auth";
import { gamsatGate } from "../lib/gamsat-access";
import { bankStatus, setTopicTarget, fillStep } from "../lib/gamsat-bank";
import { logger } from "../lib/logger";
import { publishUnit, decideDraft } from "../lib/unit-publish";
import { listMocks, createMock, publishPaper, mockItemStats, voidMockQuestion, mockUnits, removeMockUnit, resetFirstAttempt } from "../lib/mock-papers";
import { spotCheckList, spotCheckAction, fixKey, undoFix } from "../lib/gamsat-pullback";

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

// POST /api/admin/gamsat/units/:passageId/publish — publish a fully decided unit.
router.post("/admin/gamsat/units/:passageId/publish", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const db = getServiceClient();
    if (!(await gamsatGate(caller, db, { passageId: req.params.passageId }))) { res.status(403).json(FORBIDDEN); return; }
    const destination = typeof req.body?.destination === "string" && req.body.destination ? req.body.destination : "bank";
    const r = await publishUnit(db, req.params.passageId, caller.userId, destination);
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] publish failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// POST /api/admin/gamsat/drafts/:id/decision { decision: 'approve' | 'reject' | null }
router.post("/admin/gamsat/drafts/:id/decision", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const db = getServiceClient();
    if (!(await gamsatGate(caller, db, { draftId: req.params.id }))) { res.status(403).json(FORBIDDEN); return; }
    const r = await decideDraft(db, req.params.id, req.body, caller.userId);
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] decision failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// GET /api/admin/mocks — every mock paper with its fill.
router.get("/admin/mocks", async (req, res) => {
  if (!(await requireGamsatReviewer(req, res))) return;
  try {
    res.json({ mocks: await listMocks(getServiceClient()) });
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] list mocks failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// POST /api/admin/mocks { name } — admins only.
router.post("/admin/mocks", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const r = await createMock(getServiceClient(), caller, req.body);
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] create mock failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// POST /api/admin/mocks/:id/publish — admins only; 409 with reasons when not ready.
router.post("/admin/mocks/:id/publish", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const r = await publishPaper(getServiceClient(), caller, req.params.id);
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] publish mock failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// GET /api/admin/mocks/:id/units — the units in a paper (for taking one back out of a draft).
router.get("/admin/mocks/:id/units", async (req, res) => {
  if (!(await requireGamsatReviewer(req, res))) return;
  try {
    res.json({ units: await mockUnits(getServiceClient(), String(req.params.id)) });
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] mock units failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// DELETE /api/admin/mocks/:id/units/:key — admins only; draft papers only.
router.delete("/admin/mocks/:id/units/:key", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const r = await removeMockUnit(getServiceClient(), caller, String(req.params.id), String(req.params.key));
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] remove mock unit failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// POST /api/admin/mocks/attempts/:id/reset-first — admins only; the attempt becomes a retake.
router.post("/admin/mocks/attempts/:id/reset-first", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const r = await resetFirstAttempt(getServiceClient(), caller, String(req.params.id));
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] reset first attempt failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// ── Spot-check: live auto-checked sets nobody has reviewed yet ──────────────

// GET /api/admin/gamsat/spot-check?subject=
router.get("/admin/gamsat/spot-check", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const r = await spotCheckList(getServiceClient(), caller, String(req.query.subject || ""));
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] spot-check list failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// POST /api/admin/gamsat/spot-check/questions/:id/key { answerIndex, solution }
router.post("/admin/gamsat/spot-check/questions/:id/key", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const r = await fixKey(getServiceClient(), caller, String(req.params.id), req.body);
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] fix key failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// POST /api/admin/gamsat/spot-check/:passageId/undo { fixIndex }
router.post("/admin/gamsat/spot-check/:passageId/undo", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const r = await undoFix(getServiceClient(), caller, String(req.params.passageId), Number(req.body?.fixIndex));
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] undo fix failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// POST /api/admin/gamsat/spot-check/:passageId { action: "ok" | "retire" }
router.post("/admin/gamsat/spot-check/:passageId", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const r = await spotCheckAction(getServiceClient(), caller, String(req.params.passageId), String(req.body?.action || ""));
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] spot-check action failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// GET /api/admin/mocks/:id/stats — per-question share correct among the cohort.
router.get("/admin/mocks/:id/stats", async (req, res) => {
  if (!(await requireGamsatReviewer(req, res))) return;
  try {
    res.json({ items: await mockItemStats(getServiceClient(), req.params.id) });
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] mock stats failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// POST /api/admin/mocks/questions/:id/void — admins only; re-scores every attempt.
router.post("/admin/mocks/questions/:id/void", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const r = await voidMockQuestion(getServiceClient(), caller, String(req.params.id));
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-bank] void failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
