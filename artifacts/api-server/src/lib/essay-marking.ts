// Marking essays with the Essay Marker's criteria (moved from routes/writing.ts
// so mock sittings can mark their two GAMSAT tasks the same way).

import { CLAUDE_MODEL, CLAUDE_THINKING } from "./anthropic-model";

export const YEAR_RANGES: Record<string, string> = {
  writing_y56: "Year 5–6 (ages 10–12)",
  writing_y78: "Year 7–8 (ages 12–14)",
  writing_y910: "Year 9–10 (ages 14–16)",
};

function getBaseUrl(): string {
  return process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL || "https://api.anthropic.com";
}

function getApiKey(): string {
  return process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY || "";
}

export async function callClaude(system: string, user: string, maxTokens = 1300): Promise<string> {
  const res = await fetch(`${getBaseUrl()}/v1/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": getApiKey(),
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: CLAUDE_MODEL,
      thinking: CLAUDE_THINKING,
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content: user }],
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Claude API error: ${text.slice(0, 200)}`);
  }
  const data = (await res.json()) as { content?: { text: string }[] };
  return data?.content?.[0]?.text || "";
}

export function extractJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    /* continue */
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function contentToPlainText(content: unknown, mode?: string): string {
  if (typeof content === "string") return content;
  if (content && typeof content === "object" && !Array.isArray(content)) {
    return Object.entries(content as Record<string, unknown>)
      .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
      .join("\n\n");
  }
  return String(content ?? "");
}

/** True if there is no substantive student writing (whitespace / empty planner fields only). */
export function isSubstantiallyEmpty(content: unknown, mode: string): boolean {
  if (content == null) return true;
  if (typeof content === "string") return content.trim().length === 0;
  if (typeof content === "object" && !Array.isArray(content)) {
    const vals = Object.values(content as Record<string, unknown>);
    if (vals.length === 0) return true;
    const anyText = vals.some((v) => typeof v === "string" && v.trim().length > 0);
    return !anyText;
  }
  return false;
}

export const EMPTY_SUBMISSION_RESPONSE = {
  emptySubmission: true as const,
  overallImpression:
    "No writing was submitted. Add your response in the text box or planner fields, then submit again so we can assess your work.",
  overallScore: 0,
  criteriaScores: [] as { name: string; score: number; comment: string }[],
  annotations: [] as { aspect: string; comment: string; quote?: string }[],
  improvements: [
    "Write a complete response that addresses the prompt before submitting.",
    "For a full essay, aim for several paragraphs with a clear beginning, middle, and end.",
    "For the planner, fill each section with specific ideas — avoid leaving boxes blank.",
  ],
};

const NARRATIVE_CRITERIA = [
  "Orientation / engage reader",
  "Complication / tension",
  "Character / voice",
  "Control of language (grammar, spelling, punctuation)",
  "Structure / cohesion (paragraphing, flow)",
];

const PERSUASIVE_CRITERIA = [
  "Position / thesis clarity",
  "Argument & supporting evidence",
  "Use of persuasive devices / reasoning",
  "Acknowledgement of counter-arguments where appropriate",
  "Control of language (grammar, spelling, punctuation)",
];

// GAMSAT Section 2, Task A — argumentative/expository response to a theme.
const GAMSAT_A_CRITERIA = [
  "Response to theme & clarity of thesis",
  "Quality and development of ideas (depth of thought)",
  "Structure & coherence",
  "Use of evidence, examples & reasoning",
  "Control and sophistication of language",
];

// GAMSAT Section 2, Task B — reflective/creative response to a theme.
const GAMSAT_B_CRITERIA = [
  "Engagement with the theme",
  "Depth, insight & originality of ideas",
  "Structure & development",
  "Voice, tone & emotional resonance",
  "Control and sophistication of language",
];

type EssayConfig = {
  criteria: string[];
  who: (yearRange: string) => string;
  standards: string;
  scaleNote?: string;
};

export const ESSAY_CONFIG: Record<string, EssayConfig> = {
  narrative: {
    criteria: NARRATIVE_CRITERIA,
    who: (yr) => `narrative writing from a ${yr} student`,
    standards: "Australian national writing assessments (NAPLAN-style) and selective/scholarship writing tasks (ACER / Edutest style)",
  },
  persuasive: {
    criteria: PERSUASIVE_CRITERIA,
    who: (yr) => `persuasive writing from a ${yr} student`,
    standards: "Australian national writing assessments (NAPLAN-style) and selective/scholarship writing tasks (ACER / Edutest style)",
  },
  gamsat_argument: {
    criteria: GAMSAT_A_CRITERIA,
    who: () => "a GAMSAT Section 2 Task A essay (argumentative/expository response to a theme) written by an adult sitting the graduate medical admissions test",
    standards: "ACER GAMSAT Section 2 expectations — assessors reward quality of thought, command of language, and effective structure over factual recall",
    scaleNote: "In overallImpression, also give an indicative GAMSAT Section 2 band out of 100 (≈56 is average, 62 is solid, 70+ is strong) and frame the writer as an adult candidate.",
  },
  gamsat_reflective: {
    criteria: GAMSAT_B_CRITERIA,
    who: () => "a GAMSAT Section 2 Task B essay (reflective/creative response to a theme) written by an adult sitting the graduate medical admissions test",
    standards: "ACER GAMSAT Section 2 expectations — assessors reward depth of reflection, originality, emotional resonance and command of language",
    scaleNote: "In overallImpression, also give an indicative GAMSAT Section 2 band out of 100 (≈56 is average, 62 is solid, 70+ is strong) and frame the writer as an adult candidate.",
  },
};

