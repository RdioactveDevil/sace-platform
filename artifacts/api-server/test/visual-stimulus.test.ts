import { test } from "node:test";
import assert from "node:assert/strict";
import { parseScreenVerdict, creditFor, parseCandidate, useCandidate, findTen, type ScreenVerdict, type UnitTarget } from "../src/lib/visual-stimulus.ts";
import type { Candidate } from "../src/lib/stimulus-sources.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

const A: Candidate = {
  source: "loc", sourceId: "97514880", title: "The political cartoon for the year 1775", creator: "Unknown", date: "1775",
  imageUrl: "https://tile.loc.gov/storage-services/service/pnp/ppmsca/33500/33531v.jpg",
  thumbUrl: "https://tile.loc.gov/storage-services/service/pnp/ppmsca/33500/33531_150px.jpg",
  sourceUrl: "https://www.loc.gov/item/97514880/", licence: "no_known_restrictions",
};
const B: Candidate = { ...A, sourceId: "2", title: "Bottled politics", sourceUrl: "https://www.loc.gov/item/2/", imageUrl: "https://tile.loc.gov/x/2.jpg" };
const PASS: ScreenVerdict = { pass: true, reason: "Clear satirical cartoon", alt_text: "Britannia rides a carriage pulled by horses." };
const TARGET: UnitTarget = { subject: "GAMSAT Section 1", topic: "Visual", subtopic: "Cartoons", curriculumId: "c-1", subtopicId: "s-1", topicCode: "VIS" };
const twoQuestions = async () => [
  { question: "What does the cartoonist suggest?", options: ["a", "b", "c", "d"], answer_index: 0, solution: "s", difficulty: 3 },
  { question: "What is the tone?", options: ["a", "b", "c", "d"], answer_index: 1, solution: "s", difficulty: 3 },
];
const image = () => new Response(new Uint8Array([0xff, 0xd8, 0xff]), { status: 200, headers: { "content-type": "image/jpeg" } });

test("screen verdicts parse", () => {
  assert.deepEqual(parseScreenVerdict('Here: {"pass": true, "reason": "ok", "alt_text": "A man."}'), { pass: true, reason: "ok", alt_text: "A man." });
  assert.equal(parseScreenVerdict("I think it is fine."), null);
  assert.equal(parseScreenVerdict('{"pass": "yes"}'), null);
});

test("credits come from the collection's own details", () => {
  assert.equal(creditFor(A), "Unknown, The political cartoon for the year 1775, 1775. Library of Congress. No known restrictions on publication.");
  assert.equal(creditFor({ ...A, source: "aic", creator: undefined, date: undefined, licence: "public_domain" }), "The political cartoon for the year 1775. Art Institute of Chicago. Public domain.");
});

test("only images from the collections' own image hosts are accepted", () => {
  assert.ok(parseCandidate(A));
  assert.equal(parseCandidate({ ...A, imageUrl: "https://evil.example.com/x.jpg" }), null);
  assert.equal(parseCandidate({ ...A, imageUrl: "http://tile.loc.gov/x.jpg" }), null);
  assert.equal(parseCandidate({ ...A, licence: "cc_by_sa" }), null);
  assert.equal(parseCandidate({ ...A, source: "met" }), null);
});

test("use skips a candidate whose image download fails", async () => {
  const db: FakeDb = { tables: {} };
  const r = await useCandidate(fakeSupabase(db), A, PASS, TARGET, { fetchImpl: (async () => new Response("no", { status: 403 })) as typeof fetch, writeUnit: twoQuestions });
  assert.equal(r.ok, false);
  assert.equal((db.tables.passages || []).length, 0);
  assert.equal((db.tables.draft_questions || []).length, 0);
  assert.deepEqual(db.files || {}, {});
});

test("use refuses non-image downloads", async () => {
  const db: FakeDb = { tables: {} };
  const html = (async () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } })) as typeof fetch;
  const r = await useCandidate(fakeSupabase(db), A, PASS, TARGET, { fetchImpl: html, writeUnit: twoQuestions });
  assert.equal(r.ok, false);
  assert.deepEqual(db.files || {}, {});
});

test("use removes the stored image when no questions survive", async () => {
  const db: FakeDb = { tables: {} };
  const r = await useCandidate(fakeSupabase(db), A, PASS, TARGET, { fetchImpl: (async () => image()) as typeof fetch, writeUnit: async () => [] });
  assert.equal(r.ok, false);
  assert.deepEqual(db.files, {});
  assert.equal((db.tables.passages || []).length, 0);
});

