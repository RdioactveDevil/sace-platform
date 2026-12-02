import { test } from "node:test";
import assert from "node:assert/strict";
import { MOCK_BLUEPRINT, mockFill, suggestMock, roomFor, sectionOf } from "../src/lib/mock-papers.ts";
import { publishUnit } from "../src/lib/unit-publish.ts";
import { reviewTheme, pickTheme } from "../src/lib/writing-themes.ts";
import { imageAlreadyUsed } from "../src/lib/visual-stimulus.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

type Obj = Record<string, unknown>;
const ok = { answer: { verdict: "correct", explanation: "" }, exam: { score: 4, flags: [], note: "" } };
const draft = (id: string, passage: string, pos: number, extra: Obj = {}): Obj => ({
  id, subject: "GAMSAT Section 1", topic: "Poetry", subtopic: "Modern", subtopic_id: "s1", curriculum_id: "c1",
  question: `Q ${id}?`, options: ["a", "b", "c", "d"], answer_index: 0, solution: "why", difficulty: 3, status: "pending",
  passage_id: passage, set_position: pos, skills: ["main_idea"], decision: "approve", checks: ok, ...extra,
});
export const mockWorld = (): FakeDb => ({ tables: {
  curricula: [{ id: "c1", name: "GAMSAT Section 1", level_label: "GAMSAT" }],
  curriculum_topics: [{ id: "t1", curriculum_id: "c1", name: "Poetry", question_style: "gamsat_text" }],
  curriculum_subtopics: [{ id: "s1", topic_id: "t1", curriculum_id: "c1", name: "Modern" }],
  passages: [
    { id: "p1", curriculum_id: "c1", kind: "poem", body: "A poem.", title: "One", source_url: null },
    { id: "p2", curriculum_id: "c1", kind: "poem", body: "Another.", title: "Two", source_url: null },
  ],
  draft_questions: [
    draft("a1", "p1", 1), draft("a2", "p1", 2), draft("a3", "p1", 3),
    draft("b1", "p2", 1), draft("b2", "p2", 2), draft("b3", "p2", 3),
  ],
  questions: [],
  mock_papers: [
    { id: "mA", name: "Mock A", status: "draft", blueprint: MOCK_BLUEPRINT, fill_version: 0, theme_a_id: null, theme_b_id: null },
    { id: "mB", name: "Mock B", status: "draft", blueprint: MOCK_BLUEPRINT, fill_version: 0, theme_a_id: null, theme_b_id: null },
  ],
  mock_passages: [],
  mock_questions: [],
  writing_themes: [],
} });

test("the blueprint totals the real section lengths", () => {
  const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
  assert.equal(sum(MOCK_BLUEPRINT.s1), 62);
  assert.equal(sum(MOCK_BLUEPRINT.s3), 75);
  assert.equal(MOCK_BLUEPRINT.s1.Poetry, 7);
  assert.equal(sectionOf("GAMSAT Section 3"), "s3");
  assert.equal(sectionOf("Chemistry"), null);
});

test("a unit published to a mock lands in the mock tables, not the bank", async () => {
  const w = mockWorld();
  const r = await publishUnit(fakeSupabase(w), "p1", "rev", "mA");
  assert.deepEqual(r, { status: 200, body: { published: 3, destination: "mA" } });
  assert.equal(w.tables.questions.length, 0);
  assert.deepEqual(w.tables.mock_questions.map((q) => [q.paper_id, q.section, q.topic, q.set_position, q.source_draft_id]), [["mA", "s1", "Poetry", 1, "a1"], ["mA", "s1", "Poetry", 2, "a2"], ["mA", "s1", "Poetry", 3, "a3"]]);
  assert.equal(w.tables.mock_passages.length, 1);
  assert.equal(w.tables.mock_questions[0].mock_passage_id, w.tables.mock_passages[0].id);
  assert.deepEqual(w.tables.draft_questions.filter((d) => d.passage_id === "p1" || d.published_to).map((d) => [d.id, d.status, d.published_to]).slice(0, 3), [["a1", "approved", "mA"], ["a2", "approved", "mA"], ["a3", "approved", "mA"]]);
  const fill = await mockFill(fakeSupabase(w), "mA");
  assert.equal(fill.s1.Poetry, 3);
  assert.equal(w.tables.mock_papers[0].fill_version, 1);
});

