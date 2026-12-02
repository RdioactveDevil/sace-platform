// The GAMSAT visual finder: screen public-domain images (stimulus-sources.ts)
// with Claude vision, and turn a chosen one into a Section 1 unit (an image
// stimulus with its credit, and 1–4 questions) in the review queue.

import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { extractJsonObject } from "./json-latex";
import { logger } from "./logger";
import { filterVerifiedQuestions } from "./verify-question";
import { askUnitModel, cleanQuestions } from "./gamsat-units";
import { skillPromptList } from "./gamsat-skills";
import { describeStimulus, type Stimulus, type Licence } from "./stimulus";
import { insertPassageSets, type PassageQuestion } from "./passages";
import { searchCandidates, USER_AGENT, type Candidate, type CandidateSource, type VisualKind } from "./stimulus-sources";
import type { ExamCheck } from "./exam-likeness";

export type ScreenVerdict = { pass: boolean; reason: string; alt_text: string };
export type UnitTarget = { subject: string; topic: string; subtopic: string; curriculumId: string; subtopicId: string | null; topicCode?: string };
export type UseResult = { ok: true; questions: number } | { ok: false; reason: string };

const BUCKET = "question-images";
const MAX_BYTES = 15 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 20_000;
const FIND_TEN = 10;
const SEARCH_POOL = 30;
const MAX_QUESTIONS = 4;

/** Hosts each collection serves its images from; the server downloads from nowhere else. */
const IMAGE_HOSTS: Record<CandidateSource, string[]> = {
  loc: ["tile.loc.gov"],
  commons: ["upload.wikimedia.org"],
  aic: ["www.artic.edu"],
};
const SOURCE_NAMES: Record<CandidateSource, string> = { loc: "Library of Congress", commons: "Wikimedia Commons", aic: "Art Institute of Chicago" };
const LICENCE_LABELS: Record<Licence, string> = { public_domain: "Public domain", cc0: "CC0", no_known_restrictions: "No known restrictions on publication" };

type Obj = Record<string, unknown>;
const str = (v: unknown, n = 300) => (typeof v === "string" ? v.trim().slice(0, n) : "");

/** A screening verdict from the model's output, or null when it isn't one. */
export function parseScreenVerdict(raw: string): ScreenVerdict | null {
  const o = extractJsonObject(raw);
  if (!o || typeof o.pass !== "boolean") return null;
  return { pass: o.pass, reason: str(o.reason), alt_text: str(o.alt_text, 1000) };
}

/** The credit line shown under the image: creator, title, date, collection, licence. */
export function creditFor(c: Candidate): string {
  const lead = [c.creator, c.title, c.date].map((x) => (x || "").trim()).filter(Boolean).join(", ");
  return `${lead}. ${SOURCE_NAMES[c.source]}. ${LICENCE_LABELS[c.licence]}.`;
}

/** A candidate sent back by the admin screen, checked: known collection and licence, https, the collection's own image host. */
export function parseCandidate(raw: unknown): Candidate | null {
  const o = (raw && typeof raw === "object" ? raw : {}) as Obj;
  const source = o.source as CandidateSource;
  if (!(source in IMAGE_HOSTS)) return null;
  if (typeof o.licence !== "string" || !(o.licence in LICENCE_LABELS)) return null;
  let image: URL, page: URL;
  try { image = new URL(String(o.imageUrl)); page = new URL(String(o.sourceUrl)); } catch { return null; }
  if (image.protocol !== "https:" || page.protocol !== "https:" || !IMAGE_HOSTS[source].includes(image.hostname)) return null;
  return {
    source,
    sourceId: str(o.sourceId, 120) || page.pathname,
    title: str(o.title),
    creator: str(o.creator) || undefined,
    date: str(o.date, 60) || undefined,
    imageUrl: image.href,
    thumbUrl: str(o.thumbUrl, 1000) || image.href,
    sourceUrl: page.href,
    licence: o.licence as Licence,
  };
}

const SCREEN_SYSTEM = [
  "You screen historical images for use as GAMSAT Section 1 stimulus material (reasoning in humanities and social sciences), for adult medical applicants.",
  "Pass an image only if all of these hold: it carries a point of view, message, irony or narrative a reader can reason about; any caption or text in it is legible; it is clear enough to read at screen size.",
  "Fail any image with racist, sexist or ethnic caricature or slurs, gore, sexual content, or cruelty presented approvingly — even if historically significant.",
  "Return ONLY a JSON object: {\"pass\": true|false, \"reason\": \"one short sentence\", \"alt_text\": \"a factual description of everything visible, including any caption text word for word\"}",
].join("\n");

