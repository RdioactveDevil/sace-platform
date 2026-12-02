import { Router, type Request, type Response } from "express";
import PDFDocument from "pdfkit";
import { logger } from "../lib/logger";
import { getSupabaseService, loadWritingAttemptForViewer } from "../lib/writing-auth";
import { requireUser } from "../lib/auth";
import { pickTheme } from "../lib/writing-themes";
import { blockAwaitingParent, loadStudentContext } from "../lib/parent-consent";
import { savePracticeEssay } from "../lib/gamsat-practice-essays";
import { YEAR_RANGES, callClaude, extractJson, contentToPlainText, isSubstantiallyEmpty, EMPTY_SUBMISSION_RESPONSE, isGamsat, markEssay } from "../lib/essay-marking";

const router = Router();

function escapePdfText(s: string): string {
  return s.replace(/\r\n/g, "\n").replace(/\t/g, "  ");
}

// POST /api/writing/prompt
router.post("/writing/prompt", async (req, res) => {
  const caller = await requireUser(req, res);
  if (!caller) return;
  if (blockAwaitingParent(await loadStudentContext(caller), res)) return;
  const { subject, essayType } = req.body || {};
  if (!subject || !essayType) {
    res.status(400).json({ error: "subject and essayType required" });
    return;
  }

  // GAMSAT: a reviewed theme from the bank when there is one.
  if (isGamsat(essayType)) {
    try {
      const picked = await pickTheme(caller.admin, essayType === "gamsat_reflective" ? "B" : "A", caller.userId);
      if (picked) { res.json({ prompt: picked.prompt, reviewed: true, themeId: picked.id }); return; }
    } catch (err) {
      logger.warn({ err }, "Theme bank unavailable; generating a practice theme");
    }
  }

  const yearRange = YEAR_RANGES[subject] || "secondary school";
  let rawText: string;

  try {
    if (isGamsat(essayType)) {
      const taskB = essayType === "gamsat_reflective";
      const system = [
        `You are generating a GAMSAT Section 2 ${taskB ? "Task B (reflective/creative)" : "Task A (argumentative/socio-cultural)"} stimulus for an adult sitting the graduate medical admissions test.`,
        "The stimulus is a set of FOUR short quotations that all explore a single common theme, exactly like the real GAMSAT.",
        taskB
          ? "Choose a personal, emotional or social theme (e.g. memory, fear, belonging, change)."
          : "Choose a socio-cultural or ideas-based theme (e.g. power, progress, freedom, truth).",
        "Return ONLY a valid JSON object with a single key:",
        "  prompt: string — a one-line theme label, then the four quotations each on its own line prefixed with a dash and followed by an attribution. Finish with a one-line instruction to write a considered piece in response to the theme.",
        "No markdown, no commentary outside the JSON.",
      ].join("\n");
      rawText = await callClaude(system, `Generate a GAMSAT Section 2 ${taskB ? "Task B" : "Task A"} quotation stimulus.`);
    } else if (essayType === "narrative") {
      const system = [
        `You are generating creative writing prompts for ${yearRange} students.`,
        "Return ONLY a valid JSON object with these keys:",
        "  prompt: string (2–4 sentences setting a compelling scenario for a narrative essay)",
        "  imageQuery: string (optional — a short evocative phrase suitable for Unsplash, e.g. 'misty forest path at dawn'; include this key roughly 60% of the time, omit entirely the other 40%)",
        "No markdown, no commentary outside the JSON.",
      ].join("\n");
      rawText = await callClaude(system, "Generate a narrative writing prompt.");
    } else {
      const system = [
        `You are generating persuasive writing prompts for ${yearRange} students.`,
        "Return ONLY a valid JSON object with a single key:",
        "  prompt: string (1–2 sentences stating a clear, debatable position for the student to argue for or against)",
        "No markdown, no commentary outside the JSON.",
      ].join("\n");
      rawText = await callClaude(system, "Generate a persuasive writing prompt.");
    }
  } catch (err) {
    logger.error({ err }, "Failed to generate writing prompt");
    const detail = err instanceof Error ? err.message : "unknown error";
    res.status(502).json({ error: "Failed to reach Claude API", detail: detail.slice(0, 400) });
    return;
  }

  const parsed = extractJson(rawText) as { prompt?: string; imageQuery?: string } | null;
  if (!parsed?.prompt) {
    res.status(500).json({
      error: "Could not parse prompt from AI response",
      detail: rawText ? rawText.slice(0, 200) : "(empty)",
    });
    return;
  }

  let imageUrl: string | undefined;
  const unsplashKey = process.env.UNSPLASH_ACCESS_KEY;
  if (essayType === "narrative" && parsed.imageQuery && unsplashKey) {
    try {
      const query = encodeURIComponent(parsed.imageQuery);
      const imgRes = await fetch(`https://api.unsplash.com/photos/random?query=${query}&orientation=landscape`, {
        headers: { Authorization: `Client-ID ${unsplashKey}` },
      });
      if (imgRes.ok) {
        const imgData = (await imgRes.json()) as { urls?: { regular?: string } };
        imageUrl = imgData?.urls?.regular;
      }
    } catch {
      /* image optional */
    }
  }

  // A generated GAMSAT theme hasn't been reviewed: its quotations may not be genuine.
  res.json({ prompt: parsed.prompt, imageUrl, ...(isGamsat(essayType) ? { reviewed: false } : {}) });
});

