// GAMSAT units: one stimulus shared by a handful of questions, in the formats
// the official ACER practice papers use (design:
// docs/superpowers/specs/2026-12-01-gamsat-content-design.md). A curriculum
// topic's question_style picks the format; every unit is written in one
// call, parsed, given chemistry structures where needed, checked against its
// stimulus, and dropped if too few questions survive.

import Anthropic from "@anthropic-ai/sdk";
import { CLAUDE_PASSAGE_MODEL } from "./anthropic-model";
import { extractJsonObject } from "./json-latex";
import { logger } from "./logger";
import { filterVerifiedQuestions, verifyQuestionPayload, withStimulus, type Verdict } from "./verify-question";
import { describeGraph } from "./graph-spec";
import { describeChemDiagram } from "./chem-figures";
import { checkExamLikeness, checkExamLikenessStrict, type ExamCheck } from "./exam-likeness";
import { calibrationFor } from "./gamsat-calibration";
import { chemPromptLines, attachChemFigures } from "./chem-figures";
import { sanitizeStimulus, describeStimulus, type Stimulus, type StimulusKind } from "./stimulus";
import type { PassageQuestion } from "./passages";
import { scienceFigurePromptLines } from "./figure-schema-prompt";
import { cleanSkills, skillSection, skillPromptList, type SkillSection } from "./gamsat-skills";

export const GAMSAT_STYLES = ["gamsat_text", "gamsat_compare", "gamsat_short", "gamsat_debate", "gamsat_diagram", "gamsat_data", "gamsat_science"] as const;
export type GamsatStyle = typeof GAMSAT_STYLES[number];
export type GamsatUnit = { stimulus: Stimulus; questions: PassageQuestion[] };

export function isGamsatStyle(s: unknown): s is GamsatStyle {
  return typeof s === "string" && (GAMSAT_STYLES as readonly string[]).includes(s);
}

const TEXT_KINDS: StimulusKind[] = ["prose", "poem", "drama", "lyrics"];
const SPECS: Record<GamsatStyle, { minQ: number; maxQ: number; kinds: StimulusKind[]; minParts: number }> = {
  gamsat_text: { minQ: 3, maxQ: 6, kinds: TEXT_KINDS, minParts: 0 },
  gamsat_compare: { minQ: 4, maxQ: 6, kinds: TEXT_KINDS, minParts: 2 },
  gamsat_short: { minQ: 1, maxQ: 2, kinds: ["quote"], minParts: 0 },
  gamsat_debate: { minQ: 5, maxQ: 9, kinds: ["debate"], minParts: 0 },
  gamsat_diagram: { minQ: 1, maxQ: 3, kinds: ["diagram"], minParts: 0 },
  gamsat_data: { minQ: 2, maxQ: 5, kinds: ["prose"], minParts: 0 },
  gamsat_science: { minQ: 2, maxQ: 6, kinds: ["science"], minParts: 0 },
};

export function styleSpec(style: GamsatStyle) {
  const s = SPECS[style];
  return { minQ: s.minQ, maxQ: s.maxQ, kinds: [...s.kinds], minParts: s.minParts };
}

/** Enough questions survived for the unit to be worth keeping. */
export function keepUnit(style: GamsatStyle, questions: unknown[]): boolean {
  return questions.length >= SPECS[style].minQ;
}

const SCIENCE_TWISTS = [
  "Build this unit around an unfamiliar notation, system or equation that the stimulus defines and the questions make students apply.",
  "Build this unit around two competing models of the same phenomenon that the data can help decide between.",
  "Give additional information partway through: put it in a part with from_position set to the question it first applies to (for example 3).",
];