test("mock content leaves practice", async () => {
  const w = mockWorld();
  w.tables.passages[0].source_url = "https://loc.gov/item/1";
  await publishUnit(fakeSupabase(w), "p1", "rev", "mA");
  assert.equal(w.tables.passages.find((p) => p.id === "p1"), undefined, "the original stimulus row is deleted");
  assert.equal(await imageAlreadyUsed(fakeSupabase(w), "https://loc.gov/item/1"), true, "the finder still knows the image is used");
  w.tables.writing_themes.push({ id: "th1", task: "A", theme: "Held", status: "approved", mock_paper_id: "mA", quotes: [] }, { id: "th2", task: "A", theme: "Open", status: "approved", mock_paper_id: null, quotes: [] });
  w.tables.writing_attempts = [];
  for (let i = 0; i < 5; i++) assert.match((await pickTheme(fakeSupabase(w), "A", "u", () => 0))!.prompt, /^Open/);
});

test("a full topic refuses more", async () => {
  const w = mockWorld();
  // Poetry blueprint is 7, so 9 at most: fill to 6, leaving room for one 3-question unit.
  for (let i = 0; i < 6; i++) w.tables.mock_questions.push({ id: `x${i}`, paper_id: "mA", section: "s1", topic: "Poetry", question: "q", options: [], answer_index: 0, difficulty: 3 });
  const db = fakeSupabase(w);
  const [a, b] = await Promise.all([publishUnit(db, "p1", "r1", "mA"), publishUnit(db, "p2", "r2", "mA")]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const fill = await mockFill(fakeSupabase(w), "mA");
  assert.ok(fill.s1.Poetry <= 9, `Poetry has ${fill.s1.Poetry}`);
  const loser = a.status === 409 ? a : b;
  assert.match(String(loser.body.error), /Mock A already has|try again/i);
  // The loser's unit is back in the queue, untouched.
  const loserPassage = a.status === 409 ? "p1" : "p2";
  assert.ok(w.tables.draft_questions.filter((d) => d.passage_id === loserPassage).every((d) => d.status === "pending"));
});

test("a below-reference item can't go into a mock but can go to the bank", async () => {
  const w = mockWorld();
  w.tables.draft_questions[1].checks = { answer: ok.answer, exam: { score: 2, flags: ["below_reference_level"], note: "" } };
  const r = await publishUnit(fakeSupabase(w), "p1", "rev", "mA");
  assert.equal(r.status, 409);
  assert.match(String(r.body.error), /Question 2 is easier than the reference level/);
  assert.equal(w.tables.mock_questions.length, 0);
  assert.equal((await publishUnit(fakeSupabase(w), "p1", "rev", "bank")).status, 200);
  assert.equal(w.tables.questions.length, 3);
});

test("the suggestion is the mock furthest below blueprint", () => {
  const papers = [
    { id: "mA", status: "draft", fill: { s1: { Poetry: 5 }, s3: {} }, blueprint: MOCK_BLUEPRINT },
    { id: "mB", status: "draft", fill: { s1: { Poetry: 1 }, s3: {} }, blueprint: MOCK_BLUEPRINT },
    { id: "mC", status: "live", fill: { s1: { Poetry: 0 }, s3: {} }, blueprint: MOCK_BLUEPRINT },
  ];
  assert.equal(suggestMock(papers as never, "s1", "Poetry"), "mB");
  assert.equal(roomFor({ s1: { Poetry: 7 }, s3: {} } as never, MOCK_BLUEPRINT, "s1", "Poetry", 2), true);
  assert.equal(roomFor({ s1: { Poetry: 8 }, s3: {} } as never, MOCK_BLUEPRINT, "s1", "Poetry", 2), false);
});

test("a theme is approved straight into a mock slot once", async () => {
  const w = mockWorld();
  const quotes = [1, 2, 3, 4].map((i) => ({ text: `q${i}`, attribution: `p${i}`, verified: true, source_url: `https://en.wikiquote.org/wiki/P${i}` }));
  w.tables.writing_themes.push({ id: "t1", task: "A", theme: "Power", status: "draft", quotes, mock_paper_id: null }, { id: "t2", task: "A", theme: "Truth", status: "draft", quotes, mock_paper_id: null }, { id: "t3", task: "A", theme: "Done", status: "approved", quotes, mock_paper_id: null });
  const db = fakeSupabase(w);
  assert.equal((await reviewTheme(db, "t1", { status: "approved", mock: { paperId: "mA", task: "A" } }, "rev")).status, 200);
  assert.equal(w.tables.writing_themes[0].mock_paper_id, "mA");
  assert.equal(w.tables.mock_papers[0].theme_a_id, "t1");
  assert.equal((await reviewTheme(db, "t2", { status: "approved", mock: { paperId: "mA", task: "A" } }, "rev")).status, 409, "slot already filled");
  assert.equal((await reviewTheme(db, "t3", { status: "approved", mock: { paperId: "mB", task: "A" } }, "rev")).status, 409, "an already-approved practice theme can't be held back");
  assert.equal((await reviewTheme(db, "t2", { status: "approved", mock: { paperId: "mB", task: "B" } }, "rev")).status, 400, "task must match the theme");
});

import { listMocks, createMock } from "../src/lib/mock-papers.ts";

test("only admins create mocks, and the list shows each paper's fill", async () => {
  const w = mockWorld();
  const db = fakeSupabase(w);
  assert.equal((await createMock(db, { isAdmin: false }, { name: "Mock C" })).status, 403);
  assert.equal((await createMock(db, { isAdmin: true }, { name: "" })).status, 400);
  const r = await createMock(db, { isAdmin: true }, { name: "Mock C" });
  assert.equal(r.status, 200);
  assert.deepEqual(w.tables.mock_papers[2].blueprint, MOCK_BLUEPRINT);
  await publishUnit(db, "p1", "rev", "mA");
  const list = await listMocks(db);
  const a = list.find((p) => p.id === "mA")!;
  assert.equal(a.fill.s1.Poetry, 3);
  assert.equal(a.name, "Mock A");
});

import { decideDraft } from "../src/lib/unit-publish.ts";

test("a single question can be approved straight into a mock", async () => {
  const w = mockWorld();
  w.tables.draft_questions.push(draft("solo", null as unknown as string, 1, { passage_id: null, set_position: null, decision: null }));
  const r = await decideDraft(fakeSupabase(w), "solo", { decision: "approve", destination: "mB" }, "rev");
  assert.deepEqual(r, { status: 200, body: { decision: "approve", published: 1, destination: "mB" } });
  assert.equal(w.tables.mock_questions.length, 1);
  assert.equal(w.tables.mock_questions[0].mock_passage_id, null);
  assert.equal(w.tables.questions.length, 0);
  assert.equal(w.tables.draft_questions.find((d) => d.id === "solo")!.published_to, "mB");
});

import { paperReady, orderItems, publishPaper, mockItemStats } from "../src/lib/mock-papers.ts";

const fullFill = () => ({ s1: { ...MOCK_BLUEPRINT.s1 }, s3: { ...MOCK_BLUEPRINT.s3 }, bands: { easy: 0, medium: 0, hard: 0 }, themes: { A: true, B: true } });

test("a paper publishes only when both sections are exactly full and both themes are set", () => {
  assert.deepEqual(paperReady(fullFill(), MOCK_BLUEPRINT), { ok: true, reasons: [] });
  const f = fullFill();
  f.s1.Poetry = 4; f.s1.Prose = 22; // still 62, but Poetry is 3 short
  f.themes.B = false;
  const r = paperReady(f, MOCK_BLUEPRINT);
  assert.equal(r.ok, false);
  assert.deepEqual(r.reasons, ["Poetry has 4 (needs 5–9)", "Prose has 22 (needs 17–21)", "No Task B theme yet"]);
  const g = fullFill();
  g.s1.Prose = 17; g.s3.Biology = 31;
  assert.deepEqual(paperReady(g, MOCK_BLUEPRINT).reasons, ["Section 1 has 60 of 62 questions", "Section 3 has 76 of 75 questions"]);
});

test("item order is stable, keeps units whole and spreads topics", () => {
  const units = [
    { key: "u1", section: "s1", topic: "Prose", questionIds: ["a", "b", "c"] },
    { key: "u2", section: "s1", topic: "Prose", questionIds: ["d", "e"] },
    { key: "u3", section: "s1", topic: "Poetry", questionIds: ["f"] },
    { key: "u4", section: "s1", topic: "Poetry", questionIds: ["g", "h"] },
    { key: "u5", section: "s1", topic: "Arguments", questionIds: ["i"] },
    { key: "u6", section: "s3", topic: "Biology", questionIds: ["x", "y"] },
  ] as const;
  const one = orderItems(units as never, "mA"), two = orderItems(units as never, "mA");
  assert.deepEqual(one, two);
  assert.deepEqual(one.s3, ["x", "y"]);
  assert.equal(one.s1.length, 9);
  // Units stay whole: each unit's ids are next to each other, in order.
  for (const u of units.filter((u) => u.section === "s1")) {
    const at = one.s1.indexOf(u.questionIds[0]);
    assert.deepEqual(one.s1.slice(at, at + u.questionIds.length), [...u.questionIds]);
  }
  // No two neighbouring units share a topic (possible here).
  const topicOf = (id: string) => units.find((u) => (u.questionIds as readonly string[]).includes(id))!.topic;
  const unitStarts = units.filter((u) => u.section === "s1").map((u) => [one.s1.indexOf(u.questionIds[0]), u.topic] as const).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < unitStarts.length; i++) assert.notEqual(unitStarts[i][1], unitStarts[i - 1][1], `units ${i - 1} and ${i} share ${topicOf(one.s1[unitStarts[i][0]])}`);
});

