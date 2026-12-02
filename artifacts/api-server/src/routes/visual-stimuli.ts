// Admin endpoints for the GAMSAT visual finder (Admin → a GAMSAT subject →
// Visual finder). Search screens public-domain candidates; Use turns one into
// a unit in the review queue. The admin screen runs "Find 10" as one search
// followed by one Use per image, so no single request outlasts the function
// time limit.

import { Router } from "express";
import { createClient } from "@supabase/supabase-js";
import { requireGamsatReviewer } from "../lib/auth";
import { gamsatGate } from "../lib/gamsat-access";
import { logger } from "../lib/logger";
import { searchCandidates, type VisualKind } from "../lib/stimulus-sources";
import { screenCandidate, useCandidate, parseCandidate, resolveTarget, type ScreenVerdict } from "../lib/visual-stimulus";

const router = Router();
const SUPABASE_URL = "https://pslpxawrfpcuwnupdfbs.supabase.co";
const KINDS: VisualKind[] = ["cartoon", "poster", "artwork", "photo"];
const SCREEN_CONCURRENCY = 6;

const admin = () => createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY!, { auth: { persistSession: false } });

/** Run `fn` over `items` with at most `n` at a time, keeping order. */
async function mapLimit<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

// POST /api/admin/visual-stimuli/search { kind, theme?, limit? (1–30) }
router.post("/admin/visual-stimuli/search", async (req, res) => {
  if (!(await requireGamsatReviewer(req, res))) return;
  const kind = req.body?.kind as VisualKind;
  if (!KINDS.includes(kind)) { res.status(400).json({ error: "kind must be cartoon, poster, artwork or photo" }); return; }
  const theme = typeof req.body?.theme === "string" ? req.body.theme.slice(0, 80) : "";
  const limit = Math.min(30, Math.max(1, Number(req.body?.limit) || 12));
  try {
    const db = admin();
    const found = await searchCandidates(kind, theme, limit);
    const { data: used } = await db.from("passages").select("source_url").in("source_url", found.map((c) => c.sourceUrl));
    const { data: usedInMocks } = await db.from("mock_passages").select("source_url").in("source_url", found.map((c) => c.sourceUrl));
    const usedSet = new Set([...(used || []), ...(usedInMocks || [])].map((r: { source_url: string }) => r.source_url));
    const fresh = found.filter((c) => !usedSet.has(c.sourceUrl));
    const screened = await mapLimit(fresh, SCREEN_CONCURRENCY, async (c) => {
      try { return { ...c, verdict: await screenCandidate(c) }; }
      catch (err) { return { ...c, verdict: { pass: false, reason: `screening failed (${(err as Error).message})`, alt_text: "" } }; }
    });
    res.json({
      candidates: screened.filter((c) => c.verdict.pass),
      skipped: [
        ...found.filter((c) => usedSet.has(c.sourceUrl)).map((c) => ({ sourceUrl: c.sourceUrl, title: c.title, reason: "already used" })),
        ...screened.filter((c) => !c.verdict.pass).map((c) => ({ sourceUrl: c.sourceUrl, title: c.title, reason: c.verdict.reason })),
      ],
    });
  } catch (err) {
    logger.error({ err }, "[visual-stimuli] search failed");
    res.status(502).json({ error: "Search failed", detail: (err as Error).message });
  }
});

// POST /api/admin/visual-stimuli/use { candidate, verdict, curriculumId, subtopicId }
router.post("/admin/visual-stimuli/use", async (req, res) => {
  const caller = await requireGamsatReviewer(req, res);
  if (!caller) return;
  const candidate = parseCandidate(req.body?.candidate);
  const v = req.body?.verdict as Partial<ScreenVerdict> | undefined;
  if (!candidate) { res.status(400).json({ error: "Not a usable image from a supported collection" }); return; }
  if (!v || v.pass !== true || typeof v.alt_text !== "string") { res.status(400).json({ error: "The image has not passed screening" }); return; }
  const verdict: ScreenVerdict = { pass: true, reason: String(v.reason || "").slice(0, 300), alt_text: v.alt_text.slice(0, 1000) };
  const db = admin();
  if (!(await gamsatGate(caller, db, { curriculumId: String(req.body?.curriculumId || "") }))) { res.status(403).json({ error: "Forbidden: GAMSAT subjects only" }); return; }
  const target = await resolveTarget(db, String(req.body?.curriculumId || ""), String(req.body?.subtopicId || ""));
  if (!target) { res.status(400).json({ error: "Choose a subtopic of this subject" }); return; }
  try {
    res.json(await useCandidate(db, candidate, verdict, target));
  } catch (err) {
    logger.error({ err }, "[visual-stimuli] use failed");
    res.status(500).json({ ok: false, reason: (err as Error).message });
  }
});

export default router;
