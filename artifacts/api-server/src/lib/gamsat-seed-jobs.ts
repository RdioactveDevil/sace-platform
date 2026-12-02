// Seeding the GAMSAT practice banks on the server (no browser tab needed).
// An admin starts a job for a subject; each step runs one batch (seedStep in
// gamsat-autogen.ts, well inside Vercel's 300 s). The database starts each
// next step: every minute, pg_cron calls the continue route with the job's
// token (migration 20261202000006), and a step first claims the job so only
// one batch runs per subject. (The server calling itself was stopped by
// Vercel's loop detection.) The token is the only pass a step needs (no key is
// sent); it never reaches the browser, and restarting a job replaces it.
// Topics that add nothing two batches in a row, stay busy three times in a
// row, or can't be generated are skipped so the rest still fill. Three failed
// batches in a row stop the job.

import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { seedStep } from "./gamsat-autogen";
import { logger } from "./logger";

type Obj = Record<string, unknown>;
type Who = { userId: string; isAdmin: boolean; isTutor: boolean; isGamsatReviewer: boolean };
type Result = { status: number; body: Record<string, unknown> };

/** A running job with no step for this long has stalled; the tab offers Resume. */
export const SEED_STALL_MS = 10 * 60_000;
/** A step's claim older than this belongs to a batch that died, and is released (matches the database tick). */
export const STEP_LEASE_MS = 5 * 60_000;
const BUSY_LIMIT = 3;
const EMPTY_LIMIT = 2;
const ERROR_LIMIT = 3;

/** Per-topic counts, all consecutive: empty batches, busy replies; and failed steps in a row. */
type JobState = { last: Record<string, number>; empty: Record<string, number>; busy: Record<string, number>; errors: number };
const freshState = (): JobState => ({ last: {}, empty: {}, busy: {}, errors: 0 });

async function loadJob(db: SupabaseClient, curriculumId: string): Promise<Obj | null> {
  const { data } = await db.from("gamsat_seed_jobs").select("*").eq("curriculum_id", curriculumId).maybeSingle();
  return (data as Obj | null) ?? null;
}

const isStalled = (job: Obj, now: number) => now - Date.parse(String(job.heartbeat_at || job.started_at || 0)) > SEED_STALL_MS;

/** Start seeding a subject (or resume a stalled job). A job already running is left alone (409). */
export async function startSeedJob(db: SupabaseClient, c: Who, body: unknown, now: number): Promise<Result> {
  if (!c.isAdmin) return { status: 403, body: { error: "Only admins seed the GAMSAT banks" } };
  const curriculumId = String((body as { curriculumId?: unknown } | null)?.curriculumId || "");
  const { data: curr } = await db.from("curricula").select("id, level_label").eq("id", curriculumId).maybeSingle();
  if (!curr || (curr as Obj).level_label !== "GAMSAT") return { status: 400, body: { error: "Not a GAMSAT subject" } };
  const existing = await loadJob(db, curriculumId);
  if (existing?.active && !isStalled(existing, now)) return { status: 409, body: { error: "Seeding is already running for this subject" } };
  const token = randomUUID();
  const row = {
    active: true, token, skip: [], state: freshState(), progress: null, note: "Starting", step_started_at: null,
    started_by: c.userId === "service" ? null : c.userId,
    started_at: new Date(now).toISOString(), heartbeat_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString(),
  };
  const { error } = existing
    ? await db.from("gamsat_seed_jobs").update(row).eq("curriculum_id", curriculumId)
    : await db.from("gamsat_seed_jobs").insert({ curriculum_id: curriculumId, ...row });
  if (error) return { status: 500, body: { error: error.message } };
  return { status: 200, body: { started: true, token } };
}

export async function stopSeedJob(db: SupabaseClient, c: Who, body: unknown): Promise<Result> {
  if (!c.isAdmin) return { status: 403, body: { error: "Only admins seed the GAMSAT banks" } };
  const curriculumId = String((body as { curriculumId?: unknown } | null)?.curriculumId || "");
  const { error } = await db.from("gamsat_seed_jobs").update({ active: false, note: "Stopped", updated_at: new Date().toISOString() }).eq("curriculum_id", curriculumId);
  if (error) return { status: 500, body: { error: error.message } };
  return { status: 200, body: { stopped: true } };
}

/** Where seeding stands for a subject, including whether its chain has stalled. */
export async function seedJobStatus(db: SupabaseClient, c: Who, curriculumId: string, now: number): Promise<Result> {
  if (!c.isAdmin) return { status: 403, body: { error: "Only admins seed the GAMSAT banks" } };
  const job = await loadJob(db, curriculumId);
  if (!job) return { status: 200, body: { active: false, stalled: false } };
  return { status: 200, body: {
    active: !!job.active, stalled: !!job.active && isStalled(job, now),
    progress: job.progress ?? null, skip: job.skip ?? [], note: job.note ?? "", startedAt: job.started_at ?? null,
  } };
}

