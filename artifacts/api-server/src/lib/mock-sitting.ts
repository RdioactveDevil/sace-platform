// Sitting a GAMSAT mock: the timing rules (held by the server, never the
// device), what a student may see of a paper (no answers until a section is
// submitted), and the attempt operations behind routes/mocks.ts.

import type { SupabaseClient } from "@supabase/supabase-js";
import { formatThemePrompt, type Quote } from "./writing-themes";
import { sectionOf } from "./mock-papers";

type Obj = Record<string, unknown>;
type Result = { status: number; body: Record<string, unknown> };
type Who = { userId: string; isAdmin: boolean; isTutor?: boolean; isGamsatReviewer?: boolean };

/** Test-day timings (from public guides and ACER's practice tests). */
export const MOCK_FORMAT = {
  writing: { minutes: 65 },
  s1: { minutes: 100, questions: 62 },
  break: { minutes: 30 },
  s3: { minutes: 150, questions: 75 },
  graceSeconds: 10,
};

export type Sitting = "writing" | "reasoning";
export type SectionName = "writing" | "s1" | "break" | "s3";
export type SectionTimes = { startedAt: number; deadline: number; submittedAt?: number; by?: "candidate" | "time" };
export type SittingState = { section: SectionName | "done"; sections: Partial<Record<SectionName, SectionTimes>> };

const MIN = 60_000;
const minutesFor = (s: SectionName) => (s === "writing" ? MOCK_FORMAT.writing.minutes : s === "s1" ? MOCK_FORMAT.s1.minutes : s === "break" ? MOCK_FORMAT.break.minutes : MOCK_FORMAT.s3.minutes);
const NEXT: Record<SectionName, SectionName | "done"> = { writing: "done", s1: "break", break: "s3", s3: "done" };

/** The state of a newly started sitting. */
export function startState(sitting: Sitting, now: number): SittingState {
  const first: SectionName = sitting === "writing" ? "writing" : "s1";
  return { section: first, sections: { [first]: { startedAt: now, deadline: now + minutesFor(first) * MIN } } };
}

/** Close the current section at `at` and open the next one starting then. */
function advance(state: SittingState, at: number, by: "candidate" | "time"): SittingState {
  if (state.section === "done") return state;
  const cur = state.section;
  const sections = { ...state.sections, [cur]: { ...state.sections[cur]!, submittedAt: at, by } };
  const next = NEXT[cur];
  if (next === "done") return { section: "done", sections };
  return { section: next, sections: { ...sections, [next]: { startedAt: at, deadline: at + minutesFor(next) * MIN } } };
}

/** Apply the clock: every section whose deadline has passed is submitted at its deadline. */
export function settle(state: SittingState, now: number): SittingState {
  let s = state;
  while (s.section !== "done" && now > s.sections[s.section]!.deadline) s = advance(s, s.sections[s.section]!.deadline, "time");
  return s;
}

/** Whether answers for a section can still be saved: not submitted by the candidate, and within its deadline plus the grace. */
export function canSave(state: SittingState, section: SectionName, now: number): boolean {
  const t = state.sections[section];
  if (!t || section === "break") return false;
  if (t.by === "candidate") return false;
  return now <= t.deadline + MOCK_FORMAT.graceSeconds * 1000;
}

/** The candidate submits the current section (not the break). */
export function submitSection(state: SittingState, now: number): SittingState {
  const s = settle(state, now);
  if (s.section === "done" || s.section === "break") return s;
  return advance(s, now, "candidate");
}

/** The candidate ends the break early: Section 3 starts now. */
export function endBreak(state: SittingState, now: number): SittingState {
  const s = settle(state, now);
  return s.section === "break" ? advance(s, now, "candidate") : s;
}

