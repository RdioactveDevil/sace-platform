import { test } from "node:test";
import assert from "node:assert/strict";
import { filterVerifiedQuestions } from "../src/lib/verify-question.ts";
import { checkExamLikeness, cleanExamChecks, EXAM_FLAGS } from "../src/lib/exam-likeness.ts";
import { generateGamsatUnits, type GamsatUnit } from "../src/lib/gamsat-units.ts";
import { recheckDraft } from "../src/routes/science-figures.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

const q = (n: number) => ({ question: `Q${n}?`, options: ["a", "b", "c", "d"], answer_index: 0, skills: ["main_idea"] });
const unit = (): GamsatUnit => ({ stimulus: { kind: "prose", title: "", body: "A passage." } as GamsatUnit["stimulus"], questions: [q(1), q(2)] });

test("kept questions carry their answer verdict", async () => {
  const r = await filterVerifiedQuestions([q(1), q(2), q(3)], {
    strict: true,
    verify: async (x) => (x.question.includes("Q2") ? { verdict: "wrong_answer", correct_index: 1, explanation: "no" } : { verdict: "correct", correct_index: null, explanation: `ok ${x.question.slice(-3)}` }),
  });
  assert.deepEqual(r.kept.map((k) => k.question), ["Q1?", "Q3?"]);
  assert.deepEqual(r.verdicts, [{ verdict: "correct", explanation: "ok Q1?" }, { verdict: "correct", explanation: "ok Q3?" }]);
});

test("exam check maps one result per question", async () => {
  const out = await checkExamLikeness(unit(), "gamsat_text", {
    ask: async (system, user) => {
      assert.match(system, /recall_not_reasoning/);
      assert.match(user, /Q1\?/);
      return JSON.stringify({ questions: [{ score: 4, flags: [], note: "Fine." }, { score: 2, flags: ["giveaway_distractor"], note: "Option D is silly." }] });
    },
  });
  assert.deepEqual(out, [{ score: 4, flags: [], note: "Fine." }, { score: 2, flags: ["giveaway_distractor"], note: "Option D is silly." }]);
});

test("bad exam-check output is cleaned or null", async () => {
  assert.deepEqual(cleanExamChecks({ questions: [{ score: 9, flags: ["made_up", "too_wordy"], note: "x".repeat(300) }, { score: 0.4, flags: "no" }] }, 2), [
    { score: 5, flags: ["too_wordy"], note: "x".repeat(200) },
    { score: 1, flags: [], note: "" },
  ]);
  assert.deepEqual(await checkExamLikeness(unit(), "gamsat_text", { ask: async () => "not json" }), [null, null]);
  assert.deepEqual(await checkExamLikeness(unit(), "gamsat_text", { ask: async () => { throw new Error("down"); } }), [null, null]);
  assert.deepEqual(await checkExamLikeness(unit(), "gamsat_text", { ask: async () => JSON.stringify({ questions: [{ score: 3, flags: [] }] }) }), [null, null], "wrong count");
  assert.equal(EXAM_FLAGS.length, 8);
});

test("a failed exam check still saves the unit with exam null", async () => {
  const saved: GamsatUnit[] = [];
  await generateGamsatUnits({ style: "gamsat_text", topicName: "Prose", subtopicName: "Essays", units: 1 }, {
    produce: async () => ({ ...unit(), questions: unit().questions.map((x) => ({ ...x, checks: { answer: { verdict: "correct", explanation: "" }, exam: null } })) }),
    examCheck: async () => { throw new Error("down"); },
    onUnit: async (u) => { saved.push(u); },
  });
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].questions.map((x) => x.checks), [{ answer: { verdict: "correct", explanation: "" }, exam: null }, { answer: { verdict: "correct", explanation: "" }, exam: null }]);

  const ok: GamsatUnit[] = [];
  await generateGamsatUnits({ style: "gamsat_text", topicName: "Prose", subtopicName: "Essays", units: 1 }, {
    produce: async () => unit(),
    examCheck: async () => [{ score: 4, flags: [], note: "" }, null],
    onUnit: async (u) => { ok.push(u); },
  });
  assert.deepEqual(ok[0].questions.map((x) => x.checks?.exam), [{ score: 4, flags: [], note: "" }, null]);
});

test("re-check refreshes the stored answer check", async () => {
  const db: FakeDb = { tables: { draft_questions: [{ id: "d1", status: "pending", question: "Q?", options: ["a", "b"], answer_index: 0, checks: { answer: { verdict: "correct", explanation: "old" }, exam: { score: 4, flags: [], note: "" } } }] } };
  await recheckDraft(fakeSupabase(db), "d1", { verify: async () => ({ verdict: "wrong_answer", correct_index: 1, explanation: "new" }) });
  assert.deepEqual(db.tables.draft_questions[0].checks, { answer: { verdict: "wrong_answer", explanation: "new" }, exam: { score: 4, flags: [], note: "" } });
});

test("drafts still save before the checks column exists", async () => {
  const { insertPassageSets } = await import("../src/lib/passages.ts");
  const db: FakeDb = { tables: { passages: [], draft_questions: [] } };
  const fake = fakeSupabase(db);
  let calls = 0;
  const wrapped = new Proxy(fake, { get(t, k) {
    if (k !== "from") return Reflect.get(t, k);
    return (table: string) => {
      const qb = t.from(table);
      if (table !== "draft_questions") return qb;
      const insert = qb.insert.bind(qb);
      (qb as unknown as { insert: unknown }).insert = (rows: Record<string, unknown>[]) => {
        calls++;
        if (rows.some((r) => "checks" in r)) return Promise.resolve({ data: null, error: { message: "Could not find the 'checks' column of 'draft_questions'" } });
        return insert(rows);
      };
      return qb;
    };
  } }) as typeof fake;
  const rows = await insertPassageSets(wrapped, [{ passage: { kind: "prose", title: "", body: "x" }, questions: [{ ...q(1), checks: { answer: null, exam: null } }] }],
    { table: "draft_questions", subject: "GAMSAT Section 1", topic: "Prose", subtopic: "Essays", curriculumId: null, subtopicId: null, unitPositions: true });
  assert.equal(rows.length, 1);
  assert.equal(calls, 2);
  assert.equal(db.tables.draft_questions.length, 1);
  assert.equal("checks" in db.tables.draft_questions[0], false);
});