/**
 * Claim the job for one step: only with the current token of an active job,
 * and only when no other step holds it (a claim older than 5 minutes is
 * released). True when this step may run.
 */
export async function claimSeedStep(db: SupabaseClient, body: unknown, now: number): Promise<boolean> {
  const b = (body || {}) as { curriculumId?: unknown; token?: unknown };
  if (typeof b.curriculumId !== "string" || typeof b.token !== "string" || !b.token) return false;
  const job = await loadJob(db, b.curriculumId);
  if (!job?.active || job.token !== b.token) return false;
  const held = job.step_started_at ? Date.parse(String(job.step_started_at)) : 0;
  if (held && now - held < STEP_LEASE_MS) return false;
  // Compare-and-set on the claim we read, so two calls in the same minute can't both win.
  let q = db.from("gamsat_seed_jobs").update({ step_started_at: new Date(now).toISOString() })
    .eq("curriculum_id", b.curriculumId).eq("token", b.token).eq("active", true);
  q = job.step_started_at ? q.eq("step_started_at", String(job.step_started_at)) : q.is("step_started_at", null);
  const { data } = await q.select("curriculum_id");
  return ((data || []) as Obj[]).length === 1;
}

type StepDeps = {
  produce?: NonNullable<Parameters<typeof seedStep>[4]>["produce"];
  /** The batch itself (tests pass a stub). */
  step?: () => Promise<{ status: number; body: Obj }>;
};

/**
 * One step of a job: run one batch for the first topic still under its
 * target, record progress, skip a topic that's stuck, and release the job's
 * claim (the database starts the next step). Stops the job when it's done or
 * has failed three times in a row.
 */
export async function seedChainStep(db: SupabaseClient, curriculumId: string, token: string, now: number, deps: StepDeps): Promise<void> {
  const job = await loadJob(db, curriculumId);
  if (!job || !job.active || job.token !== token) return;
  const skip = Array.isArray(job.skip) ? (job.skip as string[]).map(String) : [];
  const state: JobState = { ...freshState(), ...((job.state as Partial<JobState> | null) || {}) };
  // Only the chain that owns the token writes (a restarted job's old step matches nothing).
  // Every write also releases this step's claim, so the next minute's tick can start the next batch.
  const save = (fields: Obj) => db.from("gamsat_seed_jobs").update({ ...fields, step_started_at: null, heartbeat_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("curriculum_id", curriculumId).eq("token", token).eq("active", true);

  let r: { status: number; body: Obj };
  try {
    r = deps.step ? await deps.step() : await seedStep(db, { userId: String(job.started_by || "service"), isAdmin: true, isTutor: false, isGamsatReviewer: false },
      { curriculumId, skip }, now, deps.produce ? { produce: deps.produce } : {});
  } catch (err) {
    const errors = state.errors + 1;
    const message = (err as Error).message.slice(0, 120);
    logger.error({ err: message, curriculumId, errors }, "[gamsat-seed-jobs] step failed");
    if (errors >= ERROR_LIMIT) { await save({ active: false, state: { ...state, errors }, note: `Stopped after ${ERROR_LIMIT} failed batches in a row (${message})` }); return; }
    await save({ state: { ...state, errors }, note: `A batch failed (${message}); trying again shortly` });
    return;
  }
  state.errors = 0;
  const b = r.body as { done?: boolean; topic?: string; liveSets?: number; busy?: boolean; target?: number; error?: string };
  if (r.status !== 200) {
    // A topic that can't be generated is passed over; anything else stops the job.
    if (b.topic && !skip.includes(String(b.topic))) {
      await save({ skip: [...skip, String(b.topic)], state, note: `${b.topic} skipped: ${b.error || "can't be generated"}` });
    } else {
      await save({ active: false, state, note: String(b.error || "Seeding stopped") });
    }
    return;
  }
  if (b.done) {
    await save({ active: false, state, progress: null, note: skip.length ? `Done, except ${skip.join(", ")} (no new sets there this time)` : "Every topic has 30 live sets" });
    return;
  }
  const topic = String(b.topic || "");
  const nextSkip = [...skip];
  const liveSets = Number(b.liveSets) || 0;
  if (b.busy) {
    state.busy[topic] = (state.busy[topic] || 0) + 1;
    if (state.busy[topic] >= BUSY_LIMIT && !nextSkip.includes(topic)) nextSkip.push(topic);
  } else {
    state.busy[topic] = 0;
    const before = state.last[topic];
    state.empty[topic] = before !== undefined && liveSets <= before ? (state.empty[topic] || 0) + 1 : 0;
    if (state.empty[topic] >= EMPTY_LIMIT && !nextSkip.includes(topic)) nextSkip.push(topic);
    state.last[topic] = liveSets;
  }
  await save({ skip: nextSkip, state, progress: { topic, liveSets, target: b.target ?? 30 }, note: b.busy ? `${topic}: another run is writing, waiting` : `${topic}: ${liveSets} of ${b.target ?? 30} sets` });
}
