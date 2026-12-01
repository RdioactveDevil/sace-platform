import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = () => readFileSync(new URL("../../../supabase/migrations/20261201000003_gamsat_bank.sql", import.meta.url), "utf8");

test("the bank migration adds every column, function, policy and table", () => {
  const s = sql();
  for (const name of [
    "target_questions", "checks jsonb", "decision text", "is_gamsat_reviewer boolean",
    "function public.is_gamsat_reviewer()", "function public.gamsat_subject_names()",
    "draft_questions_gamsat_reviewer_select", "draft_questions_gamsat_reviewer_update",
    "questions_gamsat_reviewer_select", "passages_gamsat_reviewer_select",
    "create table if not exists public.writing_themes", "writing_themes_read_approved", "writing_themes_staff",
  ]) assert.ok(s.includes(name), `missing ${name}`);
});

test("reviewer policies are limited to GAMSAT and never insert live questions", () => {
  const s = sql();
  const policies = s.split(/create policy/i).slice(1).filter((p) => /gamsat_reviewer/.test(p.split("\n")[0]));
  assert.ok(policies.length >= 4);
  for (const p of policies) assert.ok(/gamsat_subject_names\(\)|level_label = 'GAMSAT'/.test(p), p.split("\n")[0]);
  assert.doesNotMatch(s, /create policy[^;]*on public\.questions[^;]*for insert/i);
});

test("targets are seeded from the design", () => {
  const s = sql();
  assert.match(s, /'Prose',\s*90\)/);
  assert.match(s, /'Biology',\s*120\)/);
  assert.match(s, /'Quantitative reasoning',\s*15\)/);
});
