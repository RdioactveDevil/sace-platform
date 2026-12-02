import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("the database starts each next seed batch, one at a time, with the job's own token", () => {
  const s = readFileSync(new URL("../../../supabase/migrations/20261202000006_gamsat_seed_tick.sql", import.meta.url), "utf8").toLowerCase();
  assert.ok(s.includes("create extension if not exists pg_cron"));
  assert.ok(s.includes("create extension if not exists pg_net"));
  assert.ok(s.includes("add column if not exists step_started_at timestamptz"));
  assert.ok(s.includes("create or replace function public.gamsat_seed_tick()"));
  assert.ok(s.includes("security definer") && s.includes("set search_path"));
  assert.ok(s.includes("net.http_post"));
  assert.ok(s.includes("https://www.gradefarm.com.au/api/admin/gamsat/seed/continue"));
  assert.match(s, /'curriculumid',\s*job\.curriculum_id/);
  assert.match(s, /'token',\s*job\.token/);
  assert.match(s, /where j\.active/);
  assert.match(s, /step_started_at is null or j\.step_started_at < now\(\) - interval '5 minutes'/);
  assert.ok(s.includes("revoke all on function public.gamsat_seed_tick() from public"));
  assert.match(s, /cron\.schedule\(\s*'gamsat-seed-tick',\s*'\* \* \* \* \*'/);
  assert.equal(/authorization|service_role|bearer/.test(s), false, "no key in the database job");
});
