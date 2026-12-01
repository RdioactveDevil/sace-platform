import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseLoc, parseCommons, parseAic, licenceFrom, searchCandidates } from "../src/lib/stimulus-sources.ts";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/stimulus-sources/${name}.json`, import.meta.url), "utf8"));

test("Library of Congress records become candidates", () => {
  const c = parseLoc(fixture("loc"));
  assert.equal(c.length, 1);
  assert.equal(c[0].source, "loc");
  assert.equal(c[0].sourceUrl, "https://www.loc.gov/item/97514880/");
  assert.equal(c[0].imageUrl, "https://tile.loc.gov/storage-services/service/pnp/ppmsca/33500/33531v.jpg");
  assert.equal(c[0].licence, "no_known_restrictions");
  assert.equal(c[0].title, "The political cartoon for the year 1775");
});

test("Wikimedia Commons records become candidates", () => {
  const c = parseCommons(fixture("commons"));
  assert.deepEqual(c.map((x) => x.licence), ["public_domain", "cc0"]);
  assert.equal(c[0].imageUrl, "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Ride_with_Hitler_poster.jpg/1600px-Ride_with_Hitler_poster.jpg");
  assert.equal(c[0].thumbUrl, "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Ride_with_Hitler_poster.jpg/400px-Ride_with_Hitler_poster.jpg");
  assert.equal(c[0].sourceUrl, "https://commons.wikimedia.org/wiki/File:Ride_with_Hitler_poster.jpg");
  assert.equal(c[0].creator, "Weimer Pursell");
  assert.equal(c[0].title, "When you ride alone you ride with Hitler");
  assert.equal(c[1].title, "Old cartoon");
});

test("Art Institute of Chicago records become candidates", () => {
  const c = parseAic(fixture("aic"));
  assert.equal(c.length, 2);
  assert.equal(c[0].imageUrl, "https://www.artic.edu/iiif/2/91138ade-e305-636d-bb7a-ffd9d3d10b96/full/843,/0/default.jpg");
  assert.equal(c[0].thumbUrl, "https://www.artic.edu/iiif/2/91138ade-e305-636d-bb7a-ffd9d3d10b96/full/200,/0/default.jpg");
  assert.equal(c[0].sourceUrl, "https://www.artic.edu/artworks/15826");
  assert.equal(c[0].licence, "public_domain");
});

test("restricted items are dropped", () => {
  assert.equal(licenceFrom("commons", { LicenseShortName: { value: "CC BY-SA 4.0" } }), null);
  assert.equal(licenceFrom("loc", { rights_advisory: "Rights status of individual images not evaluated." }), null);
  assert.equal(licenceFrom("loc", { rights_advisory: ["Publication may be restricted."] }), null);
  assert.equal(licenceFrom("aic", { is_public_domain: false }), null);
  assert.ok(parseAic(fixture("aic")).every((c) => c.sourceId !== "999999"));
});

test("searchCandidates survives a source failing", async () => {
  const fetchImpl = (async (url: string | URL) => {
    const u = String(url);
    if (u.includes("loc.gov")) return new Response(JSON.stringify(fixture("loc")), { status: 200 });
    return new Response("rate limited", { status: 429 });
  }) as typeof fetch;
  const c = await searchCandidates("cartoon", "revolution", 10, fetchImpl);
  assert.equal(c.length, 1);
  assert.equal(c[0].source, "loc");
});

test("searchCandidates sends a generic user agent and removes duplicates", async () => {
  const seen: string[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    seen.push(String(new Headers(init?.headers).get("user-agent")));
    const u = String(url);
    return new Response(JSON.stringify(u.includes("loc.gov") ? fixture("loc") : fixture("commons")), { status: 200 });
  }) as typeof fetch;
  const c = await searchCandidates("poster", "", 10, fetchImpl);
  assert.ok(seen.every((ua) => ua.startsWith("GradeFarm-StimulusFinder/1.0")));
  assert.equal(new Set(c.map((x) => x.sourceUrl)).size, c.length);
  assert.equal(c.length, 3);
});

test("Commons TIFF scans are left out", () => {
  assert.ok(parseCommons(fixture("commons")).every((c) => !/\.tiff?($|\/)/i.test(c.sourceUrl)));
});
