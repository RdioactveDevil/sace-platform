// GAMSAT auto-generation endpoints (lib/gamsat-autogen.ts): a student's
// background top-up, its progress for the waiting screen, and the admin's
// seeding of the practice banks.

import { Router } from "express";
import { waitUntil } from "@vercel/functions";
import { requireUser, getServiceClient } from "../lib/auth";
import { logger } from "../lib/logger";
import { topUp, topUpStatus } from "../lib/gamsat-autogen";
import { startSeedJob, stopSeedJob, seedJobStatus, seedChainStep, claimSeedStep } from "../lib/gamsat-seed-jobs";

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

// Seeding runs on the server: start or stop a subject's job, read its status,
// and the chain's own "continue" call (made by the server, authorised with the
// service key). Each step runs one batch and hands on to the next, so the
// admin's browser tab can be closed.

// POST /api/admin/gamsat/seed { curriculumId, action: "start" | "stop" } — admins only.
router.post("/admin/gamsat/seed", async (req, res) => {
  const caller = await requireUser(req, res);
  if (!caller) return;
  try {
    if (req.body?.action === "stop") {
      const r = await stopSeedJob(caller.admin, caller, req.body);
      res.status(r.status).json(r.body);
      return;
    }
    const r = await startSeedJob(caller.admin, caller, req.body, Date.now());
    res.status(r.status).json({ started: r.body.started, error: r.body.error });
    if (r.status === 200) {
      // The first batch starts now; the database's every-minute tick starts the rest.
      const curriculumId = String(req.body?.curriculumId);
      const token = String(r.body.token);
      waitUntil((async () => {
        if (await claimSeedStep(caller.admin, { curriculumId, token }, Date.now())) await seedChainStep(caller.admin, curriculumId, token, Date.now(), {});
      })().catch((err) => logger.error({ err: (err as Error).message }, "[gamsat-autogen] seed step failed")));
    }
  } catch (err) {
    logger.error({ err }, "[gamsat-autogen] seed failed");
    if (!res.headersSent) res.status(500).json({ error: (err as Error).message });
  }
});

// GET /api/admin/gamsat/seed?curriculumId= — where seeding stands (admins only).
router.get("/admin/gamsat/seed", async (req, res) => {
  const caller = await requireUser(req, res);
  if (!caller) return;
  try {
    const r = await seedJobStatus(caller.admin, caller, String(req.query.curriculumId || ""), Date.now());
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[gamsat-autogen] seed status failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// POST /api/admin/gamsat/seed/continue { curriculumId, token } — called every minute by the database
// (pg_cron, migration 20261202000006) for each running job. The job's token (random, kept on the
// server, replaced on every start) is the only pass; no key is sent.
router.post("/admin/gamsat/seed/continue", async (req, res) => {
  try {
    const db = getServiceClient();
    // Only the current token of a running job, and only when no other batch holds it.
    if (!(await claimSeedStep(db, req.body, Date.now()))) { res.status(409).json({ error: "No step to run" }); return; }
    const curriculumId = String(req.body.curriculumId);
    res.status(202).json({ accepted: true });
    waitUntil(seedChainStep(db, curriculumId, String(req.body.token), Date.now(), {})
      .catch((err) => logger.error({ err: (err as Error).message }, "[gamsat-autogen] seed step failed")));
  } catch (err) {
    logger.error({ err }, "[gamsat-autogen] seed continue failed");
    if (!res.headersSent) res.status(500).json({ error: "Seed step failed" });
  }
});

export default router;
