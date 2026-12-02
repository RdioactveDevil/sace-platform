import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = () => readFileSync(new URL("../../../supabase/migrations/20261202000004_gamsat_autogen.sql", import.meta.url), "utf8").toLowerCase();

test("autogen migration adds its columns, run table and lock", () => {
  const s = sql();
  for (const col of ["auto_checked boolean not null default false", "reviewed_at timestamptz", "reviewed_by uuid", "pulled_at timestamptz", "gate_report jsonb", "fix_log jsonb not null default '[]'"]) {
    assert.ok(s.includes(`add column if not exists ${col}`), `missing passages.${col}`);
  }
  assert.ok(s.includes("create table if not exists public.gamsat_generation_runs"));
  for (const col of ["curriculum_id uuid", "topic_id uuid not null", "subtopic_id uuid", "triggered_by uuid", "kind text", "started_at timestamptz", "finished_at timestamptz", "sets_attempted int", "sets_live int", "sets_queued int", "error text"]) {
    assert.ok(s.includes(col), `missing run column ${col}`);
  }
  assert.match(s, /'topup'\s*,\s*'comeback'\s*,\s*'seed'/);
  assert.ok(s.includes("create unique index if not exists gamsat_generation_runs_open"));
  assert.ok(s.includes("where finished_at is null"));
  assert.ok(s.includes("alter table public.gamsat_generation_runs enable row level security"));
  assert.equal(/create policy[^;]*gamsat_generation_runs/.test(s), false, "no policies on the run table");
  for (const stmt of s.split(";").map((x) => x.trim()).filter((x) => x.startsWith("create table") || x.startsWith("create index") || x.startsWith("create unique index"))) {
    assert.match(stmt, /if not exists/, `not idempotent: ${stmt.slice(0, 60)}`);
  }
});
