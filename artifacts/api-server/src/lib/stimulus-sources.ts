// Public-domain image collections the GAMSAT visual finder searches. Each
// adapter turns one collection's search response into Candidates, keeping
// only items whose licence lets GradeFarm use them: public domain, CC0, or the
// Library of Congress's "No known restrictions on publication".
//
//   loc      Library of Congress (www.loc.gov/photos JSON): cartoons, posters, prints, photos
//   commons  Wikimedia Commons (MediaWiki imageinfo + extmetadata)
//   aic      Art Institute of Chicago (api.artic.edu, IIIF images)
//
// The Met is not used: its search endpoint was retired in October 2026 and
// its replacement refuses automated requests.

import type { Licence } from "./stimulus";

export type VisualKind = "cartoon" | "poster" | "artwork" | "photo";
export type CandidateSource = "loc" | "commons" | "aic";
export type Candidate = {
  source: CandidateSource;
  sourceId: string;
  title: string;
  creator?: string;
  date?: string;
  imageUrl: string;
  thumbUrl: string;
  sourceUrl: string;
  licence: Licence;
};

export const USER_AGENT = "GradeFarm-StimulusFinder/1.0 (https://gradefarm.com.au)";
const TIMEOUT_MS = 10_000;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const firstText = (v: unknown) => str(Array.isArray(v) ? v[0] : v);
const stripTags = (html: string) => html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

/** The licence an item's rights information allows, or null when GradeFarm can't use it. */
export function licenceFrom(source: CandidateSource, raw: Obj): Licence | null {
  if (source === "loc") {
    const advisory = arr(raw.rights_advisory).length ? arr(raw.rights_advisory).map(str).join(" ") : str(raw.rights_advisory);
    return /no known restrictions/i.test(advisory) ? "no_known_restrictions" : null;
  }
  if (source === "commons") {
    const name = str(obj(raw.LicenseShortName).value);
    if (/^(public domain|pd\b|pd-)/i.test(name)) return "public_domain";
    if (/^cc0/i.test(name)) return "cc0";
    return null;
  }
  return raw.is_public_domain === true ? "public_domain" : null;
}