export function isGamsat(essayType: string): boolean {
  return essayType === "gamsat_argument" || essayType === "gamsat_reflective";
}

export function buildFeedbackSystem(essayType: string, yearRange: string): string {
  const cfg = ESSAY_CONFIG[essayType] ?? ESSAY_CONFIG.narrative;
  const criteriaList = cfg.criteria.map((c) => `    - ${c}`).join("\n");

  return [
    `You assess ${cfg.who(yearRange)}.`,
    "",
    `Score using the same broad expectations as ${cfg.standards}:`,
    "- overallScore: integer from 1 (minimal) to 10 (strong control; sophisticated for the level).",
    "- For each criterion below, assign score 1–10 and a one-sentence justification tied to the writer's actual writing.",
    ...(cfg.scaleNote ? ["", cfg.scaleNote] : []),
    "",
    "Criteria (use these exact names in criteriaScores[].name):",
    criteriaList,
    "",
    "Return ONLY valid JSON with these exact keys:",
    "  overallImpression: string (2–4 sentences, assessor tone)",
    "  overallScore: number (integer 1–10)",
    "  criteriaScores: array of objects — each { name: string (must match one of the criterion names above exactly), score: number (1–10 integer), comment: string (one sentence) }",
    "  annotations: array of objects — each { aspect: string, comment: string, quote?: string }",
    "  improvements: array of strings (3–5 actionable items)",
    "",
    "The criteriaScores array must include every criterion listed above, in that order.",
    "Be honest and specific. Reference the writer's actual wording in annotations when possible.",
    "No markdown, no commentary outside the JSON.",
  ].join("\n");
}


export type Feedback = {
  overallImpression: string;
  overallScore?: number;
  criteriaScores?: { name: string; score: number; comment: string }[];
  annotations?: unknown;
  improvements?: unknown;
  band?: number;
};

type FeedbackShape = {
  overallImpression?: string;
  overallScore?: number;
  criteriaScores?: { name?: string; score?: number; comment?: string }[];
  annotations?: unknown[];
  improvements?: unknown[];
  band?: number;
};

/**
 * Mark one essay. With { band: true } (mock sittings) the model also gives a
 * GAMSAT Section 2 band out of 100, and a reply without one is an error.
 * Throws when the model can't be reached or its reply can't be read.
 */
export async function markEssay(
  input: { essayType: string; subject: string; prompt: string; content: unknown; mode?: string; imageUrl?: string },
  opts: { band?: boolean | "optional" } = {},
  deps: { ask?: (system: string, user: string) => Promise<string> } = {},
): Promise<Feedback> {
  const ask = deps.ask ?? ((s: string, u: string) => callClaude(s, u, 3600));
  const modeStr = typeof input.mode === "string" ? input.mode : "full_essay";
  const yearRange = YEAR_RANGES[input.subject] || "secondary school";
  const system = buildFeedbackSystem(input.essayType, yearRange) + (opts.band
    ? '\nAlso include "band": an integer 0–100, the indicative GAMSAT Section 2 score for this piece (≈56 is average, 62 is solid, 70+ is strong).'
    : "");
  const imageNote = input.imageUrl ? `\n\nThe student was also shown a visual image prompt.` : "";
  const userMsg = [
    `Essay type: ${input.essayType}`,
    `Writing prompt given to the student: ${input.prompt}${imageNote}`,
    "",
    modeStr === "prompt_planner" ? "Student's planning notes:" : "Student's essay:",
    contentToPlainText(input.content, modeStr),
  ].join("\n");
  const parsed = extractJson(await ask(system, userMsg)) as FeedbackShape | null;
  if (!parsed?.overallImpression) throw new Error("Could not parse feedback from AI response");
  const overallScore = typeof parsed.overallScore === "number" && Number.isFinite(parsed.overallScore)
    ? Math.min(10, Math.max(1, Math.round(parsed.overallScore))) : undefined;
  const criteriaScores = Array.isArray(parsed.criteriaScores)
    ? parsed.criteriaScores
        .filter((c): c is { name: string; score: number; comment: string } =>
          typeof c?.name === "string" && typeof c?.comment === "string" && typeof c?.score === "number" && Number.isFinite(c.score))
        .map((c) => ({ name: c.name, score: Math.min(10, Math.max(1, Math.round(c.score))), comment: c.comment }))
    : [];
  let band: number | undefined;
  if (opts.band) {
    const ok = typeof parsed.band === "number" && Number.isFinite(parsed.band);
    // Mocks need a band; practice ("optional") is still marked without one.
    if (!ok && opts.band === true) throw new Error("The marker gave no band for this essay");
    if (ok) band = Math.min(100, Math.max(0, Math.round(parsed.band as number)));
  }
  return {
    overallImpression: parsed.overallImpression,
    ...(overallScore != null ? { overallScore } : {}),
    ...(criteriaScores.length > 0 ? { criteriaScores } : {}),
    annotations: parsed.annotations,
    improvements: parsed.improvements,
    ...(band != null ? { band } : {}),
  };
}
