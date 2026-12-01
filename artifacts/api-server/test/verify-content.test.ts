import { test } from "node:test";
import assert from "node:assert/strict";
import { verifierContent } from "../src/lib/verify-question.ts";

test("text-only content stays a string", () => {
  assert.equal(verifierContent("p"), "p");
});

test("an image goes first, then the prompt", () => {
  assert.deepEqual(verifierContent("p", "https://a/b.png"), [
    { type: "image", source: { type: "url", url: "https://a/b.png" } },
    { type: "text", text: "p" },
  ]);
});
