import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("seed jobs live in a server-only table", () => {
  const s = readFileSync(new URL("../../../supabase/migrations/20261202000005_gamsat_seed_jobs.sql", import.meta.url), "utf8").toLowerCase();
  assert.ok(s.includes("create table if not exists public.gamsat_seed_jobs"));
  for (const col of ["curriculum_id uuid primary key", "active boolean not null default false", "token text", "skip text[] not null default '{}'", "state jsonb", "progress jsonb", "note text", "started_by uuid", "started_at timestamptz", "heartbeat_at timestamptz", "updated_at timestamptz"]) assert.ok(s.includes(col), `missing ${col}`);
  assert.ok(s.includes("alter table public.gamsat_seed_jobs enable row level security"));
  assert.equal(/create policy/.test(s), false);
});