const FORMAT: Record<GamsatStyle, string[]> = {
  gamsat_text: [
    "Stimulus: ONE text of kind prose, poem, drama or lyrics. Prose 400–900 words; a poem 14–40 lines; drama a scene of dialogue with speaker names; lyrics a song of verses.",
    "Choose across fiction, memoir, essay, letter, journalism, philosophy and criticism. Across units, use a mix of modern, twentieth-century and pre-1900 English; when you write in an older register, keep it authentic to the period.",
    "Questions: 3–6, on main idea, tone and attitude, inference, the writer's purpose, figurative language, and what the writer would most likely agree with.",
  ],
  gamsat_compare: [
    "Stimulus: 2–4 short texts on one theme in parts, labelled I, II, III, IV (kind prose, poem, drama or lyrics per part). The body introduces them in one sentence.",
    "Across units, use a mix of modern, twentieth-century and pre-1900 English; when you write in an older register, keep it authentic to the period.",
    "Questions: 4–6; at least one question must compare the texts (e.g. \"Which text, I, II or III, …?\" or \"Texts I and III both suggest …\").",
  ],
  gamsat_short: [
    "Stimulus: kind quote, a proverb, aphorism or one- or two-sentence quotation with its attribution on the last line (e.g. \"— Chinese proverb\").",
    "Questions: 1–2, on what the statement implies, assumes or suggests.",
  ],
  gamsat_debate: [
    "Stimulus: kind debate. The body states the proposition being debated and says that each question is a comment from the debate.",
    "Questions: 5–9; each question is one comment (one to three sentences). Every question has exactly the options [\"For\", \"Against\", \"Neither\"] in that order, meaning the comment is best used for the proposition, against it, or neither (irrelevant, or equally usable by both sides).",
  ],
  gamsat_diagram: [
    "Stimulus: kind diagram. The body is one sentence framing the diagram; diagram is { \"svg\": \"<svg …>…</svg>\", \"caption\": \"…\" }, a clean black-on-white SVG (viewBox about 0 0 400 300, text at least 11px, no scripts, no external images).",
    "Draw a conceptual diagram, not a data chart: a 2×2 grid of two dimensions with items placed in it, a flow of ideas, a floor plan to match, or a symbolic arrangement.",
    "Questions: 1–3, needing the diagram to answer.",
  ],
  gamsat_data: [
    "Stimulus: kind prose, a social-science text (article extract, study summary or abstract, 150–400 words) and the study's results, as table_data { \"headers\": [...], \"rows\": [[...]], \"caption\": \"…\" } or as a chart in diagram (schema below).",
    ...scienceFigurePromptLines(),
    "Questions: 2–5; some on the argument, some needing the table, at least one needing both.",
  ],
  gamsat_science: [
    "Stimulus: kind science. The body describes an experiment, observation or model (120–350 words). Add at least one of: table_data { \"headers\", \"rows\", \"caption\" }; a chart in diagram (schema below); or a drawn diagram { \"svg\": \"<svg …>…</svg>\", \"caption\": \"…\" }. Prefer a chart for measured data or a curve.",
    ...scienceFigurePromptLines(),
    "Every question must be answerable without a calculator: choose numbers that can be worked by hand or estimated, and use answer options far enough apart to be told apart by estimation.",
    "Questions: 2–6; at least one question must need the data in the stimulus, not only background knowledge. Recall alone should never be enough.",
  ],
};

/** The system prompt for writing one unit in a GAMSAT style. */
export function unitSystemPrompt(
  style: GamsatStyle,
  o: { topicName: string; subtopicName: string; examContext?: string; difficultyInstruction?: string },
): string {
  const science = style === "gamsat_science";
  const chem = science && /organic|chem/i.test(o.topicName);
  return [
    "You write units for GAMSAT practice: a stimulus followed by multiple-choice questions, in the style of ACER's official GAMSAT papers, for graduate candidates applying to medicine.",
    "The difficulty must come from interpreting unfamiliar material, never from recalling facts the stimulus does not give.",
    "Original writing only — never reproduce published or copyrighted text, real exam questions, or real cartoons.",
    ...FORMAT[style],
    ...(science ? [SCIENCE_TWISTS[Math.floor(Math.random() * SCIENCE_TWISTS.length)]] : []),
    ...(chem ? ["Where a question needs a molecule drawn, give it in the question's structures as described below.", ...chemPromptLines({ subject: "GAMSAT Section 3" })] : []),
    "Each question: question (string), options (array of exactly 4 strings unless this format says otherwise), answer_index (0-based integer), solution (1–3 sentences pointing to the evidence or working), difficulty (integer 1–5), skills (array of the 1–3 ids, from this list only, for the kinds of thinking the question tests most: " + skillPromptList(skillSection(style)) + ")" + (chem ? ", and structures (array, [] when none)." : "."),
    "Exactly one defensible answer per question; plausible distractors; questions in the order a student should meet them.",
    o.difficultyInstruction || "Vary difficulty from 2 to 5.",
    "TARGET LEVEL (match this, including for questions marked easy, which are easy only relative to this level):",
    calibrationFor(style),
    "Return ONLY one JSON object, with nothing before or after it:",
    '{ "stimulus": { "title": "…", "kind": "…", "body": "…", "parts"?: [{ "label": "I", "kind": "…", "title"?: "…", "body": "…", "from_position"?: 3 }], "table_data"?: {…}, "graph"?: {…}, "diagram"?: {…} }, "questions": [ … ] }',
    ...(o.examContext ? ["Notes from the curriculum admin about the real assessment (follow them):", o.examContext] : []),
  ].join("\n");
}

type RawQ = Record<string, unknown>;
const validQuestion = (q: RawQ): boolean =>
  typeof q.question === "string" && q.question.trim() !== "" &&
  Array.isArray(q.options) && q.options.length >= 2 && q.options.every((o) => typeof o === "string") &&
  Number.isInteger(q.answer_index) && (q.answer_index as number) >= 0 && (q.answer_index as number) < q.options.length;

