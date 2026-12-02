// The Section 2 theme bank: Task A and Task B themes, each with four
// quotations by real, named people. Each quotation is looked up on Wikiquote
// and marked verified only when its text appears on that person's page, so no
// invented quote or attribution reaches students without a person checking it.
// Essay Marker draws approved themes (pickTheme), preferring ones the student
// hasn't written on.

import type { SupabaseClient } from "@supabase/supabase-js";
import { askUnitModel } from "./gamsat-units";
import { extractJsonObject } from "./json-latex";

export type Task = "A" | "B";
export type Quote = { text: string; attribution: string; source_url?: string; verified: boolean };
type Ask = (system: string, user: string) => Promise<string>;
type Result = { status: number; body: Record<string, unknown> };

const WIKIQUOTE_API = "https://en.wikiquote.org/w/api.php";
const USER_AGENT = "GradeFarm quote check (https://gradefarm.com)";
export const THEMES_PER_TASK = 20;
const LOOKUP_TIMEOUT_MS = 8000;
const NOT_THEIRS = /^=+\s*(Misattributed|Disputed|Attributed|Quotes about|About)\b/im;

/** A Wikiquote page's wikitext up to the first section of quotes that aren't the person's own. */
export function ownQuotes(wikitext: string | undefined): string | undefined {
  if (!wikitext) return wikitext;
  const m = NOT_THEIRS.exec(wikitext);
  return m ? wikitext.slice(0, m.index) : wikitext;
}

/** Lower case, letters and digits only, single spaces: so punctuation and quote marks don't matter. */
export function normaliseQuote(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Look the quote up on its person's Wikiquote page. Verified (with the page's
 * URL) only when the text appears there; any failure leaves it unverified.
 */
export async function verifyQuote(q: Quote, deps: { fetch?: typeof fetch } = {}): Promise<Quote> {
  const f = deps.fetch ?? fetch;
  const plain: Quote = { text: q.text, attribution: q.attribution, verified: false };
  try {
    const url = `${WIKIQUOTE_API}?action=parse&page=${encodeURIComponent(q.attribution)}&prop=wikitext&format=json&redirects=1`;
    const res = await f(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });
    if (!res.ok) return plain;
    const data = (await res.json()) as { parse?: { title?: string; wikitext?: { "*"?: string } | string } };
    const wt = data.parse?.wikitext;
    // Only the person's own quotations count: stop at the sections listing
    // misattributed, disputed or merely attributed quotes, or quotes about them.
    const text = ownQuotes(typeof wt === "string" ? wt : wt?.["*"]);
    const needle = normaliseQuote(q.text);
    if (!data.parse?.title || !text || needle.length < 8 || !normaliseQuote(text).includes(needle)) return plain;
    return { ...plain, verified: true, source_url: `https://en.wikiquote.org/wiki/${encodeURIComponent(data.parse.title.replace(/ /g, "_")).replace(/%2F/g, "/")}` };
  } catch {
    return plain;
  }
}

function themeSystemPrompt(task: Task): string {
  return [
    `Suggest a GAMSAT Section 2 ${task === "A" ? "Task A theme: a social, political or ideas-based theme (for example power, progress, justice, truth)" : "Task B theme: a personal or emotional theme (for example memory, fear, belonging, change)"}.`,
    "Give FOUR short quotations on that theme, each by a real, named, well-known person, worded exactly as the person wrote or said it. Use only quotations you are confident are genuine and appear on that person's English Wikiquote page; never invent or paraphrase one.",
    "Choose quotations that take different angles on the theme, so a writer can agree with some and argue with others.",
    'Return ONLY JSON: {"theme":"One or two words","quotes":[{"text":"…","attribution":"Full name as on Wikiquote"}, …]}',
  ].join("\n");
}

/** A draft theme from the model, each quote checked on Wikiquote; null when the answer isn't four quotes. */
export async function generateTheme(task: Task, deps: { ask?: Ask; fetch?: typeof fetch } = {}): Promise<{ theme: string; quotes: Quote[] } | null> {
  const ask: Ask = deps.ask ?? ((s, u) => askUnitModel(s, u));
  let raw: Record<string, unknown> | null = null;
  try { raw = extractJsonObject(await ask(themeSystemPrompt(task), `Suggest one Task ${task} theme.`)); } catch { return null; }
  const theme = typeof raw?.theme === "string" ? raw.theme.trim().slice(0, 60) : "";
  const list = Array.isArray(raw?.quotes) ? raw!.quotes as Array<Record<string, unknown>> : [];
  const quotes = list
    .filter((q) => typeof q?.text === "string" && typeof q?.attribution === "string" && q.text.trim() && q.attribution.trim())
    .map((q) => ({ text: String(q.text).trim().slice(0, 400), attribution: String(q.attribution).trim().slice(0, 100), verified: false }));
  if (!theme || quotes.length !== 4) return null;
  return { theme, quotes: await Promise.all(quotes.map((q) => verifyQuote(q, { fetch: deps.fetch }))) };
}

const TASK_LINE: Record<Task, string> = {
  A: "Task A: write an argument or discussion in response to one or more of these quotations.",
  B: "Task B: write a reflective or creative piece in response to one or more of these quotations.",
};

/** The prompt Essay Marker shows: the theme, the four quotations, then the task. */
export function formatThemePrompt(theme: string, quotes: Quote[], task: Task): string {
  return [theme, ...quotes.map((q) => `- "${q.text}" — ${q.attribution}`), TASK_LINE[task]].join("\n");
}