// POST /api/writing/feedback
router.post("/writing/feedback", async (req, res) => {
  const caller = await requireUser(req, res);
  if (!caller) return;
  if (blockAwaitingParent(await loadStudentContext(caller), res)) return;
  const { subject, essayType, mode, prompt, imageUrl, content } = req.body || {};
  if (!subject || !essayType || !prompt || content == null) {
    res.status(400).json({ error: "subject, essayType, prompt, content required" });
    return;
  }

  const modeStr = typeof mode === "string" ? mode : "full_essay";
  if (isSubstantiallyEmpty(content, modeStr)) {
    res.json(EMPTY_SUBMISSION_RESPONSE);
    return;
  }

  try {
    if (!isGamsat(essayType)) {
      res.json(await markEssay({ essayType, subject, prompt, content, mode: modeStr, imageUrl }));
      return;
    }
    // GAMSAT practice: ask for a band too, and keep the essay for the feedback page.
    const input = { essayType, subject, prompt, content, mode: modeStr, imageUrl };
    const feedback = await markEssay(input, { band: "optional" });
    let saved: { saved: boolean; attemptId?: string } = { saved: false };
    try {
      const attemptId = await savePracticeEssay(caller.admin, caller.userId, input, feedback);
      if (attemptId) saved = { saved: true, attemptId };
    } catch (err) {
      logger.error({ err }, "Failed to save a GAMSAT practice essay");
    }
    res.json({ ...feedback, ...saved });
  } catch (err) {
    const message = (err as Error).message || "";
    if (/parse/i.test(message)) {
      res.status(500).json({ error: "Could not parse feedback from AI response" });
    } else {
      logger.error({ err }, "Failed to generate writing feedback");
      res.status(500).json({ error: "Failed to reach Claude API" });
    }
  }
});

async function requireBearer(req: Request, res: Response): Promise<string | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Unauthorized" });
    return null;
  }
  return authHeader.slice(7);
}