/** Ask Claude (vision) whether an image is usable. A reply that can't be read counts as a fail. */
export async function screenCandidate(c: Candidate): Promise<ScreenVerdict> {
  const raw = await askUnitModel(SCREEN_SYSTEM, [
    { type: "image", source: { type: "url", url: c.imageUrl } },
    { type: "text", text: `Title: ${c.title}${c.date ? `\nDate: ${c.date}` : ""}${c.creator ? `\nCreator: ${c.creator}` : ""}` },
  ]);
  return parseScreenVerdict(raw) ?? { pass: false, reason: "The screening reply could not be read", alt_text: "" };
}

/** Image units are Section 1 units. */
export const IMAGE_SKILL_SECTION = "s1" as const;

export const WRITE_SYSTEM = [
  "You write GAMSAT Section 1 questions about one image (a cartoon, poster, illustration, artwork or photograph), in the style of ACER's official GAMSAT papers.",
  "Write 1–4 multiple-choice questions. Each needs the image to answer: its message, the artist's attitude, irony, symbolism, the target of the satire, or what a viewer is meant to conclude.",
  "Do not test facts that the image does not show; never assume knowledge of the historical event beyond what the image and its date make clear.",
  `Each question: question, options (exactly 4 strings), answer_index (0–3), solution (1–3 sentences pointing to what in the image supports the answer), difficulty (1–5), skills (array of the 1–3 ids, from this list only, for the kinds of thinking the question tests most: ${skillPromptList(IMAGE_SKILL_SECTION)}).`,
  "Return ONLY a JSON object: {\"questions\": [ … ]}",
].join("\n");

/** Write the questions for a stored image, unchecked. */
export async function writeImageQuestions(imageUrl: string, verdict: ScreenVerdict, target: UnitTarget, stimulus: Stimulus): Promise<PassageQuestion[]> {
  const raw = await askUnitModel(WRITE_SYSTEM, [
    { type: "image", source: { type: "url", url: imageUrl } },
    { type: "text", text: `Description of the image: ${verdict.alt_text}\n${stimulus.credit ? `Credit: ${stimulus.credit}\n` : ""}Subtopic to practise: ${target.subtopic}.` },
  ]);
  return cleanQuestions(extractJsonObject(raw)?.questions, MAX_QUESTIONS, IMAGE_SKILL_SECTION);
}

/** Write and check the questions for a stored image. Only questions the checker accepts are returned. */
export async function writeImageUnit(imageUrl: string, verdict: ScreenVerdict, target: UnitTarget, stimulus: Stimulus): Promise<PassageQuestion[]> {
  const questions = await writeImageQuestions(imageUrl, verdict, target, stimulus);
  const verify = await filterVerifiedQuestions(questions, { stimulus: describeStimulus(stimulus), stimulusImageUrl: imageUrl, strict: true, context: { finder: stimulus.source_url } });
  return verify.kept;
}

type Deps = {
  fetchImpl?: typeof fetch;
  writeUnit?: (imageUrl: string, verdict: ScreenVerdict, target: UnitTarget, stimulus: Stimulus) => Promise<PassageQuestion[]>;
  search?: (kind: VisualKind, theme: string, limit: number) => Promise<Candidate[]>;
  screen?: (c: Candidate) => Promise<ScreenVerdict>;
};

/** Whether an image already backs a stimulus, in practice or in a mock paper. */
export async function imageAlreadyUsed(admin: SupabaseClient, sourceUrl: string): Promise<boolean> {
  const { data } = await admin.from("passages").select("id").eq("source_url", sourceUrl).limit(1);
  if (Array.isArray(data) && data.length > 0) return true;
  // Before the mock migration there is no mock_passages table: that's "not used".
  const { data: mock } = await admin.from("mock_passages").select("id").eq("source_url", sourceUrl).limit(1);
  return Array.isArray(mock) && mock.length > 0;
}
const alreadyUsed = imageAlreadyUsed;

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp" };

/**
 * Turn one screened image into a unit in the review queue: copy it into
 * storage, write and check its questions, save the stimulus and questions.
 * Anything stored is removed again if a later step fails.
 */
