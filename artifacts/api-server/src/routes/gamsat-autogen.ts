// GAMSAT auto-generation endpoints (lib/gamsat-autogen.ts): a student's
// background top-up, its progress for the waiting screen, and the admin's
// seeding of the practice banks.

import { Router } from "express";
import { requireUser } from "../lib/auth";
import { logger } from "../lib/logger";
import { topUp, topUpStatus, seedStep } from "../lib/gamsat-autogen";

const router = Router();

// POST /api/gamsat/topup { subject, topicCode, reason } — runs up to ~2 minutes; the app doesn't wait on it.
router.post("/gamsat/topup", async (req, res) => {
  const caller = await requireUser(req, res);
  if (!caller) return;
  try {
    const r = await topUp(caller.admin, caller, req.body, Date.now());
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-autogen] top-up failed");
    res.status(200).json({ status: "failed" });
  }
});

// GET /api/gamsat/topup/status?subject=&topicCode=&since=<ms>
router.get("/gamsat/topup/status", async (req, res) => {
  const caller = await requireUser(req, res);
  if (!caller) return;
  try {
    const since = Number(req.query.since) || Date.now() - 10 * 60_000;
    const r = await topUpStatus(caller.admin, caller, String(req.query.subject || ""), String(req.query.topicCode || ""), since, Date.now());
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-autogen] status failed");
    res.status(500).json({ error: "Couldn't check on new questions" });
  }
});

// POST /api/admin/gamsat/seed { curriculumId } — admins only; one batch per call.
router.post("/admin/gamsat/seed", async (req, res) => {
  const caller = await requireUser(req, res);
  if (!caller) return;
  try {
    const r = await seedStep(caller.admin, caller, req.body, Date.now());
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-autogen] seed failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
