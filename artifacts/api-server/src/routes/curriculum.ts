import { Router } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@supabase/supabase-js";
import { CLAUDE_MODEL, CLAUDE_THINKING } from "../lib/anthropic-model";
import { logger } from "../lib/logger";
import { expandCurriculumRenameSources } from "../lib/subject-aliases";
import { normalizeMathText } from "../lib/normalize-math";
import { extractJsonArray } from "../lib/json-latex";
import { filterVerifiedQuestions } from "../lib/verify-question";
import { fetchExemplarContext, exemplarSystemLines } from "../lib/curriculum-exemplars";
import { latexPromptRule } from "../lib/math-prompt";
import { generatePassageSets, insertPassageSets, topicQuestionStyle, QUESTIONS_PER_PASSAGE } from "../lib/passages";
import { isGamsatStyle } from "../lib/gamsat-units";
import { generateGamsatToDrafts, skipOnGamsatSubject } from "../lib/gamsat-generate";
import { requireAdmin } from "../lib/auth";
import { scopeForSubtopic, scopePromptLines, filterInScope } from "../lib/course-scope";
import { attachChemFigures, chemPromptLines, isChemSubject } from "../lib/chem-figures";

const router = Router();
const SUPABASE_URL = "https://pslpxawrfpcuwnupdfbs.supabase.co";

function getAdmin() {
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!key) throw new Error("No SUPABASE_SERVICE_KEY configured");
  return createClient(SUPABASE_URL, key, { auth: { persistSession: false } });
}

// Curriculum documents are uploaded by the browser to the admin-uploads bucket
// and referenced by path: sending the PDF inline as base64 trips Vercel's
// 4.5 MB request-body limit (413 FUNCTION_PAYLOAD_TOO_LARGE) on anything but a
// small file. Downloads the PDF as base64 and deletes the temporary upload.
const CURRICULUM_DOC_PREFIX = "curriculum-docs/";

export async function loadCurriculumDoc(storagePath: unknown): Promise<{ base64?: string; error?: string }> {
  if (typeof storagePath !== "string" || !storagePath.startsWith(CURRICULUM_DOC_PREFIX) || storagePath.includes("..")) {
    return { error: "Invalid document path" };
  }
  const admin = getAdmin();
  const { data: blob, error } = await admin.storage.from("admin-uploads").download(storagePath);
  if (error || !blob) return { error: `Failed to download document from storage${error?.message ? `: ${error.message}` : ""}` };
  const base64 = Buffer.from(await blob.arrayBuffer()).toString("base64");
  admin.storage.from("admin-uploads").remove([storagePath]).catch(() => {});
  return { base64 };
}

function extractJson(text: string): unknown {
  try { return JSON.parse(text); } catch {}
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}

function conceptTag(subject: string, topic: string, subtopic: string): string {
  return `${subject}|${topic}|${subtopic || topic}`.toLowerCase();
}

/** Split a list into chunks so `.in(...)` filters stay well under URL-length limits. */
function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Rename `user_subscriptions.subject_name` from any of `oldSubjects` to `newSubject`
 * without tripping the `unique (user_id, subject_name, stage)` constraint.
 *
 * A blanket UPDATE would fail when a user already has a row at the target name + stage —
 * which happens routinely here because alias expansion renames several source spellings
 * to the same target (e.g. "Stage 1 Chemistry (Stage 1)" and "Chemistry (Stage 1) Stage 1"
 * both collapse to "Chemistry (Stage 1)"), or when the user was already subscribed under
 * the new name. For each affected row we update in place when the target is free, otherwise
 * we drop the now-redundant old row, carrying its `active` flag onto the surviving one.
 */
async function renameUserSubscriptionsSafely(
  admin: SupabaseClient,
  oldSubjects: string[],
  newSubject: string,
): Promise<void> {
  const rows: { id: string; user_id: string; stage: string; active: boolean | null; stripe_subscription_id: string | null }[] = [];
  for (const grp of chunk(oldSubjects, 50)) {
    const { data, error } = await admin
      .from("user_subscriptions")
      .select("id, user_id, stage, active, stripe_subscription_id")
      .in("subject_name", grp);
    if (error) throw new Error(error.message);
    if (data?.length) rows.push(...(data as typeof rows));
  }
  if (!rows.length) return;

  for (const row of rows) {
    const { data: existing, error: exErr } = await admin
      .from("user_subscriptions")
      .select("id, active, stripe_subscription_id")
      .eq("user_id", row.user_id)
      .eq("subject_name", newSubject)
      .eq("stage", row.stage)
      .maybeSingle();
    if (exErr) throw new Error(exErr.message);

    if (!existing) {
      const { error: upErr } = await admin
        .from("user_subscriptions")
        .update({ subject_name: newSubject })
        .eq("id", row.id);
      if (upErr) throw new Error(upErr.message);
      continue;
    }

    // A live paid row (linked to a Stripe subscription) wins over an unpaid
    // duplicate: drop the duplicate and move the paid row onto the new name.
    if (row.stripe_subscription_id && !existing.stripe_subscription_id && (row.active || !existing.active)) {
      const { error: dropErr } = await admin.from("user_subscriptions").delete().eq("id", existing.id);
      if (dropErr) throw new Error(dropErr.message);
      const { error: mvErr } = await admin
        .from("user_subscriptions")
        .update({ subject_name: newSubject })
        .eq("id", row.id);
      if (mvErr) throw new Error(mvErr.message);
      continue;
    }

    // Target already exists → keep it (preserving an active flag from either side) and drop the duplicate.
    if (row.active && !existing.active) {
      const { error: actErr } = await admin
        .from("user_subscriptions")
        .update({ active: true })
        .eq("id", existing.id);
      if (actErr) throw new Error(actErr.message);
    }
    const { error: delErr } = await admin.from("user_subscriptions").delete().eq("id", row.id);
    if (delErr) throw new Error(delErr.message);
  }
}

