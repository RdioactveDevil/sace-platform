// The stimulus of a GAMSAT unit (stored in `passages`, migration
// 20261201000001_gamsat_stimuli.sql): the text, texts, image, table, graph or
// diagram that a unit's questions share. This file keeps a model-written or
// finder-built stimulus well-formed, and describes it in words for the answer
// checker.

import { sanitizeGraph, describeGraph } from "./graph-spec";
import { sanitizeChemFigure, describeChemDiagram } from "./chem-figures";
import { tableText } from "./advice";

export type StimulusKind = "prose" | "poem" | "drama" | "lyrics" | "quote" | "debate" | "image" | "diagram" | "science";
export type StimulusPart = { label: string; kind: StimulusKind; title?: string; body: string; from_position?: number };
export type Licence = "public_domain" | "cc0" | "no_known_restrictions";
export type Stimulus = {
  title: string;
  kind: StimulusKind;
  body: string;
  parts?: StimulusPart[];
  image_url?: string;
  alt_text?: string;
  credit?: string;
  source_url?: string;
  licence?: Licence;
  table_data?: Record<string, unknown>;
  graph?: Record<string, unknown>;
  diagram?: Record<string, unknown>;
};

export const STIMULUS_KINDS: readonly StimulusKind[] = ["prose", "poem", "drama", "lyrics", "quote", "debate", "image", "diagram", "science"];
const LICENCES: readonly Licence[] = ["public_domain", "cc0", "no_known_restrictions"];
const LABELS = ["I", "II", "III", "IV"];
const MAX_PARTS = 4;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const text = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const isKind = (v: unknown): v is StimulusKind => typeof v === "string" && (STIMULUS_KINDS as readonly string[]).includes(v);
const httpsUrl = (v: unknown) => (typeof v === "string" && /^https:\/\//i.test(v.trim()) ? v.trim() : "");

function sanitizeTable(raw: unknown): Obj | null {
  const t = obj(raw);
  if (!Array.isArray(t.headers) || !Array.isArray(t.rows) || !t.headers.length) return null;
  const out: Obj = {
    headers: t.headers.slice(0, 12).map((h) => String(h ?? "")),
    rows: t.rows.slice(0, 40).filter(Array.isArray).map((r) => (r as unknown[]).slice(0, 12).map((c) => String(c ?? ""))),
  };
  const caption = text(t.caption, 200);
  if (caption) out.caption = caption;
  return out;
}

function sanitizeDiagram(raw: unknown): Obj | null {
  const d = obj(raw);
  const out: Obj = {};
  if (typeof d.svg === "string" && /^\s*<svg[\s>]/i.test(d.svg)) out.svg = d.svg.slice(0, 60000);
  if (Array.isArray(d.structures) && d.structures.length) out.structures = d.structures.slice(0, 4);
  const figure = d.figure ? sanitizeChemFigure(d.figure) : null;
  if (figure) out.figure = figure;
  const caption = text(d.caption, 200);
  if (!Object.keys(out).length) return null;
  if (caption) out.caption = caption;
  return out;
}

/** A well-formed stimulus, or null when there is nothing to show or the kind is unknown. */
export function sanitizeStimulus(raw: unknown): Stimulus | null {
  const r = obj(raw);
  if (!isKind(r.kind)) return null;
  const kind = r.kind;
  const s: Stimulus = { title: text(r.title, 200), kind, body: text(r.body, 20000) };

  const parts: StimulusPart[] = (Array.isArray(r.parts) ? r.parts : []).slice(0, MAX_PARTS).map(obj)
    .filter((p) => text(p.body, 20000))
    .map((p, i) => {
      const part: StimulusPart = { label: text(p.label, 12) || LABELS[i], kind: isKind(p.kind) ? p.kind : kind, body: text(p.body, 20000) };
      const title = text(p.title, 200);
      if (title) part.title = title;
      if (Number.isInteger(p.from_position) && (p.from_position as number) >= 2) part.from_position = p.from_position as number;
      return part;
    });
  if (parts.length) s.parts = parts;

  const image = httpsUrl(r.image_url);
  if (image) s.image_url = image;
  for (const k of ["alt_text", "credit"] as const) {
    const v = text(r[k], 1000);
    if (v) s[k] = v;
  }
  const source = httpsUrl(r.source_url);
  if (source) s.source_url = source;
  if (typeof r.licence === "string" && (LICENCES as readonly string[]).includes(r.licence)) s.licence = r.licence as Licence;

  const table = r.table_data ? sanitizeTable(r.table_data) : null;
  if (table) s.table_data = table;
  const graph = r.graph ? sanitizeGraph(r.graph) : null;
  if (graph) s.graph = graph;
  const diagram = r.diagram ? sanitizeDiagram(r.diagram) : null;
  if (diagram) s.diagram = diagram;

  if (!s.body && !s.parts && !s.image_url) return null;
  return s;
}

/** The stimulus in words, as the student sees it, for the answer checker. */
export function describeStimulus(s: Stimulus): string {
  return [
    s.title ? `TITLE: ${s.title}` : "",
    s.body,
    ...(s.parts || []).map((p) =>
      `TEXT ${p.label}:${p.title ? ` ${p.title}` : ""}${p.from_position ? ` (given before question ${p.from_position})` : ""}\n${p.body}`),
    s.table_data ? tableText(s.table_data) : "",
    s.graph ? describeGraph(s.graph) : "",
    s.diagram ? describeChemDiagram(s.diagram) : "",
    s.diagram?.caption ? `DIAGRAM: ${String(s.diagram.caption)}` : "",
    typeof s.diagram?.svg === "string"
      ? `DIAGRAM AS DRAWN (SVG markup; the student sees the picture, so read labels from <text> and positions from coordinates):\n${s.diagram.svg.slice(0, 12000)}`
      : "",
    s.image_url ? `IMAGE: ${s.alt_text || "(no description)"}` : "",
  ].filter(Boolean).join("\n\n");
}