/**
 * Well-formed multiple-choice questions from model output, at most `max`.
 * With a skill `section`, each keeps only that list's skills, and a question
 * left with none is dropped like a malformed one.
 */
export function cleanQuestions(raw: unknown, max: number, section?: SkillSection): PassageQuestion[] {
  // position: the question's place as written (1-based), kept when earlier
  // ones are dropped so follow-on information still lines up.
  return (Array.isArray(raw) ? raw : [])
    .map((q, i) => ({ q, position: i + 1 }))
    .filter((x): x is { q: RawQ; position: number } => !!x.q && typeof x.q === "object" && validQuestion(x.q as RawQ))
    .map((x) => (section ? { ...x, skills: cleanSkills(x.q.skills, section) } : { ...x, skills: undefined }))
    .filter((x) => !section || (x.skills?.length ?? 0) > 0)
    .slice(0, max)
    .map(({ q, position, skills }) => ({
      ...q,
      position,
      skills,
      question: String(q.question).trim(),
      solution: typeof q.solution === "string" ? q.solution : undefined,
      difficulty: Number.isInteger(q.difficulty) ? Math.min(5, Math.max(1, q.difficulty as number)) : 3,
    })) as unknown as PassageQuestion[];
}

/** The figure a format is built on: a drawn diagram, a data table, or any table, graph or diagram for science. */
function hasRequiredFigure(style: GamsatStyle, s: Stimulus): boolean {
  if (style === "gamsat_diagram") return typeof s.diagram?.svg === "string";
  if (style === "gamsat_data") return !!(s.table_data || s.diagram?.figure);
  if (style === "gamsat_science") return !!(s.table_data || s.graph || s.diagram);
  return true;
}

/** A unit from the model's output, or null when it doesn't fit the style. */
export function parseUnit(style: GamsatStyle, raw: string): GamsatUnit | null {
  const spec = SPECS[style];
  const o = extractJsonObject(raw);
  if (!o) return null;
  const stimulus = sanitizeStimulus(o.stimulus);
  if (!stimulus || !spec.kinds.includes(stimulus.kind)) return null;
  if ((stimulus.parts?.length || 0) < spec.minParts) return null;
  if (!hasRequiredFigure(style, stimulus)) return null;
  const questions = cleanQuestions(o.questions, spec.maxQ, skillSection(style));
  if (style === "gamsat_debate" && questions.some((q) => JSON.stringify(q.options) !== JSON.stringify(questions[0].options))) return null;
  if (!questions.length) return null;
  return { stimulus, questions };
}

let anthropic: Anthropic | null = null;
function client(): Anthropic {
  if (!anthropic) {
    anthropic = new Anthropic({
      apiKey: process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY,
      baseURL: process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL || undefined,
    });
  }
  return anthropic;
}

/** One unit call must leave room for checking inside the 300 s function limit. */
const UNIT_MODEL_TIMEOUT_MS = 150_000;

export type AskContent = string | Array<{ type: "image"; source: { type: "url"; url: string } } | { type: "text"; text: string }>;

/** One call to the passage model; returns its text. Shared with the visual finder. */
export async function askUnitModel(system: string, content: AskContent): Promise<string> {
  const message = await client().beta.messages
    .stream({
      model: CLAUDE_PASSAGE_MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system,
      messages: [{ role: "user", content }],
    }, { timeout: UNIT_MODEL_TIMEOUT_MS, maxRetries: 1 })
    .finalMessage();
  if (message.stop_reason === "refusal") throw new Error("The model declined to write this unit");
  if (message.stop_reason === "max_tokens") throw new Error("Unit generation ran out of output tokens");
  return message.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
}

async function writeUnit(style: GamsatStyle, o: { topicName: string; subtopicName: string; examContext?: string; difficultyInstruction?: string }): Promise<GamsatUnit | null> {
  const system = unitSystemPrompt(style, o);
  const user = `Write one unit for practising "${o.subtopicName}" (topic: ${o.topicName}).`;
  let unit = parseUnit(style, await askUnitModel(system, user));
  if (!unit) unit = parseUnit(style, await askUnitModel(system, `${user}\n\nA previous attempt did not match the required JSON format or rules. Write a new, complete unit.`));
  return unit;
}

export type UnitRequest = { style: GamsatStyle; topicName: string; subtopicName: string; examContext?: string; difficultyInstruction?: string };