/** Library of Congress search results (www.loc.gov/photos/?…&fo=json): single digitised images only. */
export function parseLoc(json: unknown): Candidate[] {
  return arr(obj(json).results).map(obj).flatMap((r): Candidate[] => {
    const images = arr(r.image_url).map(str).filter((u) => /^https:\/\/tile\.loc\.gov\/.+\.(jpe?g|png|gif)(#|$)/i.test(u));
    const item = obj(r.item);
    const licence = licenceFrom("loc", item);
    const sourceUrl = str(r.url);
    if (!images.length || !licence || !/^https:\/\//.test(sourceUrl)) return [];
    const clean = (u: string) => u.replace(/#.*$/, "");
    return [{
      source: "loc",
      sourceId: sourceUrl.replace(/\/+$/, "").split("/").pop() || sourceUrl,
      title: str(r.title),
      creator: firstText(item.creators) || firstText(r.contributor) || undefined,
      date: str(r.date) || undefined,
      imageUrl: clean(images[images.length - 1]),
      thumbUrl: clean(images[0]),
      sourceUrl,
      licence,
    }];
  });
}

/** Wikimedia Commons: action=query, generator=search, prop=imageinfo with url and extmetadata. */
export function parseCommons(json: unknown): Candidate[] {
  const pages = Object.values(obj(obj(json).query).pages ?? {}).map(obj);
  pages.sort((a, b) => Number(a.index ?? a.pageid) - Number(b.index ?? b.pageid));
  return pages.flatMap((p): Candidate[] => {
    const info = obj(arr(p.imageinfo)[0]);
    const meta = obj(info.extmetadata);
    const licence = licenceFrom("commons", meta);
    // A 1600 px rendering, not the original (scans run to tens of MB); TIFFs
    // are left out, as browsers can't show them.
    const original = str(info.url);
    const imageUrl = str(info.thumburl);
    const sourceUrl = str(info.descriptionurl);
    if (/\.tiff?$/i.test(original)) return [];
    if (!licence || !/^https:\/\//.test(imageUrl) || !/^https:\/\//.test(sourceUrl)) return [];
    const fileTitle = str(p.title).replace(/^File:/, "").replace(/\.[a-z0-9]+$/i, "").replace(/_/g, " ");
    return [{
      source: "commons",
      sourceId: String(p.pageid ?? fileTitle),
      title: stripTags(str(obj(meta.ObjectName).value)) || fileTitle,
      creator: stripTags(str(obj(meta.Artist).value)) || undefined,
      date: stripTags(str(obj(meta.DateTimeOriginal).value)) || undefined,
      imageUrl,
      thumbUrl: imageUrl.replace(/\/(\d+)px-([^/]+)$/, "/400px-$2"),
      sourceUrl,
      licence,
    }];
  });
}

/** Art Institute of Chicago: /api/v1/artworks/search with id, title, artist_display, date_display, image_id, is_public_domain. */
export function parseAic(json: unknown): Candidate[] {
  const j = obj(json);
  const iiif = str(obj(j.config).iiif_url) || "https://www.artic.edu/iiif/2";
  return arr(j.data).map(obj).flatMap((a): Candidate[] => {
    const licence = licenceFrom("aic", a);
    const imageId = str(a.image_id);
    if (!licence || !imageId) return [];
    return [{
      source: "aic",
      sourceId: String(a.id),
      title: str(a.title),
      creator: str(a.artist_display).split("\n")[0] || undefined,
      date: str(a.date_display) || undefined,
      imageUrl: `${iiif}/${imageId}/full/843,/0/default.jpg`,
      thumbUrl: `${iiif}/${imageId}/full/200,/0/default.jpg`,
      sourceUrl: `https://www.artic.edu/artworks/${a.id}`,
      licence,
    }];
  });
}

const KIND_SOURCES: Record<VisualKind, CandidateSource[]> = {
  cartoon: ["loc", "commons"],
  poster: ["loc", "commons"],
  photo: ["loc", "commons"],
  artwork: ["aic"],
};
const KIND_WORDS: Record<VisualKind, string> = {
  cartoon: "political cartoon",
  poster: "poster",
  photo: "photograph",
  artwork: "",
};

function searchUrl(source: CandidateSource, kind: VisualKind, theme: string, limit: number): string {
  const q = [KIND_WORDS[kind], theme.trim()].filter(Boolean).join(" ") || "painting";
  const e = encodeURIComponent;
  if (source === "loc") {
    return `https://www.loc.gov/photos/?q=${e(q)}&fa=${e("online-format:image|original-format:photo, print, drawing")}&fo=json&c=${limit * 2}&at=results`;
  }
  if (source === "commons") {
    return "https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6"
      + `&gsrsearch=${e(`${q} filetype:bitmap`)}&gsrlimit=${limit}&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=1600`
      + `&iiextmetadatafilter=${e("LicenseShortName|Artist|DateTimeOriginal|ObjectName")}`;
  }
  return `https://api.artic.edu/api/v1/artworks/search?q=${e(q)}&limit=${limit}`
    + `&fields=id,title,artist_display,date_display,image_id,is_public_domain&query[term][is_public_domain]=true`;
}

const PARSERS: Record<CandidateSource, (json: unknown) => Candidate[]> = { loc: parseLoc, commons: parseCommons, aic: parseAic };

async function searchSource(source: CandidateSource, kind: VisualKind, theme: string, limit: number, fetchImpl: typeof fetch): Promise<Candidate[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(searchUrl(source, kind, theme, limit), { headers: { "user-agent": USER_AGENT, accept: "application/json" }, signal: controller.signal });
    if (!res.ok) return [];
    return PARSERS[source](await res.json());
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Candidates for a kind of image on an optional theme, from that kind's
 * collections in parallel, taken in turn from each, without repeats. A
 * collection that fails or times out is skipped.
 */
export async function searchCandidates(kind: VisualKind, theme: string, limit: number, fetchImpl: typeof fetch = fetch): Promise<Candidate[]> {
  const lists = await Promise.all(KIND_SOURCES[kind].map((s) => searchSource(s, kind, theme, limit, fetchImpl)));
  const out: Candidate[] = [];
  const seen = new Set<string>();
  for (let i = 0; out.length < limit && lists.some((l) => i < l.length); i++) {
    for (const l of lists) {
      const c = l[i];
      if (c && !seen.has(c.sourceUrl) && out.length < limit) { seen.add(c.sourceUrl); out.push(c); }
    }
  }
  return out;
}