test("a live paper takes no more content", async () => {
  const w = mockWorld();
  w.tables.mock_papers[0].status = "live";
  const r = await publishUnit(fakeSupabase(w), "p1", "rev", "mA");
  assert.equal(r.status, 409);
  assert.match(String(r.body.error), /already published/);
});

test("publishing a ready paper fixes its order", async () => {
  const w = mockWorld();
  w.tables.mock_papers[0].theme_a_id = "ta"; w.tables.mock_papers[0].theme_b_id = "tb";
  let n = 0;
  for (const [sec, topics] of Object.entries(MOCK_BLUEPRINT) as Array<["s1" | "s3", Record<string, number>]>) {
    for (const [topic, count] of Object.entries(topics)) for (let i = 0; i < count; i++) w.tables.mock_questions.push({ id: `q${n++}`, paper_id: "mA", section: sec, topic, set_position: 1, mock_passage_id: null, question: "q", options: [], answer_index: 0, difficulty: 3 });
  }
  assert.equal((await publishPaper(fakeSupabase(w), { isAdmin: false }, "mA")).status, 403);
  const r = await publishPaper(fakeSupabase(w), { isAdmin: true }, "mA");
  assert.equal(r.status, 200);
  const paper = w.tables.mock_papers[0];
  assert.equal(paper.status, "live");
  assert.equal((paper.item_order as { s1: string[] }).s1.length, 62);
  assert.equal((paper.item_order as { s3: string[] }).s3.length, 75);
  assert.equal((await publishPaper(fakeSupabase(w), { isAdmin: true }, "mB")).status, 409);
});

