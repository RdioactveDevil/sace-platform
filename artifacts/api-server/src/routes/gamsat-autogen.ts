// GAMSAT auto-generation endpoints (lib/gamsat-autogen.ts): a student's
// background top-up, its progress for the waiting screen, and the admin's
// seeding of the practice banks.

import { Router, type Request } from "express";
import { waitUntil } from "@vercel/functions";
import { requireUser } from "../lib/auth";
import { logger } from "../lib/logger";
import { topUp, topUpStatus } from "../lib/gamsat-autogen";
import { startSeedJob, stopSeedJob, seedJobStatus, seedChainStep } from "../lib/gamsat-seed-jobs";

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

/** Hand a job on to its next step: call this server again, without waiting for the step to run. */
function nextStep(req: Request, curriculumId: string) {
  const base = `${String(req.headers["x-forwarded-proto"] || "https").split(",")[0]}://${req.headers.host}`;
  const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  return async (token: string) => {
    try {
      // The continue route replies at once and runs its step after replying, so a short wait is enough to hand on.
      await fetch(`${base}/api/admin/gamsat/seed/continue`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ curriculumId, token }), signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      logger.warn({ err: (err as Error).message, curriculumId }, "[gamsat-autogen] handing on to the next seed step failed");
    }
  };
}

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
      const curriculumId = String(req.body?.curriculumId);
      waitUntil(seedChainStep(caller.admin, curriculumId, String(r.body.token), Date.now(), { next: nextStep(req, curriculumId) }));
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

// POST /api/admin/gamsat/seed/continue { curriculumId, token } — the chain's next step (server only).
router.post("/admin/gamsat/seed/continue", async (req, res) => {
  const caller = await requireUser(req, res);
  if (!caller) return;
  if (caller.userId !== "service") { res.status(403).json({ error: "Server only" }); return; }
  const curriculumId = String(req.body?.curriculumId || "");
  res.status(202).json({ accepted: true });
  waitUntil(seedChainStep(caller.admin, curriculumId, String(req.body?.token || ""), Date.now(), { next: nextStep(req, curriculumId) })
    .catch((err) => logger.error({ err: (err as Error).message }, "[gamsat-autogen] seed step failed")));
});

export default router;