/** Write one unit, give it chemistry structures where needed, and check it. Null when too few questions survive. */
export async function produceUnit(o: UnitRequest): Promise<GamsatUnit | null> {
  const unit = await writeUnit(o.style, o);
  if (!unit) return null;
  let questions = unit.questions;
  if (o.style === "gamsat_science" && /organic|chem/i.test(o.topicName)) {
    const built = attachChemFigures(questions as Array<PassageQuestion & { structures?: unknown }>);
    if (built.problems.length) logger.info({ problems: built.problems }, "[gamsat-units] dropped questions with bad structures");
    questions = built.kept;
  }
  const verify = await filterVerifiedQuestions(questions, { stimulus: describeStimulus(unit.stimulus), strict: true, context: { style: o.style } });
  const kept = verify.kept.map((q, i) => ({ ...q, checks: { answer: verify.verdicts[i] ?? null, exam: null } }));
  return keepUnit(o.style, kept) ? { stimulus: unit.stimulus, questions: kept } : null;
}

type CheckedDeps = {
  write?: (o: UnitRequest) => Promise<GamsatUnit | null>;
  verify?: (q: { question: string; options: string[]; answer_index: number }, limits: { maxTokens?: number; timeoutMs?: number }, imageUrl?: string) => Promise<Verdict>;
  examAsk?: (system: string, user: string) => Promise<string>;
};

/**
 * Write one unit and check every question, dropping nothing: each question
 * carries its own answer verdict (null when the check failed), and `exam` is
 * the exam-likeness result or null when that check failed. The auto-check
 * gates (gamsat-gates.ts) decide what goes live.
 */
export async function produceUnitChecked(o: UnitRequest, deps: CheckedDeps = {}): Promise<{ unit: GamsatUnit; exam: ExamCheck[] | null } | null> {
  const unit = deps.write ? await deps.write(o) : await writeUnit(o.style, o);
  if (!unit) return null;
  let questions = unit.questions;
  if (o.style === "gamsat_science" && /organic|chem/i.test(o.topicName)) {
    questions = attachChemFigures(questions as Array<PassageQuestion & { structures?: unknown }>).kept;
  }
  const verify = deps.verify ?? verifyQuestionPayload;
  const stimulus = describeStimulus(unit.stimulus);
  const imageUrl = unit.stimulus.image_url;
  const checked = await Promise.all(questions.map(async (q) => {
    let answer: { verdict: string; explanation: string } | null = null;
    try {
      const extra = [q.graph ? describeGraph(q.graph) : "", describeChemDiagram(q.diagram)].filter(Boolean).join("\n\n");
      const v = await verify({ question: withStimulus(extra ? `${q.question}\n\n${extra}` : q.question, stimulus), options: q.options, answer_index: q.answer_index },
        { maxTokens: 6000, timeoutMs: 120_000 }, imageUrl);
      answer = { verdict: v.verdict, explanation: String(v.explanation ?? "") };
    } catch (err) {
      logger.warn({ err: (err as Error).message, style: o.style }, "[gamsat-units] answer check failed");
    }
    return { ...q, checks: { answer, exam: null } } as PassageQuestion;
  }));
  const full: GamsatUnit = { stimulus: unit.stimulus, questions: checked };
  let exam: ExamCheck[] | null = null;
  try {
    exam = await checkExamLikenessStrict(full, o.style, { ask: deps.examAsk, imageUrl });
  } catch (err) {
    logger.warn({ err: (err as Error).message, style: o.style }, "[gamsat-units] exam check failed");
  }
  return { unit: full, exam };
}

/**
 * Write, check and keep `units` units of one GAMSAT style, in parallel.
 * `onUnit` gets each kept unit as soon as it is ready, so a request cut off
 * by the time limit keeps what it finished. A unit that fails is skipped.
 */
export async function generateGamsatUnits(
  o: UnitRequest & { units: number },
  hooks: {
    produce?: (o: UnitRequest) => Promise<GamsatUnit | null>;
    onUnit?: (u: GamsatUnit) => Promise<void>;
    /** The exam-likeness check (tests pass a stub); it only adds flags, and its failure never blocks a unit. */
    examCheck?: (u: GamsatUnit, style: GamsatStyle) => Promise<(ExamCheck | null)[]>;
  } = {},
): Promise<GamsatUnit[]> {
  const produce = hooks.produce ?? produceUnit;
  const examCheck = hooks.examCheck ?? checkExamLikeness;
  const kept: GamsatUnit[] = [];
  await Promise.all(Array.from({ length: o.units }, async () => {
    try {
      const produced = await produce(o);
      if (!produced) return;
      let exams: (ExamCheck | null)[] = [];
      try { exams = await examCheck(produced, o.style); } catch (err) { logger.warn({ err: (err as Error).message }, "[gamsat-units] exam check failed"); }
      const unit: GamsatUnit = {
        ...produced,
        questions: produced.questions.map((q, i) => ({ ...q, checks: { answer: q.checks?.answer ?? null, exam: exams[i] ?? null } })),
      };
      if (hooks.onUnit) await hooks.onUnit(unit);
      kept.push(unit);
    } catch (err) {
      logger.warn({ err: (err as Error).message, style: o.style }, "[gamsat-units] unit failed");
    }
  }));
  return kept;
}