export async function useCandidate(admin: SupabaseClient, c: Candidate, verdict: ScreenVerdict, target: UnitTarget, deps: Deps = {}): Promise<UseResult> {
  const writeUnit = deps.writeUnit ?? writeImageUnit;
  if (await alreadyUsed(admin, c.sourceUrl)) return { ok: false, reason: "already used" };
  const stored = await storeCandidateImage(admin, c, verdict, deps);
  if ("error" in stored) return { ok: false, reason: stored.error };
  const { stimulus, removeImage } = stored;
  const imageUrl = stimulus.image_url as string;
  try {
    const questions = await writeUnit(imageUrl, verdict, target, stimulus);
    if (!questions.length) {
      await removeImage();
      return { ok: false, reason: "No question about this image passed the answer check" };
    }
    await insertPassageSets(admin, [{ passage: stimulus, questions }], { table: "draft_questions", ...target, unitPositions: true });
    return { ok: true, questions: questions.length };
  } catch (err) {
    await removeImage();
    logger.warn({ err: (err as Error).message, source: c.sourceUrl }, "[visual-stimulus] use failed");
    return { ok: false, reason: (err as Error).message };
  }
}

/** Copy a screened image into storage and build its stimulus; removeImage undoes the copy. */
export async function storeCandidateImage(admin: SupabaseClient, c: Candidate, verdict: ScreenVerdict, deps: Deps = {}):
  Promise<{ stimulus: Stimulus; removeImage: () => Promise<unknown> } | { error: string }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  let bytes: Uint8Array, type: string;
  try {
    const res = await fetchImpl(c.imageUrl, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!res.ok) return { error: `The image could not be downloaded (${res.status})` };
    type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!type.startsWith("image/")) return { error: "The link is not an image" };
    if (!(type in EXT)) return { error: `Images of type ${type} can't be shown in a browser` };
    if (Number(res.headers.get("content-length")) > MAX_BYTES) return { error: "The image is larger than 15 MB" };
    bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > MAX_BYTES) return { error: "The image is larger than 15 MB" };
  } catch (err) {
    return { error: `The image could not be downloaded (${(err as Error).message})` };
  }

  // A random suffix, so a file left by an attempt that was cut off never blocks the image.
  const path = `gamsat/${c.source}-${c.sourceId.replace(/[^A-Za-z0-9_-]/g, "_")}-${randomUUID().slice(0, 8)}.${EXT[type] || "jpg"}`;
  const { error: upErr } = await admin.storage.from(BUCKET).upload(path, bytes, { contentType: type, upsert: false });
  if (upErr) return { error: `The image could not be stored (${upErr.message})` };
  const imageUrl = admin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  const removeImage = () => admin.storage.from(BUCKET).remove([path]).catch(() => undefined);

  const stimulus: Stimulus = {
    title: "",
    kind: "image",
    body: c.date ? `The following image dates from ${c.date}.` : "Look at the following image.",
    image_url: imageUrl,
    alt_text: verdict.alt_text,
    credit: creditFor(c),
    source_url: c.sourceUrl,
    licence: c.licence,
  };
  return { stimulus, removeImage };
}

/**
 * Search for images of a kind, then screen and use them one at a time until
 * ten units are added or the search runs out. Every image passed over is
 * listed with the reason.
 */
export async function findTen(admin: SupabaseClient, kind: VisualKind, theme: string, target: UnitTarget, deps: Deps = {}): Promise<{ added: number; skipped: Array<{ sourceUrl: string; reason: string }> }> {
  const search = deps.search ?? ((k: VisualKind, t: string, n: number) => searchCandidates(k, t, n));
  const screen = deps.screen ?? screenCandidate;
  const skipped: Array<{ sourceUrl: string; reason: string }> = [];
  let added = 0;
  for (const c of await search(kind, theme, SEARCH_POOL)) {
    if (added >= FIND_TEN) break;
    if (await alreadyUsed(admin, c.sourceUrl)) { skipped.push({ sourceUrl: c.sourceUrl, reason: "already used" }); continue; }
    let verdict: ScreenVerdict;
    try { verdict = await screen(c); } catch (err) { skipped.push({ sourceUrl: c.sourceUrl, reason: `screening failed (${(err as Error).message})` }); continue; }
    if (!verdict.pass) { skipped.push({ sourceUrl: c.sourceUrl, reason: verdict.reason || "did not pass screening" }); continue; }
    const r = await useCandidate(admin, c, verdict, target, deps);
    if (r.ok) added++;
    else skipped.push({ sourceUrl: c.sourceUrl, reason: r.reason });
  }
  return { added, skipped };
}

