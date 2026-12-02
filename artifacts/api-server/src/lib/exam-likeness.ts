// The exam-likeness check: does each question in a GAMSAT unit read like a
// real GAMSAT item? One model call per unit returns a 1–5 score, flags from a
// fixed list and a one-sentence note per question. It only informs the
// reviewer: it never drops a question, and a failure leaves the result null.
//
// The rubric is written from general knowledge of the GAMSAT format; no text
// from ACER or commercial prep materials is used.

import { askUnitModel, type GamsatUnit } from "./gamsat-units";
import type { GamsatStyle } from "./gamsat-units";
import { describeStimulus } from "./stimulus";
import { extractJsonObject } from "./json-latex";
import { calibrationFor } from "./gamsat-calibration";

export const EXAM_FLAGS = [
  "recall_not_reasoning",
  "giveaway_distractor",
  "answer_in_question",
  "too_easy_for_level",
  "too_wordy",
  "off_format",
  "stimulus_not_needed",
  "ambiguous_best_answer",
  "below_reference_level",
] as const;

export type ExamCheck = { score: number; flags: string[]; note: string };
type Ask = (system: string, user: string) => Promise<string>;

const STYLE_NOTES: Record<string, string> = {
  visual: "Section 1 visual: questions on an image (artwork, cartoon, photograph or poster), about what it suggests, its tone and its message.",
  gamsat_text: "Section 1 reading: questions about meaning, tone, attitude and the writer's purpose in a prose, poetry or drama passage.",
  gamsat_compare: "Section 1 comparing texts: questions that weigh two or more texts against each other.",
  gamsat_short: "Section 1 short stimulus: one quotation or aphorism with one or two interpretation questions.",
  gamsat_debate: "Section 1 debate: several speakers' views, with questions about who holds which position and how arguments relate.",
  gamsat_diagram: "Section 1 diagram: an infographic or diagram about a social or humanities theme.",
  gamsat_data: "Section 1 social-science data: tables or charts from a study, with questions on what the data do and don't show.",
  gamsat_science: "Section 3 science: a biology, chemistry or physics stimulus with data, where questions test reasoning from the stimulus at a first-year university level.",
};

export function examSystemPrompt(style: GamsatStyle): string {
  return [
    "You judge practice questions for the GAMSAT (Graduate Medical School Admissions Test).",
    `This unit's format: ${STYLE_NOTES[style] ?? "a GAMSAT unit."}`,
    "Real GAMSAT items are multiple choice with four options. They reward reasoning from the stimulus rather than memorised facts, every wrong option is plausible to a careless reader, stems are brief, and there is one clearly best answer.",
    "TARGET LEVEL (the level of ACER's official practice papers):",
    calibrationFor(style),
    "A score of 4 or 5 requires an item at that level.",
    "For each question give:",
    "  score: 1–5, how much it looks like a real GAMSAT item (5 = indistinguishable, 1 = nothing like it).",
    "  flags: any that apply, from exactly this list:",
    "    recall_not_reasoning: answerable from memorised facts without the stimulus.",
    "    giveaway_distractor: an option is obviously wrong or the odd one out.",
    "    answer_in_question: the stem gives the answer away.",
    "    too_easy_for_level: far easier than a graduate-entry exam item.",
    "    too_wordy: stem or options much longer than the exam's style.",
    "    off_format: doesn't look like this GAMSAT question type.",
    "    stimulus_not_needed: the stimulus plays no part in answering.",
    "    ambiguous_best_answer: two options are defensible.",
    "    below_reference_level: clearly easier or shallower than the target level (one-step recall, a stimulus that isn't needed, no data reading in a science unit, or distractors no careful candidate would choose).",
    "  note: one sentence a reviewer can act on (empty if nothing to say).",
    'Return ONLY JSON: {"questions":[{"score":4,"flags":[],"note":""}, ...]} with one entry per question, in order.',
  ].join("\n");
}

function unitText(unit: GamsatUnit): string {
  const qs = unit.questions.map((q, i) => `QUESTION ${i + 1}: ${q.question}\n${q.options.map((o, j) => `  ${"ABCD"[j] ?? j + 1}. ${o}`).join("\n")}\n  Marked answer: ${"ABCD"[q.answer_index] ?? q.answer_index + 1}`);
  return `STIMULUS:\n${describeStimulus(unit.stimulus)}\n\n${qs.join("\n\n")}`;
}

/** The model's answer, cleaned: known flags only, score 1–5, note ≤ 200 chars; null unless there is one entry per question. */
export function cleanExamChecks(raw: unknown, count: number): ExamCheck[] | null {
  const list = (raw as { questions?: unknown } | null)?.questions;
  if (!Array.isArray(list) || list.length !== count) return null;
  return list.map((e) => {
    const o = (e && typeof e === "object" ? e : {}) as Record<string, unknown>;
    const n = typeof o.score === "number" && Number.isFinite(o.score) ? o.score : 3;
    return {
      score: Math.min(5, Math.max(1, Math.round(n))),
      flags: Array.isArray(o.flags) ? [...new Set(o.flags.filter((f): f is string => (EXAM_FLAGS as readonly string[]).includes(f as string)))] : [],
      note: typeof o.note === "string" ? o.note.trim().slice(0, 200) : "",
    };
  });
}

/** One result per question (null for all when the check fails). */
export async function checkExamLikeness(unit: GamsatUnit, style: GamsatStyle, deps: { ask?: Ask } = {}): Promise<(ExamCheck | null)[]> {
  try {
    return await checkExamLikenessStrict(unit, style, deps);
  } catch {
    return unit.questions.map(() => null);
  }
}

/**
 * The exam check for auto-checked sets: it throws when the check itself fails
 * (no reply, unparseable, or the wrong number of results), so a failure is
 * never mistaken for "no flags". Visual sets pass the image.
 */
export async function checkExamLikenessStrict(unit: GamsatUnit, style: GamsatStyle | "visual", deps: { ask?: Ask; imageUrl?: string } = {}): Promise<ExamCheck[]> {
  const text = unitText(unit);
  const ask: Ask = deps.ask ?? ((system, user) => askUnitModel(system, deps.imageUrl ? [{ type: "image", source: { type: "url", url: deps.imageUrl } }, { type: "text", text: user }] : user));
  const checks = cleanExamChecks(extractJsonObject(await ask(examSystemPrompt(style as GamsatStyle), text)), unit.questions.length);
  if (!checks || checks.some((c) => !c)) throw new Error("The exam check gave no usable result");
  return checks as ExamCheck[];
}
