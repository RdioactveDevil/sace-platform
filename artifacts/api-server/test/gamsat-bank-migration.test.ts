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

const fix = () => readFileSync(new URL("../../../supabase/migrations/20261202000001_gamsat_bank_security.sql", import.meta.url), "utf8");

test("the security fix stops people giving themselves the reviewer role", () => {
  const s = fix();
  assert.match(s, /new\.is_gamsat_reviewer\s*:=\s*old\.is_gamsat_reviewer/);
  // Every column the existing guard protects is still protected.
  for (const c of ["is_admin", "is_tutor", "deactivated_at", "xp", "league_tier", "parent_consent_at"]) assert.match(s, new RegExp(`new\\.${c}\\s*:=\\s*old\\.${c}`));
  assert.match(s, /before insert on public\.profiles/i);
});

test("reviewers can only read themes and can't move drafts out of GAMSAT", () => {
  const s = fix();
  assert.match(s, /drop policy if exists writing_themes_staff on public\.writing_themes/);
  assert.match(s, /create policy writing_themes_staff_read on public\.writing_themes for select/);
  assert.doesNotMatch(s, /writing_themes[^;]*for all/);
  const upd = s.split(/create policy/i).find((p) => p.trimStart().startsWith("draft_questions_gamsat_reviewer_update"))!;
  assert.match(upd, /curriculum_id in \(select id from public\.curricula where level_label = 'GAMSAT'\)/);
  assert.match(upd, /passage_id is null or passage_id in/);
  assert.match(upd, /subtopic_id is null or subtopic_id in/);
});