/** Where a finder unit goes: the subject, topic and subtopic names for a subtopic of the given subject, or null. */
export async function resolveTarget(admin: SupabaseClient, curriculumId: string, subtopicId: string): Promise<UnitTarget | null> {
  const { data: sub } = await admin.from("curriculum_subtopics").select("id, topic_id, curriculum_id, name").eq("id", subtopicId).maybeSingle();
  const s = sub as { topic_id?: string; curriculum_id?: string; name?: string } | null;
  if (!s || s.curriculum_id !== curriculumId) return null;
  const { data: topic } = await admin.from("curriculum_topics").select("name, curriculum_id").eq("id", s.topic_id).maybeSingle();
  const { data: cur } = await admin.from("curricula").select("name").eq("id", curriculumId).maybeSingle();
  const t = topic as { name?: string; curriculum_id?: string } | null;
  const cName = (cur as { name?: string } | null)?.name;
  if (!t?.name || t.curriculum_id !== curriculumId || !cName || !s.name) return null;
  return { subject: cName, topic: t.name, subtopic: s.name, curriculumId, subtopicId, topicCode: subtopicId };
}

// ── Automatic Visual sets (GAMSAT auto-generation) ───────────────────────────

const AUTO_KINDS: VisualKind[] = ["artwork", "cartoon", "photo", "poster"];
/** Themes in the spirit of GAMSAT Section 1 visual units, rotated through. */
const AUTO_THEMES = [
  "work and labour", "childhood", "war and peace", "the city", "nature and the sea", "power and protest",
  "family", "science and progress", "travel and migration", "health and medicine", "leisure", "old age",
];

/** The image kind and theme an automatic Visual run uses: the kind turns over each day, the theme each hour. */
export function autoVisualPick(now: number): { kind: VisualKind; theme: string } {
  const d = new Date(now);
  const day = Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000);
  return { kind: AUTO_KINDS[day % AUTO_KINDS.length], theme: AUTO_THEMES[(day * 24 + d.getUTCHours()) % AUTO_THEMES.length] };
}

type AutoProduced = { unit: { stimulus: Stimulus; questions: PassageQuestion[] }; exam: ExamCheck[] | null };
type AutoDeps = {
  now?: number;
  search?: (kind: VisualKind, theme: string, limit: number) => Promise<Candidate[]>;
  used?: (sourceUrl: string) => Promise<boolean>;
  screen?: (c: Candidate) => Promise<ScreenVerdict>;
  store?: (c: Candidate, verdict: ScreenVerdict) => Promise<{ stimulus: Stimulus; removeImage: () => Promise<unknown> } | { error: string }>;
  /** Write and check the questions for a stored image (every question kept, with its verdict). */
  check?: (stimulus: Stimulus, verdict: ScreenVerdict) => Promise<AutoProduced | null>;
  /** Each set as soon as it's ready (so it's saved even if the run is cut off later). */
  onSet?: (p: AutoProduced) => Promise<void>;
  /** Don't start another image after this time (epoch ms). */
  deadline?: number;
};

/**
 * Up to `count` Visual sets for an automatic run: the kind and theme pick
 * themselves, each image is screened and stored, and its questions are written
 * and checked without dropping any, for the auto-check gates to judge.
 */
export async function autoVisualSets(admin: SupabaseClient, target: UnitTarget, count: number, deps: AutoDeps = {}): Promise<AutoProduced[]> {
  const { kind, theme } = autoVisualPick(deps.now ?? Date.now());
  const search = deps.search ?? ((k: VisualKind, t: string, n: number) => searchCandidates(k, t, n));
  const used = deps.used ?? ((u: string) => alreadyUsed(admin, u));
  const screen = deps.screen ?? screenCandidate;
  const store = deps.store ?? ((c: Candidate, v: ScreenVerdict) => storeCandidateImage(admin, c, v));
  const check = deps.check ?? (async (stimulus: Stimulus, verdict: ScreenVerdict) => {
    const questions = await writeImageQuestions(stimulus.image_url as string, verdict, target, stimulus);
    if (!questions.length) return null;
    const { produceUnitChecked } = await import("./gamsat-units");
    return produceUnitChecked({ style: "visual" as never, topicName: target.topic, subtopicName: target.subtopic }, { write: async () => ({ stimulus, questions }) });
  });
  const out: AutoProduced[] = [];
  for (const c of await search(kind, theme, SEARCH_POOL)) {
    if (out.length >= count) break;
    if (deps.deadline && Date.now() >= deps.deadline) break;
    try {
      if (await used(c.sourceUrl)) continue;
      const verdict = await screen(c);
      if (!verdict.pass) continue;
      const stored = await store(c, verdict);
      if ("error" in stored) continue;
      const produced = await check(stored.stimulus, verdict);
      if (!produced) { await stored.removeImage(); continue; }
      out.push(produced);
      if (deps.onSet) await deps.onSet(produced);
    } catch (err) {
      logger.warn({ err: (err as Error).message, source: c.sourceUrl }, "[visual-stimulus] automatic set failed");
    }
  }
  return out;
}
