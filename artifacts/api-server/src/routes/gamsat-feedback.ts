// The GAMSAT feedback page: one summary of a student's estimates, weakest
// skills, mocks and essays (lib/gamsat-feedback.ts), for the student, their
// tutors or an admin; and the student's own target score.

import { Router } from "express";
import { requireUser } from "../lib/auth";
import { logger } from "../lib/logger";
import { gamsatFeedback, setTarget, practiceSet, comebackSet } from "../lib/gamsat-feedback";

const router = Router();

// GET /api/gamsat/feedback?student=<id> — defaults to the caller.
router.get("/gamsat/feedback", async (req, res) => {
  const caller = await requireUser(req, res);
  if (!caller) return;
  try {
    const student = typeof req.query.student === "string" && req.query.student ? req.query.student : caller.userId;
    const r = await gamsatFeedback(caller.admin, caller, student, Date.now());
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-feedback] load failed");
    res.status(500).json({ error: "Couldn't load your GAMSAT feedback" });
  }
});

// PUT /api/gamsat/feedback/target { target } — the caller's own.
router.put("/gamsat/feedback/target", async (req, res) => {
  const caller = await requireUser(req, res);
  if (!caller) return;
  try {
    const r = await setTarget(caller.admin, caller, req.body);
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-feedback] set target failed");
    res.status(500).json({ error: "Couldn't save your target" });
  }
});

// GET /api/gamsat/feedback/practice?skill=<id> — question ids for the caller to practise that skill.
router.get("/gamsat/feedback/practice", async (req, res) => {
  const caller = await requireUser(req, res);
  if (!caller) return;
  try {
    res.json(await practiceSet(caller.admin, caller.userId, String(req.query.skill || ""), Date.now()));
  } catch (err) {
    logger.error({ err }, "[gamsat-feedback] practice set failed");
    res.status(500).json({ error: "Couldn't find questions for that skill" });
  }
});

// POST /api/gamsat/comeback { missed: [question ids] } — one whole set on the skill the caller missed most.
router.post("/gamsat/comeback", async (req, res) => {
  const caller = await requireUser(req, res);
  if (!caller) return;
  try {
    const missed = Array.isArray(req.body?.missed) ? (req.body.missed as unknown[]).map(String).slice(0, 12) : [];
    res.json(await comebackSet(caller.admin, caller.userId, missed, Date.now()));
  } catch (err) {
    logger.error({ err }, "[gamsat-feedback] comeback failed");
    res.status(500).json({ error: "Couldn't find a comeback set" });
  }
});

export default router;