// POST /api/writing/report-pdf — stream PDF (no storage); owner, assigned tutor, or admin
router.post("/writing/report-pdf", async (req: Request, res: Response) => {
  try {
    const jwt = await requireBearer(req, res);
    if (!jwt) return;

    const { attemptId, studentDisplayName } = req.body as { attemptId?: string; studentDisplayName?: string };
    if (!attemptId || typeof attemptId !== "string") {
      res.status(400).json({ error: "attemptId required" });
      return;
    }

    const admin = getSupabaseService();
    const access = await loadWritingAttemptForViewer(admin, jwt, attemptId);
    if (!access) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    const { row } = access;
    const nameFromProfile =
      typeof studentDisplayName === "string" && studentDisplayName.trim()
        ? studentDisplayName.trim()
        : (await (async () => {
            const { data: p } = await admin
              .from("profiles")
              .select("display_name")
              .eq("id", row.user_id)
              .maybeSingle<{ display_name: string | null }>();
            return p?.display_name?.trim() || "Student";
          })());

    const feedback = row.feedback as Record<string, unknown> | null | undefined;
    const contentText = escapePdfText(contentToPlainText(row.content, row.mode));

    const generatedAt = new Date().toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" });

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="gradefarm-writing-report-${attemptId.slice(0, 8)}.pdf"`);

    const doc = new PDFDocument({ margin: 50, size: "A4" });
    doc.pipe(res);

    doc.fontSize(18).text("GradeFarm — Writing report", { underline: true });
    doc.moveDown(0.5);
    doc.fontSize(10).fillColor("#444");
    doc.text(`Student: ${nameFromProfile}`);
    doc.text(`Report generated by: GradeFarm (Powered by Titanium Tutoring)`);
    doc.text(`Date: ${generatedAt}`);
    doc.text(`Subject band: ${row.subject} · ${row.essay_type} · ${row.mode.replace(/_/g, " ")}`);
    doc.fillColor("#000");
    doc.moveDown();

    doc.fontSize(12).text("Prompt", { underline: true });
    doc.fontSize(10).text(escapePdfText(row.prompt), { align: "left" });
    doc.moveDown();

    if (row.image_url) {
      doc.fontSize(10).fillColor("#666").text(`Image prompt URL: ${row.image_url}`);
      doc.fillColor("#000");
      doc.moveDown(0.5);
    }

    doc.fontSize(12).text("Student submission", { underline: true });
    doc.fontSize(10).text(contentText || "(empty)", { align: "left" });
    doc.moveDown();

    if (feedback && typeof feedback === "object") {
      doc.fontSize(12).text("Assessment & feedback", { underline: true });
      doc.moveDown(0.3);

      if (typeof feedback.overallScore === "number") {
        doc.fontSize(11).text(`Overall score (1–10): ${feedback.overallScore}`, { continued: false });
        doc.moveDown(0.3);
      }
      if (Array.isArray(feedback.criteriaScores) && feedback.criteriaScores.length > 0) {
        doc.fontSize(11).text("Criterion scores:");
        for (const c of feedback.criteriaScores as { name?: string; score?: number; comment?: string }[]) {
          if (typeof c?.name === "string") {
            doc.fontSize(10).text(` • ${c.name}${typeof c.score === "number" ? ` — ${c.score}/10` : ""}`);
            if (typeof c.comment === "string") doc.fontSize(9).fillColor("#333").text(`   ${c.comment}`);
            doc.fillColor("#000");
          }
        }
        doc.moveDown(0.5);
      }
      if (typeof feedback.overallImpression === "string") {
        doc.fontSize(11).text("Overall impression");
        doc.fontSize(10).text(escapePdfText(feedback.overallImpression));
        doc.moveDown(0.5);
      }
      if (Array.isArray(feedback.annotations) && feedback.annotations.length > 0) {
        doc.fontSize(11).text("Specific feedback");
        for (const a of feedback.annotations as { aspect?: string; comment?: string; quote?: string }[]) {
          if (typeof a?.aspect === "string") {
            doc.fontSize(10).text(a.aspect, { underline: false });
            if (typeof a.quote === "string") doc.fontSize(9).fillColor("#555").text(`  “${escapePdfText(a.quote)}”`);
            if (typeof a.comment === "string") doc.fontSize(10).fillColor("#000").text(escapePdfText(a.comment));
          }
        }
        doc.moveDown(0.5);
      }
      if (Array.isArray(feedback.improvements) && feedback.improvements.length > 0) {
        doc.fontSize(11).text("What to improve next time");
        for (const imp of feedback.improvements) {
          if (typeof imp === "string") doc.fontSize(10).text(` • ${escapePdfText(imp)}`);
        }
      }
      if (feedback.emptySubmission === true) {
        doc.moveDown(0.5);
        doc.fontSize(9).fillColor("#92400e").text("Note: No substantive text was submitted; scores reflect that.");
        doc.fillColor("#000");
      }
    } else {
      doc.fontSize(10).fillColor("#666").text("No feedback recorded for this attempt yet.");
      doc.fillColor("#000");
    }

    doc.end();
  } catch (err) {
    logger.error({ err }, "writing report-pdf failed");
    if (!res.headersSent) res.status(500).json({ error: "Failed to generate PDF" });
  }
});

export default router;
