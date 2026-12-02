// Section 2 theme bank endpoints (admins and GAMSAT reviewers): generate a
// draft theme (quotes checked on Wikiquote), list themes, edit and approve.

import { Router } from "express";
import { requireGamsatReviewer, getServiceClient } from "../lib/auth";
import { generateTheme, reviewTheme, type Task } from "../lib/writing-themes";
import { logger } from "../lib/logger";

const router = Router();

// POST /api/admin/writing-themes/generate { task: 'A' | 'B' }
router.post("/admin/writing-themes/generate", async (req, res) => {
  if (!(await requireGamsatReviewer(req, res))) return;
  const task = req.body?.task as Task;
  if (task !== "A" && task !== "B") { res.status(400).json({ error: "task must be A or B" }); return; }
  try {
    const t = await generateTheme(task);
    if (!t) { res.status(502).json({ error: "Couldn't get a usable theme this time. Try again." }); return; }
    const { data, error } = await getServiceClient().from("writing_themes").insert({ task, theme: t.theme, quotes: t.quotes }).select("*").single();
    if (error) throw new Error(error.message);
    res.json(data);
  } catch (err) {
    logger.error({ err }, "[writing-themes] generate failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// GET /api/admin/writing-themes?status=draft|approved|rejected
router.get("/admin/writing-themes", async (req, res) => {
  if (!(await requireGamsatReviewer(req, res))) return;
  try {
    let q = getServiceClient().from("writing_themes").select("*").order("created_at", { ascending: false });
    const status = String(req.query.status || "");
    if (["draft", "approved", "rejected"].includes(status)) q = q.eq("status", status);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    res.json({ themes: data || [] });
  } catch (err) {
    logger.error({ err }, "[writing-themes] list failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

// PATCH /api/admin/writing-themes/:id { quotes?, status? }
router.patch("/admin/writing-themes/:id", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  try {
    const r = await reviewTheme(getServiceClient(), req.params.id, req.body, caller.userId);
    res.status(r.status).json(r.body);
  } catch (err) {
    logger.error({ err }, "[writing-themes] review failed");
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