/** Clean a list of quotes from the reviewer: exactly four, each with text and attribution. */
function cleanQuotes(raw: unknown): Quote[] | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const out: Quote[] = [];
  for (const q of raw as Array<Record<string, unknown>>) {
    if (typeof q?.text !== "string" || typeof q?.attribution !== "string" || !q.text.trim() || !q.attribution.trim()) return null;
    const src = typeof q.source_url === "string" && /^https:\/\/\S+$/.test(q.source_url.trim()) ? q.source_url.trim() : undefined;
    out.push({ text: q.text.trim().slice(0, 400), attribution: q.attribution.trim().slice(0, 100), verified: q.verified === true && !!src, ...(src ? { source_url: src } : {}) });
  }
  return out;
}

/**
 * Edit a theme's quotes and/or set its status. Approving needs every quote
 * verified or given a source the reviewer checked (a URL).
 */
export async function reviewTheme(db: SupabaseClient, id: string, body: unknown, reviewerId: string): Promise<Result> {
  const b = (body || {}) as { quotes?: unknown; status?: unknown; mock?: { paperId?: unknown; task?: unknown } };
  const { data: row } = await db.from("writing_themes").select("*").eq("id", id).maybeSingle();
  if (!row) return { status: 404, body: { error: "Theme not found" } };
  // Approving straight into a mock: the theme must be unseen (never approved for practice).
  let mockSlot: { paperId: string; column: "theme_a_id" | "theme_b_id" } | null = null;
  if (b.mock !== undefined) {
    const paperId = String(b.mock?.paperId || "");
    const task = b.mock?.task;
    if (b.status !== "approved" || (task !== "A" && task !== "B")) return { status: 400, body: { error: "Approving into a mock needs status approved and task A or B" } };
    if (task !== (row as { task: string }).task) return { status: 400, body: { error: `This is a Task ${(row as { task: string }).task} theme` } };
    if ((row as { status: string }).status === "approved") return { status: 409, body: { error: "This theme is already in practice, so it can't be held back for a mock" } };
    const { data: paper } = await db.from("mock_papers").select("*").eq("id", paperId).maybeSingle();
    if (!paper) return { status: 404, body: { error: "Mock paper not found" } };
    const column = task === "A" ? "theme_a_id" : "theme_b_id";
    if ((paper as Record<string, unknown>).status !== "draft") return { status: 409, body: { error: "That mock is already published" } };
    if ((paper as Record<string, unknown>)[column]) return { status: 409, body: { error: `That mock already has a Task ${task} theme` } };
    mockSlot = { paperId, column };
  }
  const update: Record<string, unknown> = {};
  let quotes = (row as { quotes: Quote[] }).quotes;
  if (b.quotes !== undefined) {
    const cleaned = cleanQuotes(b.quotes);
    if (!cleaned) return { status: 400, body: { error: "A theme needs four quotations, each with its text and who said it" } };
    // "Verified" only stands for a quote whose text and person are unchanged
    // from one the server checked; anything edited relies on its source.
    const stored = new Set(quotes.filter((q) => q.verified).map((q) => `${q.text}\u0000${q.attribution}`));
    const q = cleaned.map((x) => ({ ...x, verified: x.verified && stored.has(`${x.text}\u0000${x.attribution}`) }));
    quotes = q;
    update.quotes = q;
  }
  if (b.status !== undefined) {
    if (!["draft", "approved", "rejected"].includes(b.status as string)) return { status: 400, body: { error: "status must be draft, approved or rejected" } };
    if (b.status === "approved" && !quotes.every((q) => q.verified || q.source_url)) {
      return { status: 400, body: { error: "Every quotation must be verified or have a source you checked before the theme can be approved" } };
    }
    update.status = b.status;
    update.reviewed_at = new Date().toISOString();
    update.reviewed_by = reviewerId;
  }
  if (!Object.keys(update).length) return { status: 400, body: { error: "Nothing to change" } };
  if (mockSlot) update.mock_paper_id = mockSlot.paperId;
  const { error } = await db.from("writing_themes").update(update).eq("id", id);
  if (error) return { status: 500, body: { error: error.message } };
  if (mockSlot) {
    // Fill the slot only if it is still empty (a second reviewer loses, and the theme goes back to waiting).
    const { data: set } = await db.from("mock_papers").update({ [mockSlot.column]: id }).eq("id", mockSlot.paperId).is(mockSlot.column, null).select("id");
    if (!set || !(set as unknown[]).length) {
      await db.from("writing_themes").update({ status: "draft", mock_paper_id: null, reviewed_at: null, reviewed_by: null }).eq("id", id);
      return { status: 409, body: { error: "That mock already has a theme for this task" } };
    }
  }
  return { status: 200, body: { ok: true } };
}

/**
 * A random approved theme for the task, preferring ones this student hasn't
 * written on, as an Essay Marker prompt; null when there are none (or the
 * table doesn't exist yet), so the caller falls back to generating one.
 */
export async function pickTheme(db: SupabaseClient, task: Task, userId: string, random: () => number = Math.random): Promise<{ id: string; prompt: string } | null> {
  const { data, error } = await db.from("writing_themes").select("*").eq("task", task).eq("status", "approved");
  if (error || !Array.isArray(data) || !data.length) return null;
  // Themes held back for a mock paper are never served in practice.
  const themes = (data as Array<{ id: string; theme: string; quotes: Quote[]; mock_paper_id?: string | null }>).filter((t) => !t.mock_paper_id);
  if (!themes.length) return null;
  const { data: attempts } = await db.from("writing_attempts").select("prompt").eq("user_id", userId);
  const written = ((attempts || []) as Array<{ prompt?: string }>).map((a) => a.prompt || "");
  const unseen = themes.filter((t) => !written.some((p) => p.startsWith(`${t.theme}\n`)));
  const pool = unseen.length ? unseen : themes;
  const t = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
  return { id: t.id, prompt: formatThemePrompt(t.theme, t.quotes, task) };
}
