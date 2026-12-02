// The automated quality gates a GAMSAT set must pass to go live as
// "auto-checked" (docs/superpowers/specs/2026-12-02-gamsat-autogen-design.md).
// Each question must have a confirmed answer and read like the real exam; the
// set must have the figure its format needs, not duplicate an existing
// passage, and keep enough questions. A set that fails goes to review.

import type { ExamCheck } from "./exam-likeness";
import type { PassageQuestion } from "./passages";
import { keepUnit, type GamsatStyle, type GamsatUnit } from "./gamsat-units";
import { sanitizeStimulus } from "./stimulus";

type Obj = Record<string, unknown>;

export const BLOCKING_FLAGS = [
  "below_reference_level", "too_easy_for_level", "answer_in_question", "ambiguous_best_answer",
  "stimulus_not_needed", "recall_not_reasoning", "giveaway_distractor",
] as const;
export const MIN_EXAM_SCORE = 3;
const DUPLICATE_OVERLAP = 0.8;
const DUPLICATE_CHARS = 300;
/** Minimum questions for a visual set (the finder writes 1–3 per image). */
const VISUAL_MIN = 1;

export type QuestionGate = { kept: boolean; reasons: string[] };
export type GateResult = { live: boolean; reasons: string[]; questions: QuestionGate[]; keptQuestions: PassageQuestion[] };

const normalise = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
const tokens = (s: unknown) => new Set(normalise(String(s ?? "").slice(0, DUPLICATE_CHARS)).split(" ").filter(Boolean));

/** Whether a stimulus repeats an existing one: the same title, or ≥ 80% token overlap in its opening 300 characters. */
export function isDuplicate(stimulus: { title?: string | null; body?: string | null }, existing: Array<{ title?: string | null; body?: string | null }>): boolean {
  const title = normalise(stimulus.title);
  const mine = tokens(stimulus.body);
  for (const e of existing) {
    if (title && title === normalise(e.title)) return true;
    const theirs = tokens(e.body);
    if (!mine.size || !theirs.size) continue;
    let shared = 0;
    for (const t of mine) if (theirs.has(t)) shared++;
    if (shared / (mine.size + theirs.size - shared) >= DUPLICATE_OVERLAP) return true;
  }
  return false;
}

/** Whether the set has the figure its format needs (and none was dropped as malformed). */
function figureOk(raw: Obj, style: GamsatStyle | "visual"): boolean {
  const s = (sanitizeStimulus(raw) || {}) as Obj;
  for (const k of ["table_data", "graph", "diagram"]) if (raw[k] && !s[k]) return false;
  const svg = typeof (s.diagram as Obj | undefined)?.svg === "string" && ((s.diagram as Obj).svg as string).trim().length > 0;
  const chart = !!(s.diagram as Obj | undefined)?.figure;
  if (style === "gamsat_science") return !!(s.table_data || s.graph || s.diagram);
  if (style === "gamsat_data") return !!(s.table_data || chart || s.graph);
  if (style === "gamsat_diagram") return svg;
  if (style === "visual") return !!s.image_url;
  return true;
}

/** Gate one produced set; `exam` is null when the exam check itself failed. */
export function gateUnit(unit: GamsatUnit, style: GamsatStyle | "visual", exam: ExamCheck[] | null,
  existing: Array<{ title?: string | null; body?: string | null }>): GateResult {
  const questions: QuestionGate[] = unit.questions.map((q, i) => {
    const reasons: string[] = [];
    const answer = ((q as Obj).checks as Obj | undefined)?.answer as { verdict?: string } | null | undefined;
    if (answer?.verdict !== "correct") reasons.push("answer");
    const e = exam?.[i];
    if (exam && e) {
      if (!(e.score >= MIN_EXAM_SCORE)) reasons.push("exam_score");
      for (const f of e.flags || []) if ((BLOCKING_FLAGS as readonly string[]).includes(f)) reasons.push(`flag:${f}`);
    }
    return { kept: reasons.length === 0, reasons };
  });
  const keptQuestions = unit.questions.filter((_, i) => questions[i].kept);
  const reasons: string[] = [];
  if (!exam) reasons.push("exam_check_failed");
  if (!figureOk(unit.stimulus as unknown as Obj, style)) reasons.push("figure");
  if (isDuplicate(unit.stimulus as { title?: string; body?: string }, existing)) reasons.push("duplicate");
  const enough = style === "visual" ? keptQuestions.length >= VISUAL_MIN : keepUnit(style, keptQuestions);
  if (!enough) reasons.push("too_few");
  return { live: reasons.length === 0, reasons, questions, keptQuestions };
}
