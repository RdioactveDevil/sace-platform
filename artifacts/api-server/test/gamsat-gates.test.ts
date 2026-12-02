import { test } from "node:test";
import assert from "node:assert/strict";
import { gateUnit, isDuplicate, BLOCKING_FLAGS, MIN_EXAM_SCORE } from "../src/lib/gamsat-gates.ts";
import { checkExamLikenessStrict } from "../src/lib/exam-likeness.ts";

type Obj = Record<string, unknown>;
const ok = { verdict: "correct", explanation: "" };
const q = (n: number, answer: Obj | null = ok): Obj => ({ question: `Q${n}?`, options: ["a", "b", "c", "d"], answer_index: 0, solution: "s", difficulty: 3, skills: ["inference"], checks: { answer, exam: null } });
const exam = (score = 4, flags: string[] = []) => ({ score, flags, note: "" });
const prose = { title: "A walk", kind: "prose", body: "The river ran past the old mill while the town slept." };
const unit = (n: number, stimulus: Obj = prose) => ({ stimulus, questions: Array.from({ length: n }, (_, i) => q(i + 1)) }) as never;

test("the blocking flags and score are as the spec says", () => {
  assert.deepEqual([...BLOCKING_FLAGS].sort(), ["ambiguous_best_answer", "answer_in_question", "below_reference_level", "giveaway_distractor", "recall_not_reasoning", "stimulus_not_needed", "too_easy_for_level"]);
  assert.equal(MIN_EXAM_SCORE, 3);
});

test("a clean set goes live", () => {
  const r = gateUnit(unit(4), "gamsat_text", [exam(), exam(), exam(), exam()], []);
  assert.equal(r.live, true);
  assert.equal(r.keptQuestions.length, 4);
  assert.deepEqual(r.reasons, []);
});

test("blocking flags and low scores drop questions; too_wordy alone doesn't", () => {
  const r = gateUnit(unit(4), "gamsat_text", [exam(), exam(4, ["below_reference_level"]), exam(2), exam(4, ["too_wordy"])], []);
  assert.deepEqual(r.keptQuestions.map((x) => x.question), ["Q1?", "Q4?"]);
  assert.deepEqual(r.questions[1].reasons, ["flag:below_reference_level"]);
  assert.deepEqual(r.questions[2].reasons, ["exam_score"]);
  assert.deepEqual(r.questions[3], { kept: true, reasons: [] });
  assert.equal(r.live, false);
  assert.ok(r.reasons.includes("too_few"));
});

test("an unverified or wrong answer drops the question", () => {
  const u = unit(4) as unknown as { questions: Obj[] };
  u.questions[0] = q(1, null);
  u.questions[1] = q(2, { verdict: "wrong_answer", explanation: "" });
  const r = gateUnit(u as never, "gamsat_text", [exam(), exam(), exam(), exam()], []);
  assert.deepEqual(r.questions.map((x) => x.reasons), [["answer"], ["answer"], [], []]);
});

test("a failed exam check queues the set", () => {
  const r = gateUnit(unit(4), "gamsat_text", null, []);
  assert.equal(r.live, false);
  assert.ok(r.reasons.includes("exam_check_failed"));
});

test("figures are required where the format needs them", () => {
  const sci = { title: "Enzyme rates", kind: "science", body: "An experiment measured rates." };
  assert.ok(gateUnit(unit(3, sci), "gamsat_science", [exam(), exam(), exam()], []).reasons.includes("figure"));
  const withTable = { ...sci, table_data: { headers: ["T", "rate"], rows: [["10", "2"], ["20", "4"]], caption: "Rates" } };
  assert.equal(gateUnit(unit(3, withTable), "gamsat_science", [exam(), exam(), exam()], []).reasons.includes("figure"), false);
  const diag = { title: "Grid", kind: "diagram", body: "A grid.", diagram: { svg: "", caption: "x" } };
  assert.ok(gateUnit(unit(2, diag), "gamsat_diagram", [exam(), exam()], []).reasons.includes("figure"));
  const data = { title: "Survey", kind: "prose", body: "A study found things." };
  assert.ok(gateUnit(unit(3, data), "gamsat_data", [exam(), exam(), exam()], []).reasons.includes("figure"));
});

test("near-duplicates are caught", () => {
  assert.equal(isDuplicate({ title: "A Walk!", body: "x" }, [{ title: "a walk", body: "y" }]), true);
  const base = "the committee examined whether a modest tax on sugary drinks would change what families buy and found a small but steady fall in purchases across every income group over two years";
  const near = base.replace("modest", "small").replace("steady", "lasting");
  assert.equal(isDuplicate({ title: "One", body: near }, [{ title: "Two", body: base }]), true);
  assert.equal(isDuplicate({ title: "One", body: "a poem about the sea at night and the gulls that wheel" }, [{ title: "Two", body: base }]), false);
  assert.ok(gateUnit(unit(4), "gamsat_text", [exam(), exam(), exam(), exam()], [{ title: "a walk", body: "" }]).reasons.includes("duplicate"));
});

test("the strict exam check reports its own failure", async () => {
  const u = unit(2);
  await assert.rejects(checkExamLikenessStrict(u, "gamsat_text", { ask: async () => { throw new Error("down"); } }));
  await assert.rejects(checkExamLikenessStrict(u, "gamsat_text", { ask: async () => "not json" }));
  const good = await checkExamLikenessStrict(u, "gamsat_text", { ask: async () => JSON.stringify({ questions: [{ score: 4, flags: [] }, { score: 3, flags: ["too_wordy"] }] }) });
  assert.equal(good.length, 2);
});

test("produceUnitChecked keeps every question with its own verdict", async () => {
  const { produceUnitChecked } = await import("../src/lib/gamsat-units.ts");
  const written = { stimulus: prose, questions: [1, 2, 3].map((n) => ({ question: `Q${n}?`, options: ["a", "b", "c", "d"], answer_index: 0, solution: "s", difficulty: 3, skills: ["inference"] })) };
  const r = await produceUnitChecked({ style: "gamsat_text", topicName: "Prose", subtopicName: "Modern" }, {
    write: async () => written as never,
    verify: async (x) => (x.question.includes("Q2") ? { verdict: "wrong_answer", correct_index: 1, explanation: "no" } : { verdict: "correct", correct_index: null, explanation: "ok" }) as never,
    examAsk: async () => JSON.stringify({ questions: [{ score: 4, flags: [] }, { score: 4, flags: [] }, { score: 2, flags: [] }] }),
  });
  assert.ok(r);
  assert.equal(r!.unit.questions.length, 3, "nothing is dropped before gating");
  assert.deepEqual(r!.unit.questions.map((x) => ((x as Obj).checks as Obj).answer && (((x as Obj).checks as Obj).answer as Obj).verdict), ["correct", "wrong_answer", "correct"]);
  assert.deepEqual(r!.exam!.map((e) => e.score), [4, 4, 2]);
  const failing = await produceUnitChecked({ style: "gamsat_text", topicName: "Prose", subtopicName: "Modern" }, {
    write: async () => written as never, verify: async () => ({ verdict: "correct", correct_index: null, explanation: "" }) as never, examAsk: async () => { throw new Error("down"); },
  });
  assert.equal(failing!.exam, null);
});