/**
 * Rename every `subject` string in `sources` to `newSubject` across all tables
 * that store subject strings — set-based, so the work is bounded by the number
 * of distinct (topic, subtopic) pairs rather than the number of rows or alias
 * spellings. The old implementation looped one cascade per alias spelling
 * (36–45 of them) and updated questions ONE ROW AT A TIME, which blew past the
 * serverless time limit on any real bank and left renames hanging forever.
 */
async function cascadeSubjectRename(
  admin: SupabaseClient,
  sources: string[],
  newSubject: string,
): Promise<void> {
  const srcs = [...new Set(sources)].filter((s) => s && s !== newSubject);
  if (!srcs.length || !newSubject) return;

  // questions / question_variants: concept_tag depends on each row's
  // topic+subtopic, so collect the distinct pairs present, then issue one
  // set-based UPDATE per pair (typically tens, never thousands).
  for (const table of ["questions", "question_variants"] as const) {
    const pairs = new Map<string, { topic: string | null; subtopic: string | null }>();
    const present = new Set<string>();
    const page = 1000;
    for (const grp of chunk(srcs, 50)) {
      for (let from = 0; ; from += page) {
        const { data: rows, error } = await admin
          .from(table)
          .select("subject, topic, subtopic")
          .in("subject", grp)
          .range(from, from + page - 1);
        if (error) throw new Error(error.message);
        if (!rows?.length) break;
        for (const r of rows as { subject: string; topic: string | null; subtopic: string | null }[]) {
          present.add(r.subject);
          pairs.set(`${r.topic ?? "\u0000"}|${r.subtopic ?? "\u0000"}`, { topic: r.topic, subtopic: r.subtopic });
        }
        if (rows.length < page) break;
      }
    }
    const presentList = [...present];
    for (const { topic, subtopic } of pairs.values()) {
      const ct = conceptTag(newSubject, topic as string, subtopic as string);
      let q = admin.from(table).update({ subject: newSubject, concept_tag: ct }).in("subject", presentList);
      q = topic === null ? q.is("topic", null) : q.eq("topic", topic);
      q = subtopic === null ? q.is("subtopic", null) : q.eq("subtopic", subtopic);
      const { error: uErr } = await q;
      if (uErr) throw new Error(uErr.message);
    }
  }

  // Tables where the rename is a plain column swap: one UPDATE per chunk of spellings.
  // curriculum_resource_exemplars: question generation finds its exemplar packs
  // by subject name, so a rename that missed them cut generation off from them.
  // exam_paper_batches: past-paper loads file their questions under it.
  for (const table of [
    "draft_questions", "sessions", "study_plan_items", "assignments", "tutor_classes",
    "curriculum_resource_exemplars", "exam_paper_batches",
  ] as const) {
    for (const grp of chunk(srcs, 50)) {
      const { error } = await admin.from(table).update({ subject: newSubject }).in("subject", grp);
      if (error) throw new Error(error.message);
    }
  }

  await renameUserSubscriptionsSafely(admin, srcs, newSubject);
}

async function cascadeCurriculumSubjectRename(
  admin: SupabaseClient,
  oldName: string,
  newName: string,
  oldLevelLabel = "",
): Promise<void> {
  if (!oldName || !newName) return;
  await cascadeSubjectRename(admin, expandCurriculumRenameSources(oldName, oldLevelLabel), newName);
}

