// Student mock endpoints: list mocks, start or resume a sitting, save answers
// and essays, submit a section, end the break. The server's clock decides
// everything (lib/mock-sitting.ts); results come in with mock scoring.

import { Router, type Request, type Response } from "express";
import { requireUser } from "../lib/auth";
import { logger } from "../lib/logger";
import { listMocksFor, startMockSitting, saveAnswers, saveEssays, submitCurrent, endMockBreak } from "../lib/mock-sitting";
import { mockResult } from "../lib/mock-scoring";

const router = Router();

/** Run a handler with the caller and the service client, sending its result. */
function handle(name: string, fn: (req: Request, caller: NonNullable<Awaited<ReturnType<typeof requireUser>>>) => Promise<{ status: number; body: unknown }>) {
  return async (req: Request, res: Response) => {
    const caller = await requireUser(req, res);
    if (!caller) return;
    try {
      const r = await fn(req, caller);
      res.status(r.status).json(r.body);
    } catch (err) {
      logger.error({ err }, `[mocks] ${name} failed`);
      res.status(500).json({ error: (err as Error).message });
    }
  };
}

router.get("/mocks", handle("list", async (_req, c) => ({ status: 200, body: { ...(await listMocksFor(c.admin, c, Date.now())), serverNow: Date.now() } })));
router.post("/mocks/:paperId/sittings/:sitting/start", handle("start", (req, c) => startMockSitting(c.admin, c, String(req.params.paperId), String(req.params.sitting), req.body, Date.now())));
router.put("/mocks/attempts/:id/answers", handle("save answers", (req, c) => saveAnswers(c.admin, c, String(req.params.id), req.body, Date.now())));
router.put("/mocks/attempts/:id/essays", handle("save essays", (req, c) => saveEssays(c.admin, c, String(req.params.id), req.body, Date.now())));
router.post("/mocks/attempts/:id/submit-section", handle("submit", (req, c) => submitCurrent(c.admin, c, String(req.params.id), Date.now())));
router.post("/mocks/attempts/:id/end-break", handle("end break", (req, c) => endMockBreak(c.admin, c, String(req.params.id), Date.now())));

router.get("/mocks/attempts/:id/result", handle("result", (req, c) => mockResult(c.admin, c, String(req.params.id), Date.now())));

export default router;