test("a used image lands in the review queue with its credit", async () => {
  const db: FakeDb = { tables: {} };
  const r = await useCandidate(fakeSupabase(db), A, PASS, TARGET, { fetchImpl: (async () => image()) as typeof fetch, writeUnit: twoQuestions });
  assert.deepEqual(r, { ok: true, questions: 2 });
  const [p] = db.tables.passages;
  assert.equal(p.kind, "image");
  assert.equal(p.licence, "no_known_restrictions");
  assert.equal(p.credit, creditFor(A));
  assert.equal(p.source_url, A.sourceUrl);
  assert.equal(p.alt_text, PASS.alt_text);
  assert.match(String(p.image_url), /^https:\/\/fake\.supabase\.co\/.+\/question-images\/gamsat\/loc-97514880-[a-z0-9]{6,}\.jpg$/);
  assert.equal(db.tables.draft_questions.length, 2);
  assert.ok(db.tables.draft_questions.every((q) => q.status === "pending" && q.passage_id === p.id));
  assert.deepEqual(db.tables.draft_questions.map((q) => q.set_position), [1, 2]);
});

test("find ten skips images already used", async () => {
  const db: FakeDb = { tables: { passages: [{ id: "p0", kind: "image", body: "", source_url: A.sourceUrl }] } };
  const r = await findTen(fakeSupabase(db), "cartoon", "", TARGET, {
    search: async () => [A, B],
    screen: async () => PASS,
    fetchImpl: (async () => image()) as typeof fetch,
    writeUnit: twoQuestions,
  });
  assert.equal(r.added, 1);
  assert.deepEqual(r.skipped, [{ sourceUrl: A.sourceUrl, reason: "already used" }]);
});

test("find ten skips images that fail screening and stops at ten", async () => {
  const many = Array.from({ length: 14 }, (_, i) => ({ ...B, sourceId: `m${i}`, sourceUrl: `https://www.loc.gov/item/m${i}/`, imageUrl: `https://tile.loc.gov/x/m${i}.jpg` }));
  const db: FakeDb = { tables: {} };
  const r = await findTen(fakeSupabase(db), "cartoon", "", TARGET, {
    search: async () => many,
    screen: async (c) => (c.sourceId === "m0" ? { ...PASS, pass: false, reason: "caricature" } : PASS),
    fetchImpl: (async () => image()) as typeof fetch,
    writeUnit: twoQuestions,
  });
  assert.equal(r.added, 10);
  assert.deepEqual(r.skipped[0], { sourceUrl: "https://www.loc.gov/item/m0/", reason: "caricature" });
});

test("a subtopic resolves to its subject and topic names, only within its own subject", async () => {
  const { resolveTarget } = await import("../src/lib/visual-stimulus.ts");
  const db: FakeDb = { tables: {
    curricula: [{ id: "c-1", name: "GAMSAT Section 1" }, { id: "c-2", name: "Year 6 English" }],
    curriculum_topics: [{ id: "t-1", curriculum_id: "c-1", name: "Visual" }],
    curriculum_subtopics: [{ id: "s-1", topic_id: "t-1", curriculum_id: "c-1", name: "Cartoons" }],
  } };
  const admin = fakeSupabase(db);
  assert.deepEqual(await resolveTarget(admin, "c-1", "s-1"), { subject: "GAMSAT Section 1", topic: "Visual", subtopic: "Cartoons", curriculumId: "c-1", subtopicId: "s-1", topicCode: "s-1" });
  assert.equal(await resolveTarget(admin, "c-2", "s-1"), null);
  assert.equal(await resolveTarget(admin, "c-1", "nope"), null);
});

test("a file left behind by an earlier failed attempt doesn't block the image", async () => {
  const db: FakeDb = { tables: {}, files: { "question-images/gamsat/loc-97514880.jpg": "stale" } };
  const r = await useCandidate(fakeSupabase(db), A, PASS, TARGET, { fetchImpl: (async () => image()) as typeof fetch, writeUnit: twoQuestions });
  assert.equal(r.ok, true);
});

test("use refuses an image over 15 MB before reading it, and downloads with a time limit", async () => {
  const db: FakeDb = { tables: {} };
  let signal: AbortSignal | undefined;
  const big = (async (_u: string | URL, init?: RequestInit) => {
    signal = init?.signal ?? undefined;
    return new Response(new ReadableStream({ pull() { throw new Error("body was read"); } }), { status: 200, headers: { "content-type": "image/jpeg", "content-length": String(20 * 1024 * 1024) } });
  }) as typeof fetch;
  const r = await useCandidate(fakeSupabase(db), A, PASS, TARGET, { fetchImpl: big, writeUnit: twoQuestions });
  assert.deepEqual(r, { ok: false, reason: "The image is larger than 15 MB" });
  assert.ok(signal, "the download has an abort signal");
});

test("use refuses image formats browsers can't show", async () => {
  const db: FakeDb = { tables: {} };
  const tiff = (async () => new Response(new Uint8Array([1]), { status: 200, headers: { "content-type": "image/tiff" } })) as typeof fetch;
  const r = await useCandidate(fakeSupabase(db), A, PASS, TARGET, { fetchImpl: tiff, writeUnit: twoQuestions });
  assert.equal(r.ok, false);
  assert.deepEqual(db.files || {}, {});
});

test("image questions are tagged from the Section 1 list", async () => {
  const m = await import("../src/lib/visual-stimulus.ts");
  assert.equal(m.IMAGE_SKILL_SECTION, "s1");
  assert.match(m.WRITE_SYSTEM, /interpreting_images/);
});