/** What a student sees of a question: never its answer, solution, checks or origin. */
export function studentQuestion(q: Obj, unitSize: number): Obj {
  return {
    id: q.id, question: q.question, options: q.options, set_position: q.set_position ?? null,
    mock_passage_id: q.mock_passage_id ?? null, diagram: q.diagram ?? null, table_data: q.table_data ?? null,
    graph: q.graph ?? null, image_url: q.image_url ?? null, unit_size: unitSize,
  };
}
const PASSAGE_VIEW = ["id", "title", "kind", "body", "parts", "image_url", "alt_text", "credit", "table_data", "graph", "diagram"];

/** Staff, or a student with active access to both GAMSAT Section 1 and Section 3. */
export async function canSitMocks(c: Who, db: SupabaseClient): Promise<boolean> {
  if (c.isAdmin || c.isTutor) return true;
  const { data: curricula } = await db.from("curricula").select("name").eq("level_label", "GAMSAT");
  const names = ((curricula || []) as Obj[]).map((r) => String(r.name));
  const s1 = names.find((n) => sectionOf(n) === "s1"), s3 = names.find((n) => sectionOf(n) === "s3");
  if (!s1 || !s3) return false;
  const { data: subs } = await db.from("user_subscriptions").select("*").eq("user_id", c.userId).eq("active", true);
  const has = (name: string) => ((subs || []) as Obj[]).some((s) => s.subject_name === name && ["", "GAMSAT"].includes(String(s.stage ?? "").trim()));
  return has(s1) && has(s3);
}

async function loadAttempt(db: SupabaseClient, c: Who, id: string): Promise<Obj | null> {
  const { data } = await db.from("mock_attempts").select("*").eq("id", id).maybeSingle();
  const a = data as Obj | null;
  return a && a.user_id === c.userId ? a : null;
}

/** Store a settled state (and the finish time once the sitting is done). */
async function storeState(db: SupabaseClient, attempt: Obj, state: SittingState, extra: Obj = {}): Promise<void> {
  const finished = state.section === "done" && !attempt.finished_at ? { finished_at: new Date().toISOString() } : {};
  await db.from("mock_attempts").update({ state, ...finished, ...extra }).eq("id", attempt.id as string);
  Object.assign(attempt, { state, ...finished, ...extra });
}

/** The current section's content, for the student (no answers). */
async function sectionContent(db: SupabaseClient, paper: Obj, state: SittingState): Promise<Obj> {
  if (state.section === "writing") {
    const tasks = [];
    for (const [task, col] of [["A", "theme_a_id"], ["B", "theme_b_id"]] as const) {
      const { data: t } = await db.from("writing_themes").select("*").eq("id", String(paper[col] || "")).maybeSingle();
      if (t) tasks.push({ task, prompt: formatThemePrompt(String((t as Obj).theme), (t as Obj).quotes as Quote[], task) });
    }
    return { tasks };
  }
  if (state.section !== "s1" && state.section !== "s3") return {};
  const order = (((paper.item_order as Obj) || {})[state.section] as string[]) || [];
  const { data: qs } = await db.from("mock_questions").select("*").eq("paper_id", paper.id as string).eq("section", state.section);
  const byId = new Map(((qs || []) as Obj[]).map((q) => [String(q.id), q]));
  const ordered = order.map((id) => byId.get(id)).filter((q): q is Obj => !!q);
  const unitSize = new Map<string, number>();
  for (const q of ordered) { const k = String(q.mock_passage_id || q.id); unitSize.set(k, (unitSize.get(k) || 0) + 1); }
  const passageIds = [...new Set(ordered.map((q) => q.mock_passage_id).filter(Boolean) as string[])];
  const passages: Obj[] = [];
  if (passageIds.length) {
    const { data: ps } = await db.from("mock_passages").select("*").in("id", passageIds);
    for (const p of (ps || []) as Obj[]) passages.push(Object.fromEntries(PASSAGE_VIEW.map((k) => [k, p[k] ?? null])));
  }
  return { questions: ordered.map((q) => studentQuestion(q, unitSize.get(String(q.mock_passage_id || q.id)) || 1)), passages };
}

