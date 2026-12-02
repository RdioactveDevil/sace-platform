import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = () => readFileSync(new URL("../../../supabase/migrations/20261202000002_gamsat_mock.sql", import.meta.url), "utf8");

test("the mock migration adds every table, column, index and policy", () => {
  const s = sql();
  for (const name of [
    "create table if not exists public.mock_papers", "create table if not exists public.mock_passages",
    "create table if not exists public.mock_questions", "create table if not exists public.mock_attempts",
    "mock_attempts_first", "mock_attempts_read_own", "published_to text", "mock_paper_id uuid",
    "voided_at", "item_order", "first_attempt boolean not null",
  ]) assert.ok(s.includes(name), `missing ${name}`);
  for (const t of ["mock_papers", "mock_passages", "mock_questions", "mock_attempts"]) assert.match(s, new RegExp(`alter table public\\.${t} enable row level security`));
});

test("mock content has no policies, so only the API can read it", () => {
  const s = sql();
  for (const t of ["mock_papers", "mock_passages", "mock_questions"]) assert.doesNotMatch(s, new RegExp(`create policy[^;]*on public\\.${t}\\b`));
});

test("mock themes are hidden from students", () => {
  const p = sql().split(/create policy/i).find((x) => x.trimStart().startsWith("writing_themes_read_approved"))!;
  assert.match(p, /status = 'approved' and mock_paper_id is null/);
});

test("targets rise so practice keeps 300 per section", () => {
  const s = sql();
  assert.match(s, /'Prose',\s*90,\s*128/);
  assert.match(s, /'Biology',\s*120,\s*180/);
  const rows = [...s.matchAll(/\('(GAMSAT Section [13])',\s*'[^']+',\s*\d+,\s*(\d+)\)/g)];
  const sum = (sec: string) => rows.filter((r) => r[1] === sec).reduce((n, r) => n + Number(r[2]), 0);
  assert.equal(sum("GAMSAT Section 1"), 424);
  assert.equal(sum("GAMSAT Section 3"), 450);
});