test("item stats come from finished first attempts of non-staff only", async () => {
  const w = mockWorld();
  w.tables.mock_questions.push({ id: "q1", paper_id: "mA", section: "s1", topic: "Prose", answer_index: 2, question: "q", options: [] });
  w.tables.profiles = [{ id: "u1" }, { id: "u2" }, { id: "staff", is_gamsat_reviewer: true }];
  w.tables.mock_attempts = [
    { id: "a1", user_id: "u1", paper_id: "mA", sitting: "reasoning", first_attempt: true, finished_at: "x", answers: { q1: { choice: 2 } } },
    { id: "a2", user_id: "u2", paper_id: "mA", sitting: "reasoning", first_attempt: true, finished_at: "x", answers: { q1: { choice: 0 } } },
    { id: "a3", user_id: "u2", paper_id: "mA", sitting: "reasoning", first_attempt: false, finished_at: "x", answers: { q1: { choice: 2 } } },
    { id: "a4", user_id: "staff", paper_id: "mA", sitting: "reasoning", first_attempt: true, finished_at: "x", answers: { q1: { choice: 2 } } },
  ];
  const s = await mockItemStats(fakeSupabase(w), "mA");
  assert.deepEqual(s.q1, { attempts: 2, correct: 1, p: 0.5, tooEasy: false });
});