const view = (a: Obj) => ({ id: a.id, sitting: a.sitting, first_attempt: a.first_attempt, state: a.state, answers: a.answers, essays: a.essays, finished_at: a.finished_at ?? null });

/** Start or resume a sitting; a finished sitting needs { retake: true } (which is never a first attempt). */
export async function startMockSitting(db: SupabaseClient, c: Who, paperId: string, sitting: string, body: unknown, now: number): Promise<Result> {
  if (sitting !== "writing" && sitting !== "reasoning") return { status: 400, body: { error: "sitting must be writing or reasoning" } };
  if (!(await canSitMocks(c, db))) return { status: 403, body: { error: "Mocks need access to GAMSAT Section 1 and Section 3" } };
  const { data: p } = await db.from("mock_papers").select("*").eq("id", paperId).maybeSingle();
  const paper = p as Obj | null;
  if (!paper || paper.status !== "live") return { status: 404, body: { error: "Mock not found" } };
  const { data: mine } = await db.from("mock_attempts").select("*").eq("user_id", c.userId).eq("paper_id", paperId).eq("sitting", sitting).order("created_at");
  const attempts = (mine || []) as Obj[];
  let attempt = attempts.find((a) => !a.finished_at) || null;
  if (attempt) {
    // A sitting left open may have run out of time meanwhile.
    const settled = settle(attempt.state as SittingState, now);
    await storeState(db, attempt, settled);
    if (settled.section === "done") attempt = null;
  }
  if (!attempt) {
    const retake = !!(body as { retake?: unknown } | null)?.retake;
    const hasFirst = attempts.some((a) => a.first_attempt);
    // Without a retake, a finished sitting hands back its latest attempt so the screen can show its results.
    // (After an admin reset there is no first attempt, so a plain start begins a new first attempt.)
    if (attempts.length && !retake && hasFirst) return { status: 200, body: { attempt: view(attempts[attempts.length - 1]), finished: true, serverNow: now } };
    const { data: created, error } = await db.from("mock_attempts")
      .insert({ user_id: c.userId, paper_id: paperId, sitting, first_attempt: !hasFirst, state: startState(sitting, now), answers: {}, essays: {} })
      .select("*").single();
    if (error || !created) return { status: 500, body: { error: error?.message || "Couldn't start the sitting" } };
    attempt = created as Obj;
  }
  const state = attempt.state as SittingState;
  return { status: 200, body: { attempt: view(attempt), content: await sectionContent(db, paper, state), serverNow: now } };
}

/** Save answers for one section: only that section's questions, only while it is open. */
export async function saveAnswers(db: SupabaseClient, c: Who, attemptId: string, body: unknown, now: number): Promise<Result> {
  const attempt = await loadAttempt(db, c, attemptId);
  if (!attempt) return { status: 404, body: { error: "Attempt not found" } };
  const b = (body || {}) as { section?: unknown; answers?: unknown };
  const section = b.section === "s1" || b.section === "s3" ? b.section : null;
  if (!section) return { status: 400, body: { error: "section must be s1 or s3" } };
  const state = attempt.state as SittingState;
  if (!canSave(state, section, now)) {
    await storeState(db, attempt, settle(state, now));
    return { status: 409, body: { error: "Time is up for this section", state: attempt.state } };
  }
  const { data: p } = await db.from("mock_papers").select("item_order").eq("id", attempt.paper_id as string).maybeSingle();
  const allowed = new Set((((p as Obj | null)?.item_order as Obj) || {})[section] as string[] || []);
  const answers = { ...((attempt.answers as Obj) || {}) };
  for (const [id, raw] of Object.entries((b.answers as Obj) || {})) {
    if (!allowed.has(id)) continue;
    const r = (raw || {}) as { choice?: unknown; flagged?: unknown };
    const choice = Number.isInteger(r.choice) && (r.choice as number) >= 0 && (r.choice as number) <= 9 ? (r.choice as number) : null;
    answers[id] = { choice, flagged: r.flagged === true };
  }
  await storeState(db, attempt, settle(state, now), { answers });
  return { status: 200, body: { state: attempt.state, serverNow: now } };
}