// POST /api/admin/curriculum-plan
// Body: { subjectDescription: string, cohortLevel?: string, docStoragePath?: string, sourceText?: string }
//   docStoragePath — a PDF the browser uploaded to admin-uploads/curriculum-docs/
//   sourceText     — the contents of an uploaded .txt document
// Returns: { topics: [{ name: string, subtopics: [{ name: string }] }] }
router.post("/admin/curriculum-plan", async (req, res) => {
  const caller = await requireAdmin(req, res);
  if (!caller) return;
  const { subjectDescription, docStoragePath, sourceText, cohortLevel } = req.body || {};
  if (!subjectDescription?.trim() && !docStoragePath && !sourceText?.trim()) {
    res.status(400).json({ error: "subjectDescription or a document is required" });
    return;
  }

  let base64Doc: string | undefined;
  if (docStoragePath) {
    const doc = await loadCurriculumDoc(docStoragePath);
    if (!doc.base64) {
      res.status(400).json({ error: doc.error });
      return;
    }
    base64Doc = doc.base64;
  }

  const cohort = typeof cohortLevel === "string" ? cohortLevel.trim() : "";

  const baseUrl = process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL || "https://api.anthropic.com";
  const apiKey  = process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY || "";

  const system = [
    "You are a curriculum designer. Return ONLY a valid JSON object — no markdown, no commentary.",
    "The object must have a single key 'topics' whose value is an array.",
    "Each topic object has: name (string), subtopics (array of objects with a single key: name (string)).",
    "Produce a realistic, well-structured curriculum tree: 5–10 topics, each with 3–6 subtopics.",
    "Subtopic names should be specific and teachable (e.g. 'Mitosis and cell division', not 'Cell processes').",
    "If a curriculum document is provided, extract the topic and subtopic structure from it directly.",
    cohort
      ? `Every topic and subtopic must be appropriate for this cohort only: ${cohort}. Do not mix levels (e.g. no Stage 2 content under Stage 1).`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  const cohortNote = cohort ? `Target cohort: ${cohort}\n\n` : "";
  const descText = subjectDescription?.trim()
    ? `${cohortNote}Subject description: ${subjectDescription.trim()}\n\n`
    : cohort
      ? `${cohortNote}`
      : "";
  const sourceLine = sourceText?.trim()
    ? `Curriculum document:\n---\n${sourceText.trim()}\n---\n\n`
    : "";
  const userText = base64Doc || sourceLine
    ? `${descText}${sourceLine}Generate a complete topic and subtopic breakdown based on the ${base64Doc ? "attached " : ""}curriculum document.`
    : `Generate a complete topic and subtopic breakdown for:\n${descText.trimEnd()}`;

  const userContent = base64Doc
    ? [
        { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64Doc } },
        { type: "text", text: userText },
      ]
    : userText;

  const extraHeaders: Record<string, string> = base64Doc
    ? { "anthropic-beta": "pdfs-2024-09-25" }
    : {};

  let claudeRes: Response;
  try {
    claudeRes = await fetch(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        ...extraHeaders,
      },
      body: JSON.stringify({
        model: CLAUDE_MODEL,
        thinking: CLAUDE_THINKING,
        max_tokens: 5500,
        system,
        messages: [{ role: "user", content: userContent }],
      }),
    });
  } catch (err) {
    logger.error({ err }, "Failed to reach Claude API");
    res.status(500).json({ error: "Failed to reach Claude API" });
    return;
  }

  if (!claudeRes.ok) {
    const text = await claudeRes.text();
    res.status(500).json({ error: "Claude API error", detail: text });
    return;
  }

  const claudeData = await claudeRes.json() as { content?: { text: string }[] };
  const rawText = claudeData?.content?.[0]?.text || "";
  const parsed = extractJson(rawText) as { topics?: unknown[] } | null;

  if (!parsed?.topics?.length) {
    res.status(500).json({ error: "Could not parse curriculum plan from AI response", raw: rawText.slice(0, 500) });
    return;
  }

  res.json({ topics: parsed.topics });
});

// POST /api/admin/curriculum-rename-cascade
// Body: { oldSubject: string, newSubject: string, oldLevelLabel?: string }
router.post("/admin/curriculum-rename-cascade", async (req, res) => {
  const caller = await requireAdmin(req, res);
  if (!caller) return;
  const { oldSubject, newSubject, oldLevelLabel } = req.body || {};
  const a = typeof oldSubject === "string" ? oldSubject.trim() : "";
  const b = typeof newSubject === "string" ? newSubject.trim() : "";
  const lvl = typeof oldLevelLabel === "string" ? oldLevelLabel.trim() : "";
  if (!a || !b) {
    res.status(400).json({ error: "oldSubject and newSubject are required" });
    return;
  }
  try {
    const admin = getAdmin();
    await cascadeCurriculumSubjectRename(admin, a, b, lvl);
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "curriculum-rename-cascade failed");
    const message = err instanceof Error ? err.message : "Rename cascade failed";
    res.status(500).json({ error: message });
  }
});

// POST /api/admin/curriculum-repair-subject-strings
// Body: { newSubject: string, sourceSubjects: string[] } — merges every source string (plus alias expansion) into newSubject.
router.post("/admin/curriculum-repair-subject-strings", async (req, res) => {
  const caller = await requireAdmin(req, res);
  if (!caller) return;
  const { newSubject, sourceSubjects } = req.body || {};
  const b = typeof newSubject === "string" ? newSubject.trim() : "";
  const rawList = Array.isArray(sourceSubjects) ? sourceSubjects : [];
  if (!b || rawList.length === 0) {
    res.status(400).json({ error: "newSubject and non-empty sourceSubjects[] are required" });
    return;
  }
  try {
    const admin = getAdmin();
    const allSources = new Set<string>();
    for (const raw of rawList) {
      const s = typeof raw === "string" ? raw.trim() : "";
      if (!s || s === b) continue;
      for (const src of expandCurriculumRenameSources(s, "")) allSources.add(src);
    }
    await cascadeSubjectRename(admin, [...allSources], b);
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "curriculum-repair-subject-strings failed");
    const message = err instanceof Error ? err.message : "Repair failed";
    res.status(500).json({ error: message });
  }
});

// POST /api/admin/curriculum-subscription-stage
// Body: { subjectName: string, oldStage: string, newStage: string }
router.post("/admin/curriculum-subscription-stage", async (req, res) => {
  const caller = await requireAdmin(req, res);
  if (!caller) return;
  const { subjectName, oldStage, newStage } = req.body || {};
  const sub = typeof subjectName === "string" ? subjectName.trim() : "";
  if (!sub) {
    res.status(400).json({ error: "subjectName is required" });
    return;
  }
  const o = oldStage === undefined || oldStage === null ? "" : String(oldStage).trim();
  const n = newStage === undefined || newStage === null ? "" : String(newStage).trim();
  if (o === n) {
    res.json({ ok: true, updated: 0 });
    return;
  }
  try {
    const admin = getAdmin();
    const { data, error } = await admin
      .from("user_subscriptions")
      .update({ stage: n })
      .eq("subject_name", sub)
      .eq("stage", o)
      .select("id");
    if (error) throw error;
    res.json({ ok: true, updated: (data ?? []).length });
  } catch (err) {
    logger.error({ err }, "curriculum-subscription-stage failed");
    const message = err instanceof Error ? err.message : "Stage update failed";
    res.status(500).json({ error: message });
  }
});

