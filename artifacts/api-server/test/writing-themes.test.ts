import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyQuote, generateTheme, formatThemePrompt, reviewTheme, pickTheme } from "../src/lib/writing-themes.ts";
import { fakeSupabase, type FakeDb } from "./fake-supabase.ts";

const page = (title: string, wikitext: string) => ({ ok: true, status: 200, json: async () => ({ parse: { title, wikitext: { "*": wikitext } } }) });
const fetchOf = (r: unknown) => (async () => r) as unknown as typeof fetch;

test("a quote found on the person's Wikiquote page is verified", async () => {
  const seen: string[] = [];
  const f = (async (url: string) => { seen.push(url); return page("Albert Einstein", "* Imagination is more important than knowledge. For knowledge is limited..."); }) as unknown as typeof fetch;
  const q = await verifyQuote({ text: "Imagination is more important than knowledge.", attribution: "Albert Einstein", verified: false }, { fetch: f });
  assert.equal(q.verified, true);
  assert.equal(q.source_url, "https://en.wikiquote.org/wiki/Albert_Einstein");
  assert.match(seen[0], /action=parse&page=Albert%20Einstein&prop=wikitext&format=json&redirects=1/);
  // Punctuation, case and spacing don't matter; curly quotes don't either.
  const q2 = await verifyQuote({ text: "“imagination  is MORE important than knowledge”", attribution: "Albert Einstein", verified: false }, { fetch: fetchOf(page("Albert Einstein", "Imagination is more important than knowledge.")) });
  assert.equal(q2.verified, true);
});

test("Wikiquote failures leave quotes unverified", async () => {
  const base = { text: "Imagination is more important than knowledge.", attribution: "Albert Einstein", verified: true, source_url: "https://example.com" };
  const cases: Array<typeof fetch> = [
    (async () => { throw new Error("network"); }) as unknown as typeof fetch,
    fetchOf({ ok: false, status: 429, json: async () => ({}) }),
    fetchOf({ ok: true, status: 200, json: async () => ({ error: { code: "missingtitle" } }) }),
    fetchOf(page("Albert Einstein", "Something else entirely.")),
    fetchOf({ ok: true, status: 200, json: async () => { throw new Error("bad json"); } }),
  ];
  for (const f of cases) {
    const q = await verifyQuote(base, { fetch: f });
    assert.equal(q.verified, false);
    assert.equal(q.source_url, undefined);
  }
});

test("a generated theme has four quotes, each checked", async () => {
  const t = await generateTheme("A", {
    ask: async () => JSON.stringify({ theme: "Power", quotes: [1, 2, 3, 4].map((i) => ({ text: `Quote ${i} about power.`, attribution: `Person ${i}` })) }),
    fetch: (async (url: string) => page("P", url.includes("Person%201") ? "Quote 1 about power." : "nothing")) as unknown as typeof fetch,
  });
  assert.equal(t?.theme, "Power");
  assert.deepEqual(t?.quotes.map((q) => q.verified), [true, false, false, false]);
  assert.equal(await generateTheme("A", { ask: async () => "nope", fetch: fetchOf(page("x", "")) }), null);
  assert.equal(await generateTheme("A", { ask: async () => JSON.stringify({ theme: "x", quotes: [{ text: "a", attribution: "b" }] }), fetch: fetchOf(page("x", "")) }), null);
});

test("approval needs every quote verified or sourced", async () => {
  const quotes = [
    { text: "a", attribution: "A", verified: true, source_url: "https://en.wikiquote.org/wiki/A" },
    { text: "b", attribution: "B", verified: false },
    { text: "c", attribution: "C", verified: true, source_url: "https://en.wikiquote.org/wiki/C" },
    { text: "d", attribution: "D", verified: true, source_url: "https://en.wikiquote.org/wiki/D" },
  ];
  const w: FakeDb = { tables: { writing_themes: [{ id: "t1", task: "A", theme: "x", quotes, status: "draft" }] } };
  const db = fakeSupabase(w);
  assert.equal((await reviewTheme(db, "t1", { status: "approved" }, "u")).status, 400);
  // The reviewer fixes quote B by pasting a source they checked.
  const fixed = quotes.map((q, i) => (i === 1 ? { ...q, source_url: "https://www.example.org/b" } : q));
  assert.equal((await reviewTheme(db, "t1", { quotes: fixed, status: "approved" }, "u")).status, 200);
  assert.equal(w.tables.writing_themes[0].status, "approved");
  assert.equal(w.tables.writing_themes[0].reviewed_by, "u");
  assert.equal((await reviewTheme(db, "t1", { quotes: [{ text: "only one", attribution: "x" }] }, "u")).status, 400);
});