/** Save essay text (Task A and/or B) while the writing section is open. */
export async function saveEssays(db: SupabaseClient, c: Who, attemptId: string, body: unknown, now: number): Promise<Result> {
  const attempt = await loadAttempt(db, c, attemptId);
  if (!attempt || attempt.sitting !== "writing") return { status: 404, body: { error: "Attempt not found" } };
  const state = attempt.state as SittingState;
  if (!canSave(state, "writing", now)) {
    await storeState(db, attempt, settle(state, now));
    return { status: 409, body: { error: "Time is up for the writing tasks", state: attempt.state } };
  }
  const essays = { ...((attempt.essays as Obj) || {}) };
  for (const task of ["A", "B"] as const) {
    const text = (body as Obj | null)?.[task];
    if (typeof text === "string") essays[task] = { ...((essays[task] as Obj) || {}), text: text.slice(0, 20000) };
  }
  await storeState(db, attempt, settle(state, now), { essays });
  return { status: 200, body: { state: attempt.state, serverNow: now } };
}

/** Submit the current section. */
export async function submitCurrent(db: SupabaseClient, c: Who, attemptId: string, now: number): Promise<Result> {
  const attempt = await loadAttempt(db, c, attemptId);
  if (!attempt) return { status: 404, body: { error: "Attempt not found" } };
  await storeState(db, attempt, submitSection(attempt.state as SittingState, now));
  return { status: 200, body: { attempt: view(attempt), serverNow: now } };
}

/** End the break early. */
export async function endMockBreak(db: SupabaseClient, c: Who, attemptId: string, now: number): Promise<Result> {
  const attempt = await loadAttempt(db, c, attemptId);
  if (!attempt) return { status: 404, body: { error: "Attempt not found" } };
  await storeState(db, attempt, endBreak(attempt.state as SittingState, now));
  return { status: 200, body: { attempt: view(attempt), serverNow: now } };
}

type SittingStatus = { status: "not_started" | "in_progress" | "done"; attemptId?: string; section?: string; deadline?: number };

/** The live mocks and where the caller is in each sitting. */
export async function listMocksFor(db: SupabaseClient, c: Who, now: number): Promise<{ eligible: boolean; mocks: Array<{ id: string; name: string; sittings: Record<Sitting, SittingStatus> }> }> {
  if (!(await canSitMocks(c, db))) return { eligible: false, mocks: [] };
  const { data: papers } = await db.from("mock_papers").select("id, name, status, published_at").eq("status", "live").order("published_at");
  const { data: mine } = await db.from("mock_attempts").select("*").eq("user_id", c.userId);
  const attempts = (mine || []) as Obj[];
  const mocks = ((papers || []) as Obj[]).map((p) => {
    const sittings = {} as Record<Sitting, SittingStatus>;
    for (const sitting of ["writing", "reasoning"] as Sitting[]) {
      const list = attempts.filter((a) => a.paper_id === p.id && a.sitting === sitting);
      const open = list.find((a) => !a.finished_at);
      if (open) {
        const st = settle(open.state as SittingState, now);
        sittings[sitting] = st.section === "done" ? { status: "done", attemptId: String(open.id) }
          : { status: "in_progress", attemptId: String(open.id), section: st.section, deadline: st.sections[st.section]!.deadline };
      } else {
        const first = list.find((a) => a.first_attempt);
        sittings[sitting] = first ? { status: "done", attemptId: String(first.id) } : { status: "not_started" };
      }
    }
    return { id: String(p.id), name: String(p.name), sittings };
  });
  return { eligible: true, mocks };
}
