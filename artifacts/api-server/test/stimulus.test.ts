import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeStimulus, describeStimulus } from "../src/lib/stimulus.ts";

test("a plain prose passage passes through", () => {
  assert.deepEqual(sanitizeStimulus({ title: "T", kind: "prose", body: "x" }), { title: "T", kind: "prose", body: "x" });
});

test("unknown kinds and licences are dropped", () => {
  assert.equal(sanitizeStimulus({ title: "T", kind: "cartoon", body: "x" }), null);
  const s = sanitizeStimulus({ title: "T", kind: "image", body: "", image_url: "https://x/y.png", licence: "cc_by_sa" });
  assert.ok(s);
  assert.ok(!("licence" in s));
});

test("parts get labels and keep only valid follow-on positions", () => {
  const s = sanitizeStimulus({
    title: "War poems", kind: "poem", body: "",
    parts: [{ body: "a" }, { body: "b", from_position: 1 }, { body: "c", from_position: 3 }],
  });
  assert.ok(s?.parts);
  assert.deepEqual(s.parts.map((p) => p.label), ["I", "II", "III"]);
  assert.deepEqual(s.parts.map((p) => p.kind), ["poem", "poem", "poem"]);
  assert.ok(!("from_position" in s.parts[1]));
  assert.equal(s.parts[2].from_position, 3);
});

test("an image with no body is kept", () => {
  const s = sanitizeStimulus({ title: "", kind: "image", image_url: "https://x/y.png", alt_text: "A man…", body: "" });
  assert.notEqual(s, null);
  assert.equal(s?.image_url, "https://x/y.png");
});

test("a stimulus with nothing to show is refused", () => {
  assert.equal(sanitizeStimulus({ title: "T", kind: "prose", body: "  " }), null);
});

test("describeStimulus lists parts, table and image text", () => {
  const s = sanitizeStimulus({
    title: "Diets", kind: "science", body: "Three groups were overfed.",
    parts: [{ label: "I", body: "First." }, { label: "II", body: "Then more.", from_position: 3 }],
    table_data: { headers: ["Diet", "Gain (kg)"], rows: [["High fat", "3.6"]] },
    image_url: "https://x/y.png", alt_text: "A man reading",
  });
  assert.ok(s);
  const d = describeStimulus(s);
  assert.match(d, /Three groups were overfed\./);
  assert.match(d, /TEXT II:/);
  assert.match(d, /\(given before question 3\)/);
  assert.match(d, /3\.6/);
  assert.match(d, /IMAGE: A man reading/);
});

test("describeStimulus gives the checker a diagram's labels and shapes", () => {
  const s = sanitizeStimulus({
    title: "", kind: "diagram", body: "The grid places four careers.",
    diagram: { svg: '<svg viewBox="0 0 400 300"><line x1="200" y1="0" x2="200" y2="300"/><text x="10" y="20">Benefit to self</text><text x="210" y="280">Nurse</text><rect x="0" y="0" width="10" height="10"/></svg>', caption: "Figure 1" },
  });
  assert.ok(s);
  const d = describeStimulus(s);
  assert.match(d, /Benefit to self/);
  assert.match(d, /Nurse/);
  assert.match(d, /<line x1="200"/);
});
