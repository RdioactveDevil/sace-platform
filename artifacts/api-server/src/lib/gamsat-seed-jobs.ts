// Seeding the GAMSAT practice banks on the server (no browser tab needed).
// An admin starts a job for a subject; each step runs one batch (seedStep in
// gamsat-autogen.ts, well inside Vercel's 300 s) and then hands on to the next
// step by calling the server again. A token stops an old chain when the job is
// restarted, and Stop switches the job off. Topics that add nothing twice in a
// row, or stay busy three times, are skipped so the rest still fill.

import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { seedStep } from "./gamsat-autogen";
import { logger } from "./logger";

type Obj = Record<string, unknown>;
type Who = { userId: string; isAdmin: boolean; isTutor: boolean; isGamsatReviewer: boolean };
type Result = { status: number; body: Record<string, unknown> };

/** A running job whose last step is older than this has stalled (its chain broke); the tab offers Resume. */
export const SEED_STALL_MS = 6 * 60_000;
const BUSY_WAIT_MS = 20_000;
const BUSY_LIMIT = 3;

type JobState = { last: Record<string, number>; busy: Record<string, number> };

async function loadJob(db: SupabaseClient, curriculumId: string): Promise<Obj | null> {
  const { data } = await db.from("gamsat_seed_jobs").select("*").eq("curriculum_id", curriculumId).maybeSingle();
  return (data as Obj | null) ?? null;
}

/** Start (or restart) seeding a subject; the returned token identifies this chain. */
export async function startSeedJob(db: SupabaseClient, c: Who, body: unknown, now: number): Promise<Result> {
  if (!c.isAdmin) return { status: 403, body: { error: "Only admins seed the GAMSAT banks" } };
  const curriculumId = String((body as { curriculumId?: unknown } | null)?.curriculumId || "");
  const { data: curr } = await db.from("curricula").select("id, level_label").eq("id", curriculumId).maybeSingle();
  if (!curr || (curr as Obj).level_label !== "GAMSAT") return { status: 400, body: { error: "Not a GAMSAT subject" } };
  const token = randomUUID();
  const row = {
    active: true, token, skip: [], state: { last: {}, busy: {} }, progress: null, note: "Starting",
    started_by: c.userId, started_at: new Date(now).toISOString(), heartbeat_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString(),
  };
  const existing = await loadJob(db, curriculumId);
  if (existing) await db.from("gamsat_seed_jobs").update(row).eq("curriculum_id", curriculumId);
  else await db.from("gamsat_seed_jobs").insert({ curriculum_id: curriculumId, ...row });
  return { status: 200, body: { started: true, token } };
}

export async function stopSeedJob(db: SupabaseClient, c: Who, body: unknown): Promise<Result> {
  if (!c.isAdmin) return { status: 403, body: { error: "Only admins seed the GAMSAT banks" } };
  const curriculumId = String((body as { curriculumId?: unknown } | null)?.curriculumId || "");
  await db.from("gamsat_seed_jobs").update({ active: false, note: "Stopped", updated_at: new Date().toISOString() }).eq("curriculum_id", curriculumId);
  return { status: 200, body: { stopped: true } };
}

/** Where seeding stands for a subject, including whether its chain has stalled. */
export async function seedJobStatus(db: SupabaseClient, c: Who, curriculumId: string, now: number): Promise<Result> {
  if (!c.isAdmin) return { status: 403, body: { error: "Only admins seed the GAMSAT banks" } };
  const job = await loadJob(db, curriculumId);
  if (!job) return { status: 200, body: { active: false, stalled: false } };
  const heartbeat = Date.parse(String(job.heartbeat_at || job.started_at || 0));
  return { status: 200, body: {
    active: !!job.active, stalled: !!job.active && now - heartbeat > SEED_STALL_MS,
    progress: job.progress ?? null, skip: job.skip ?? [], note: job.note ?? "", startedAt: job.started_at ?? null,
  } };
}

/**
 * One step of a job's chain: run one batch for the first topic still under its
 * target, record progress, skip a topic that's stuck, and hand on to the next
 * step unless the job is done or was stopped or restarted.
 */
export async function seedChainStep(
  db: SupabaseClient, curriculumId: string, token: string, now: number,
  deps: { next: (token: string) => Promise<void>; produce?: NonNullable<Parameters<typeof seedStep>[4]>["produce"]; sleep?: (ms: number) => Promise<void> },
): Promise<void> {
  const job = await loadJob(db, curriculumId);
  if (!job || !job.active || job.token !== token) return;
  const skip = Array.isArray(job.skip) ? (job.skip as string[]).map(String) : [];
  const state: JobState = { last: {}, busy: {}, ...((job.state as JobState | null) || {}) };
  const save = (fields: Obj) => db.from("gamsat_seed_jobs").update({ ...fields, heartbeat_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("curriculum_id", curriculumId).eq("token", token);

  let r: { status: number; body: Obj };
  try {
    r = await seedStep(db, { userId: String(job.started_by || "service"), isAdmin: true, isTutor: false, isGamsatReviewer: false }, { curriculumId, skip }, now,
      deps.produce ? { produce: deps.produce } : {});
  } catch (err) {
    logger.error({ err: (err as Error).message, curriculumId }, "[gamsat-seed-jobs] step failed");
    await save({ note: `A batch failed (${(err as Error).message.slice(0, 120)}); carrying on` });
    await deps.next(token);
    return;
  }
  if (r.status !== 200) { await save({ active: false, note: String(r.body.error || "Seeding stopped") }); return; }
  const b = r.body as { done?: boolean; topic?: string; liveSets?: number; busy?: boolean; target?: number };
  if (b.done) {
    await save({ active: false, progress: null, note: skip.length ? `Done, except ${skip.join(", ")} (no new sets there this time)` : "Every topic has 30 live sets" });
    return;
  }
  const topic = String(b.topic || "");
  const nextSkip = [...skip];
  if (b.busy) {
    state.busy[topic] = (state.busy[topic] || 0) + 1;
    if (state.busy[topic] >= BUSY_LIMIT && !nextSkip.includes(topic)) nextSkip.push(topic);
  } else {
    if (state.last[topic] === b.liveSets && !nextSkip.includes(topic)) nextSkip.push(topic);
    state.last[topic] = Number(b.liveSets) || 0;
  }
  await save({ skip: nextSkip, state, progress: { topic, liveSets: b.liveSets ?? 0, target: b.target ?? 30 }, note: b.busy ? `${topic}: another run is writing, waiting` : `${topic}: ${b.liveSets} of ${b.target ?? 30} sets` });
  // If every remaining topic is now skipped, the next step reports done.
  if (b.busy) await (deps.sleep ?? ((ms: number) => new Promise((res) => setTimeout(res, ms))))(BUSY_WAIT_MS);
  await deps.next(token);
}