test("Essay Marker serves an approved theme, preferring unseen ones", async () => {
  const theme = (id: string, task: string, status: string, name: string) => ({ id, task, status, theme: name, quotes: [1, 2, 3, 4].map((i) => ({ text: `q${i}`, attribution: `p${i}`, verified: true })) });
  const w: FakeDb = { tables: {
    writing_themes: [theme("a", "A", "approved", "Power"), theme("b", "A", "approved", "Truth"), theme("c", "B", "approved", "Memory"), theme("d", "A", "draft", "Fear")],
    writing_attempts: [{ user_id: "u1", prompt: formatThemePrompt("Power", theme("a", "A", "approved", "Power").quotes, "A") }],
  } };
  for (let i = 0; i < 5; i++) {
    const p = await pickTheme(fakeSupabase(w), "A", "u1", () => 0);
    assert.match(p!.prompt, /^Truth/);
  }
  const fresh = await pickTheme(fakeSupabase(w), "B", "u1", () => 0.99);
  assert.match(fresh!.prompt, /^Memory\n- "q1" — p1/);
  assert.match(fresh!.prompt, /Task B/);
});

test("with no approved themes the prompt is generated and marked unreviewed", async () => {
  const w: FakeDb = { tables: { writing_themes: [], writing_attempts: [] } };
  assert.equal(await pickTheme(fakeSupabase(w), "A", "u1"), null);
  // Before the migration the table doesn't exist: also null, so the route falls back to generating.
  const missing = { from: () => ({ select: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: null, error: { message: "relation does not exist" } }) }) }) }) };
  assert.equal(await pickTheme(missing as never, "A", "u1"), null);
});

test("an edited quote is no longer marked verified by Wikiquote", async () => {
  const quotes = ["a", "b", "c", "d"].map((t) => ({ text: `${t} quote text`, attribution: t.toUpperCase(), verified: true, source_url: `https://en.wikiquote.org/wiki/${t}` }));
  const w: FakeDb = { tables: { writing_themes: [{ id: "t1", task: "A", theme: "x", quotes, status: "draft" }] } };
  const edited = quotes.map((q, i) => (i === 0 ? { ...q, text: "a different text" } : q));
  assert.equal((await reviewTheme(fakeSupabase(w), "t1", { quotes: edited }, "u")).status, 200);
  const stored = w.tables.writing_themes[0].quotes as Array<{ verified: boolean }>;
  assert.deepEqual(stored.map((q) => q.verified), [false, true, true, true]);
});

test("a quote found only under Misattributed or Disputed isn't verified", async () => {
  const wikitext = "== Quotes ==\n* Real thing he said.\n== Misattributed ==\n* Insanity is doing the same thing over and over again and expecting different results.\n";
  const q = await verifyQuote({ text: "Insanity is doing the same thing over and over again and expecting different results.", attribution: "Albert Einstein", verified: false }, { fetch: fetchOf(page("Albert Einstein", wikitext)) });
  assert.equal(q.verified, false);
  const real = await verifyQuote({ text: "Real thing he said.", attribution: "Albert Einstein", verified: false }, { fetch: fetchOf(page("Albert Einstein", wikitext)) });
  assert.equal(real.verified, true);
  for (const h of ["Disputed", "Attributed", "Quotes about Albert Einstein", "About Einstein"]) {
    const t = await verifyQuote({ text: "Something only others said here.", attribution: "Albert Einstein", verified: false }, { fetch: fetchOf(page("Albert Einstein", `== Quotes ==\n* x\n=== ${h} ===\n* Something only others said here.`)) });
    assert.equal(t.verified, false, h);
  }
});

test("the Wikiquote lookup has a time limit", async () => {
  let signal: unknown;
  await verifyQuote({ text: "Imagination is more important than knowledge.", attribution: "Albert Einstein", verified: false }, {
    fetch: (async (_url: string, init?: { signal?: unknown }) => { signal = init?.signal; return page("Albert Einstein", "x"); }) as unknown as typeof fetch,
  });
  assert.ok(signal instanceof AbortSignal);
});