// Most questions one curriculum-generate request writes: one AI call plus
// answer checks must fit in the 300 s limit. The admin page sends a bigger
// number for a subtopic as several batches.
export const CURRICULUM_GEN_MAX_BATCH = 10;

// POST /api/admin/curriculum-generate
// Body: { subtopicId, curriculumId, subjectName, topicName, subtopicName, count?, batch? }
// Generates `count` (1–10, default 5) questions for one subtopic, then marks it
// done/failed. batch { index, of } splits a bigger number into several
// requests: later batches add to the subtopic's questions_generated, and only
// the last one marks it done.
router.post("/admin/curriculum-generate", async (req, res) => {
  const caller = await requireAdmin(req, res);
  if (!caller) return;
  const {
    subtopicId,
    curriculumId,
    subjectName,
    topicName,
    subtopicName,
    count: requested = 5,
    batch,
  } = req.body || {};
  const count = Math.max(1, Math.min(CURRICULUM_GEN_MAX_BATCH, Math.round(Number(requested)) || 5));
  const batchIndex = Math.max(0, Math.round(Number(batch?.index)) || 0);
  const batchOf = Math.max(batchIndex + 1, Math.round(Number(batch?.of)) || 1);
  const lastBatch = batchIndex === batchOf - 1;

  if (!subtopicId || !subjectName || !topicName || !subtopicName) {
    res.status(400).json({ error: "subtopicId, subjectName, topicName, subtopicName required" });
    return;
  }

  const admin = getAdmin();

  // Mark generating
  await admin.from("curriculum_subtopics").update({ gen_status: "generating" }).eq("id", subtopicId);

  // Questions saved by earlier batches for this subtopic, which this one adds to.
  let earlier = 0;
  if (batchIndex > 0) {
    const { data: prev } = await admin.from("curriculum_subtopics").select("questions_generated").eq("id", subtopicId).maybeSingle();
    earlier = Number((prev as { questions_generated?: number } | null)?.questions_generated) || 0;
  }
  // Record this batch: the running total, and done only after the last batch.
  const finish = (inserted: number) => admin.from("curriculum_subtopics")
    .update({ gen_status: lastBatch ? "done" : "generating", questions_generated: earlier + inserted })
    .eq("id", subtopicId);

  const baseUrl = process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL || "https://api.anthropic.com";
  const apiKey  = process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY || "";

  // Admin-authored exam context for this curriculum; degrades to "" if the
  // column doesn't exist yet (migration not applied) or the row is missing.
  let examContext = "";
  {
    const query = curriculumId
      ? admin.from("curricula").select("exam_context").eq("id", curriculumId).maybeSingle()
      : admin.from("curricula").select("exam_context").eq("name", subjectName).maybeSingle();
    const { data: ctxRow } = await query;
    if (typeof (ctxRow as { exam_context?: string } | null)?.exam_context === "string") {
      examContext = ((ctxRow as { exam_context: string }).exam_context).trim().slice(0, 3000);
    }
  }

  // Exemplar packs distilled from this subject's reference resources, so the
  // generated bank questions match the uploaded textbooks/exams for this subtopic.
  const exemplarContext = await fetchExemplarContext(admin, subjectName, subtopicName);
  // The course scope for this subtopic (official key ideas, what the course
  // leaves out): in the prompt, and checked before questions are saved.
  const courseScope = await scopeForSubtopic(admin, subtopicId);

  // Reading-comprehension topics get passage sets (one passage + several
  // questions) instead of standalone questions.
  const { data: subRow } = await admin
    .from("curriculum_subtopics").select("topic_id").eq("id", subtopicId).maybeSingle();
  const style = await topicQuestionStyle(admin, (subRow as { topic_id?: string } | null)?.topic_id);

  // GAMSAT: units of a stimulus and its questions, into the review queue only;
  // other topic styles on a GAMSAT subject generate nothing.
  {
    const { data: lvlRow } = curriculumId
      ? await admin.from("curricula").select("id, level_label").eq("id", curriculumId).maybeSingle()
      : await admin.from("curricula").select("id, level_label").eq("name", subjectName).maybeSingle();
    const lvl = lvlRow as { id?: string; level_label?: string } | null;
    if (isGamsatStyle(style)) {
      try {
        const r = await generateGamsatToDrafts(admin, {
          style, topicName, subtopicName, count: Number(count), examContext,
          target: { subject: subjectName, topic: topicName, subtopic: subtopicName, curriculumId: lvl?.id ?? curriculumId ?? null, subtopicId, topicCode: subtopicId },
        });
        await finish(0);
        res.json({ inserted: 0, drafted: r.inserted, units: r.units });
      } catch (err) {
        logger.error({ err, subtopicId }, "[curriculum-generate] GAMSAT unit generation failed");
        await admin.from("curriculum_subtopics").update({ gen_status: "failed" }).eq("id", subtopicId);
        res.status(500).json({ error: err instanceof Error ? err.message : "GAMSAT unit generation failed" });
      }
      return;
    }
    if (skipOnGamsatSubject(lvl?.level_label, style)) {
      await finish(0);
      res.json({ inserted: 0, note: "GAMSAT subjects generate only from GAMSAT topic formats" });
      return;
    }
  }

  if (style === "passage") {
    try {
      const { data: currRow } = curriculumId
        ? await admin.from("curricula").select("id, level_label").eq("id", curriculumId).maybeSingle()
        : await admin.from("curricula").select("id, level_label").eq("name", subjectName).maybeSingle();
      const sets = await generatePassageSets({
        subjectName,
        levelLabel: (currRow as { level_label?: string } | null)?.level_label,
        topicName,
        subtopicName,
        sets: Math.max(1, Math.round(Number(count) / QUESTIONS_PER_PASSAGE)),
        examContext,
        extraSystemLines: [...exemplarSystemLines(subjectName, exemplarContext), ...scopePromptLines(courseScope)],
      });
      const inserted = await insertPassageSets(admin, sets, {
        table: "questions",
        subject: subjectName,
        topic: topicName,
        subtopic: subtopicName,
        curriculumId: (currRow as { id?: string } | null)?.id ?? curriculumId ?? null,
        subtopicId,
      });
      await finish(inserted.length);
      res.json({ inserted: inserted.length, passages: sets.length });
    } catch (err) {
      logger.error({ err, subtopicId }, "[curriculum-generate] passage generation failed");
      await admin.from("curriculum_subtopics").update({ gen_status: "failed" }).eq("id", subtopicId);
      res.status(500).json({ error: err instanceof Error ? err.message : "Passage generation failed" });
    }
    return;
  }

  // Chemistry: SACE conventions, structures drawn from SMILES, graphs and tables.
  const chem = isChemSubject(subjectName);
  const system = [
    `You are generating multiple-choice questions for students studying ${subjectName}.`,
    "Return ONLY a valid JSON array. No markdown, no commentary outside the array.",
    `Generate exactly ${count} questions.`,
    "Each object must have these exact keys:",
    "  question (string)",
    "  options (array of exactly 4 strings)",
    "  answer_index (integer 0–3)",
    "  solution (string — explain why the answer is correct, 2–4 sentences)",
    "  difficulty (integer 1–5)",
    ...(chem ? [
      "  structures (array, [] when none), figure (object, only when needed) and table_data (object, only when needed), as described below",
      "  table_data schema: { \"caption\": \"Table 1\", \"headers\": [\"Protein\", \"Rf value\"], \"rows\": [[\"albumin\", \"0.10\"]] }",
      ...chemPromptLines({ tableKey: "table_data", subject: subjectName }),
    ] : []),
    latexPromptRule("$\\frac{d}{dx}$, $$\\int_a^b f(x)\\,dx$$"),
    "Questions must be accurate, unambiguous, and test conceptual understanding.",
    ...(examContext ? [
      `EXAM CONTEXT — authoritative notes from the curriculum admin about the real ${subjectName} exam (style, structure, terminology, scope). Follow these when writing questions, but they must NEVER override the JSON output format rules above:`,
      examContext,
    ] : []),
    ...exemplarSystemLines(subjectName, exemplarContext),
    ...scopePromptLines(courseScope),
    "Vary difficulty: include easy (1–2), medium (3), and hard (4–5) questions.",
    "Do not repeat the same scenario across questions.",
  ].join("\n");

  let user = [
    `Generate ${count} multiple-choice questions for the following:`,
    `Subject: ${subjectName}`,
    `Topic: ${topicName}`,
    `Subtopic: ${subtopicName}`,
    "",
    "All questions must directly assess concepts from this specific subtopic.",
    "Use appropriate terminology and scope for this level of study.",
  ].join("\n");

  // Pre-fetch existing live questions to avoid duplicates
  const { data: existing } = await admin
    .from("questions")
    .select("question")
    .eq("subject", subjectName)
    .eq("topic", topicName)
    .eq("subtopic", subtopicName)
    .limit(200);

  const existingSet = new Set(
    (existing || []).map((r) => (r.question || "").trim().toLowerCase())
  );
  // Steer away from what's already there (earlier batches, earlier runs).
  const existingSamples = (existing || []).slice(-20)
    .map((r, i) => `${i + 1}. ${(r.question || "").slice(0, 140)}`).join("\n");
  if (existingSamples) {
    user += `\n\nThese questions already exist for this subtopic. Write ENTIRELY DIFFERENT ones (different scenarios, numbers and ideas):\n${existingSamples}`;
  }

  let claudeRes: Response;
  try {
    claudeRes = await fetch(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: CLAUDE_MODEL,
        thinking: CLAUDE_THINKING,
        // About 2,000 tokens a question (stem, options, worked solution); more with structures and graphs.
        max_tokens: Math.min(32000, (chem ? 2800 : 2100) * count + 1000),
        system,
        messages: [{ role: "user", content: user }],
      }),
    });
  } catch (err) {
    await admin.from("curriculum_subtopics").update({ gen_status: "failed" }).eq("id", subtopicId);
    res.status(500).json({ error: "Failed to reach Claude API" });
    return;
  }

  if (!claudeRes.ok) {
    await admin.from("curriculum_subtopics").update({ gen_status: "failed" }).eq("id", subtopicId);
    const text = await claudeRes.text();
    res.status(500).json({ error: "Claude API error", detail: text });
    return;
  }

  const claudeData = await claudeRes.json() as { content?: { text: string }[] };
  const rawText = claudeData?.content?.[0]?.text || "";

  let questions = extractJsonArray(rawText) as Array<{
    question: string; options: string[]; answer_index: number; solution?: string; difficulty?: number;
    structures?: unknown; figure?: unknown; diagram?: unknown; table_data?: unknown;
  }>;
  // Draw and check structures; a structure that fails the check drops its question.
  if (chem) {
    const figs = attachChemFigures(questions);
    if (figs.problems.length) logger.info({ subtopicId, problems: figs.problems }, "[curriculum-generate] structures failed the check");
    questions = figs.kept;
  }

  if (!questions.length) {
    await admin.from("curriculum_subtopics").update({ gen_status: "failed" }).eq("id", subtopicId);
    res.status(200).json({ inserted: 0, message: "No questions parsed" });
    return;
  }

  // Verify answer keys before publishing to the live bank: drop unsalvageable
  // questions and fix any mislabelled answer_index.
  const verify = await filterVerifiedQuestions(questions, { context: { subtopicId } });
  if (verify.dropped || verify.fixed || verify.errored) {
    logger.info(
      { subtopicId, generated: questions.length, kept: verify.kept.length,
        dropped: verify.dropped, fixed: verify.fixed, errored: verify.errored },
      "[curriculum-generate] answer-key verification adjusted the batch",
    );
  }
  questions = verify.kept;
  // Then the course check: questions that need anything outside the course go.
  const onCourse = await filterInScope(questions, courseScope, { subtopicId, route: "curriculum-generate" });
  questions = onCourse.kept;
  if (!questions.length) {
    await finish(0);
    res.status(200).json({ inserted: 0, message: onCourse.dropped ? "No questions passed the course check" : "No questions passed verification" });
    return;
  }

  // "Approve and Generate" publishes straight to the live questions bank so
  // generated questions are immediately playable (no separate review step).
  const now = new Date().toISOString();
  const rows = questions
    .filter((q) => q.question && !existingSet.has(q.question.trim().toLowerCase()))
    .map((q) => ({
      id: `ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      subject: subjectName,
      topic: topicName,
      subtopic: subtopicName,
      concept_tag: `${subjectName}|${topicName}|${subtopicName}`.toLowerCase(),
      difficulty: q.difficulty || 3,
      question: normalizeMathText(q.question) as string,
      options: q.options.map((o) => normalizeMathText(o) as string),
      answer_index: q.answer_index,
      solution: normalizeMathText(q.solution || "") as string,
      graph: null,
      table_data: chem && q.table_data && typeof q.table_data === "object" ? q.table_data : null,
      diagram: chem ? q.diagram ?? null : null,
      tip: null,
      created_at: now,
    }));

  if (rows.length === 0) {
    await finish(0);
    res.status(200).json({ inserted: 0, message: "All questions were duplicates" });
    return;
  }

  const { error } = await admin.from("questions").insert(rows);
  if (error) {
    await admin.from("curriculum_subtopics").update({ gen_status: "failed" }).eq("id", subtopicId);
    res.status(500).json({ error: error.message });
    return;
  }

  await finish(rows.length);

  res.json({ inserted: rows.length });
});

// POST /api/admin/curriculum-revise
// Body: { currentTopics, instruction, subjectName, sourceText?, docStoragePath? }
//   docStoragePath — a PDF the browser uploaded to admin-uploads/curriculum-docs/
// Returns: { topics: [{ name, subtopics: [{ name }] }] }
router.post("/admin/curriculum-revise", async (req, res) => {
  const caller = await requireAdmin(req, res);
  if (!caller) return;
  const { currentTopics, instruction, sourceText, subjectName, docStoragePath } = req.body || {};
  if (!currentTopics || (!instruction?.trim() && !docStoragePath && !sourceText?.trim())) {
    res.status(400).json({ error: "currentTopics and either instruction, sourceText, or a document are required" });
    return;
  }

  let base64Doc: string | undefined;
  if (docStoragePath) {
    const doc = await loadCurriculumDoc(docStoragePath);
    if (!doc.base64) {
      res.status(400).json({ error: doc.error });
      return;
    }
    base64Doc = doc.base64;
  }

  const baseUrl = process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL || "https://api.anthropic.com";
  const apiKey  = process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY || "";

  const currentTree = JSON.stringify(currentTopics, null, 2);

  const system = [
    "You are a curriculum designer. Return ONLY a valid JSON object — no markdown, no commentary.",
    "The object must have a single key 'topics' whose value is an array.",
    "Each topic object has: name (string), subtopics (array of objects with a single key: name (string)).",
    "You will receive the current curriculum tree plus one or more of: a revision instruction, a pasted reference document (table of contents, topic list, etc.), or an uploaded PDF.",
    "If a reference document or PDF is provided, use it as the authoritative source to restructure the curriculum — extract topics and subtopics from it.",
    "If only a revision instruction is provided, apply those targeted changes while preserving the rest of the tree.",
    "Always return a complete, valid curriculum tree even if restructuring from scratch.",
  ].join("\n");

  const instructionLine = instruction?.trim() ? `Instruction: ${instruction.trim()}\n\n` : "";
  const sourceLine = sourceText?.trim()
    ? `Reference document (use this as the source of topics/subtopics):\n---\n${sourceText.trim()}\n---\n\n`
    : "";
  const baseUserText = `${instructionLine}${sourceLine}Current curriculum tree for "${subjectName}":\n${currentTree}`;
  const actionLine = base64Doc || sourceText?.trim()
    ? "\n\nRebuild the curriculum tree based on the reference material above."
    : "\n\nApply the instruction and return the revised curriculum tree.";
  const userText = baseUserText + actionLine;

  const userContent = base64Doc
    ? [
        { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64Doc } },
        { type: "text", text: userText },
      ]
    : userText;

  const extraHeaders: Record<string, string> = base64Doc ? { "anthropic-beta": "pdfs-2024-09-25" } : {};

  let claudeRes: Response;
  try {
    claudeRes = await fetch(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        ...extraHeaders,
      },
      body: JSON.stringify({
        model: CLAUDE_MODEL,
        thinking: CLAUDE_THINKING,
        max_tokens: 5500,
        system,
        messages: [{ role: "user", content: userContent }],
      }),
    });
  } catch (err) {
    logger.error({ err }, "Failed to reach Claude API");
    res.status(500).json({ error: "Failed to reach Claude API" });
    return;
  }

  if (!claudeRes.ok) {
    const text = await claudeRes.text();
    res.status(500).json({ error: "Claude API error", detail: text });
    return;
  }

  const claudeData = await claudeRes.json() as { content?: { text: string }[] };
  const rawText = claudeData?.content?.[0]?.text || "";
  const parsed = extractJson(rawText) as { topics?: unknown[] } | null;

  if (!parsed?.topics?.length) {
    res.status(500).json({ error: "Could not parse revised curriculum from AI response", raw: rawText.slice(0, 500) });
    return;
  }

  res.json({ topics: parsed.topics });
});

// Questions belonging to one curriculum. Scoped by curriculum_id when the
// caller sends it: matching by subject text alone also caught questions from
// another curriculum with the same subject spelling (Stage 1 "Chemistry"
// questions were remapped and deleted from the Stage 2 editor this way).
function scopeToCurriculum<T>(query: T, subjectName: string, curriculumId: unknown): T {
  const q = query as unknown as { eq: (col: string, val: string) => T };
  return typeof curriculumId === "string" && curriculumId
    ? q.eq("curriculum_id", curriculumId)
    : q.eq("subject", subjectName);
}

// POST /api/admin/curriculum-orphaned-questions
// Body: { subjectName: string, curriculumId?: string, validSubtopics: string[] }
// Returns: { count: number, orphanedSubtopics: { name: string, topic: string, count: number }[] }
router.post("/admin/curriculum-orphaned-questions", async (req, res) => {
  const caller = await requireAdmin(req, res);
  if (!caller) return;
  const { subjectName, curriculumId, validSubtopics } = req.body || {};
  if (!subjectName || !Array.isArray(validSubtopics)) {
    res.status(400).json({ error: "subjectName and validSubtopics[] are required" });
    return;
  }
  try {
    const admin = getAdmin();
    const validSet = new Set<string>(validSubtopics);
    const orphanMap = new Map<string, { topic: string; count: number }>();

    let offset = 0;
    const batchSize = 1000;
    for (;;) {
      const { data, error } = await scopeToCurriculum(
        admin.from("questions").select("topic, subtopic"),
        subjectName,
        curriculumId,
      ).range(offset, offset + batchSize - 1);
      if (error) throw new Error(error.message);
      if (!data?.length) break;
      for (const row of data as { topic: string; subtopic: string }[]) {
        if (!validSet.has(row.subtopic)) {
          const existing = orphanMap.get(row.subtopic);
          if (existing) {
            existing.count++;
          } else {
            orphanMap.set(row.subtopic, { topic: row.topic, count: 1 });
          }
        }
      }
      if (data.length < batchSize) break;
      offset += batchSize;
    }

    const orphanedSubtopics = Array.from(orphanMap.entries())
      .map(([name, { topic, count }]) => ({ name, topic, count }))
      .sort((a, b) => b.count - a.count);

    const count = orphanedSubtopics.reduce((sum, s) => sum + s.count, 0);
    res.json({ count, orphanedSubtopics });
  } catch (err) {
    logger.error({ err }, "curriculum-orphaned-questions failed");
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed" });
  }
});

// POST /api/admin/curriculum-suggest-remap
// Body: { subjectName, orphanedSubtopics: [{ name, topic, count }], newCurriculumTree: { topics: [...] } }
// Returns: { suggestions: [{ oldSubtopic, newTopic, newSubtopic, action }] }
router.post("/admin/curriculum-suggest-remap", async (req, res) => {
  const caller = await requireAdmin(req, res);
  if (!caller) return;
  const { subjectName, orphanedSubtopics, newCurriculumTree } = req.body || {};
  if (!subjectName || !Array.isArray(orphanedSubtopics) || !newCurriculumTree?.topics) {
    res.status(400).json({ error: "subjectName, orphanedSubtopics[], and newCurriculumTree are required" });
    return;
  }

  const baseUrl = process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL || "https://api.anthropic.com";
  const apiKey  = process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY || "";

  // Show names only — no section numbers — so Claude returns exactly the stored names.
  const treeText = (newCurriculumTree.topics as Array<{ name: string; subtopics: Array<{ name: string }> }>)
    .map(t =>
      `Topic: ${t.name}\n${(t.subtopics || []).map(s => `  - ${s.name}`).join("\n")}`
    )
    .join("\n\n");

  const system = [
    "You are a curriculum expert. Return ONLY a valid JSON object — no markdown, no commentary.",
    'The object must have a single key "suggestions" whose value is an array.',
    'Each suggestion has: oldSubtopic (string), action ("remap" or "delete"), newTopic (string or null), newSubtopic (string or null).',
    'Use action "remap" when the old subtopic clearly corresponds to a subtopic in the new curriculum.',
    'Use action "delete" only if the content has been completely removed from the new curriculum.',
    'CRITICAL: newTopic and newSubtopic must be EXACT verbatim copies of the topic/subtopic names shown after "Topic:" and "  - " in the curriculum tree. Do not add numbers, punctuation, or any other text.',
  ].join("\n");

  // Call Claude for a batch of orphaned subtopics, return parsed suggestions array or throw.
  const callClaude = async (batch: Array<{ name: string; topic: string; count: number }>): Promise<unknown[]> => {
    const orphanList = batch
      .map(o => `- "${o.name}" (was under topic "${o.topic}", ${o.count} questions)`)
      .join("\n");

    const userText = [
      `Subject: ${subjectName}`,
      "",
      "New curriculum tree:",
      treeText,
      "",
      "Orphaned subtopics (exist in questions but not in the new curriculum):",
      orphanList,
      "",
      "For each orphaned subtopic, suggest the best matching subtopic in the new curriculum, or 'delete' if it no longer exists.",
    ].join("\n");

    const claudeRes = await fetch(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: CLAUDE_MODEL,
        thinking: CLAUDE_THINKING,
        max_tokens: 10500,
        system,
        messages: [{ role: "user", content: userText }],
      }),
    });

    if (!claudeRes.ok) {
      const text = await claudeRes.text();
      throw new Error(`Claude API error: ${text.slice(0, 200)}`);
    }

    const claudeData = await claudeRes.json() as { content?: { text: string }[] };
    const rawText = claudeData?.content?.[0]?.text || "";
    const parsed = extractJson(rawText) as { suggestions?: unknown[] } | null;

    if (!parsed?.suggestions) {
      logger.error({ rawText: rawText.slice(0, 1000) }, "suggest-remap: could not parse AI response");
      throw new Error("Could not parse remap suggestions from AI");
    }
    return parsed.suggestions;
  };

  try {
    const allOrphans = orphanedSubtopics as Array<{ name: string; topic: string; count: number }>;
    // Batch into chunks of 30 to stay well within token limits for large orphan lists.
    const BATCH_SIZE = 30;
    const allSuggestions: unknown[] = [];
    for (let i = 0; i < allOrphans.length; i += BATCH_SIZE) {
      const batch = allOrphans.slice(i, i + BATCH_SIZE);
      const batchSuggestions = await callClaude(batch);
      allSuggestions.push(...batchSuggestions);
    }
    res.json({ suggestions: allSuggestions });
  } catch (err) {
    logger.error({ err }, "curriculum-suggest-remap failed");
    const message = err instanceof Error ? err.message : "Suggest remap failed";
    res.status(500).json({ error: message });
  }
});

// POST /api/admin/curriculum-apply-remap
// Body: { subjectName, curriculumId?, mappings: [{ oldSubtopic, action: 'remap'|'delete'|'ignore', newTopic?, newSubtopic? }] }
// Returns: { updated: number, deleted: number }
router.post("/admin/curriculum-apply-remap", async (req, res) => {
  const caller = await requireAdmin(req, res);
  if (!caller) return;
  const { subjectName, curriculumId, mappings } = req.body || {};
  if (!subjectName || !Array.isArray(mappings)) {
    res.status(400).json({ error: "subjectName and mappings[] are required" });
    return;
  }

  const admin = getAdmin();
  let updated = 0;
  let deleted = 0;

  for (const mapping of mappings as Array<{ oldSubtopic: string; action: string; newTopic?: string; newSubtopic?: string }>) {
    const { oldSubtopic, action, newTopic, newSubtopic } = mapping;

    if (action === "delete") {
      const { error } = await scopeToCurriculum(admin.from("questions").delete(), subjectName, curriculumId)
        .eq("subtopic", oldSubtopic);
      if (error) { logger.error({ error }, "apply-remap delete questions failed"); continue; }

      await scopeToCurriculum(admin.from("draft_questions").delete(), subjectName, curriculumId)
        .eq("subtopic", oldSubtopic);

      deleted++;
    } else if (action === "remap" && newTopic && newSubtopic) {
      const ct = conceptTag(subjectName, newTopic, newSubtopic);

      const { error } = await scopeToCurriculum(
        admin.from("questions").update({ topic: newTopic, subtopic: newSubtopic, concept_tag: ct }),
        subjectName,
        curriculumId,
      ).eq("subtopic", oldSubtopic);
      if (error) { logger.error({ error }, "apply-remap update questions failed"); continue; }

      await scopeToCurriculum(
        admin.from("draft_questions").update({ topic: newTopic, subtopic: newSubtopic }),
        subjectName,
        curriculumId,
      ).eq("subtopic", oldSubtopic);

      updated++;
    }
    // action === 'ignore' → do nothing
  }

  res.json({ ok: true, updated, deleted });
});

export default router;
