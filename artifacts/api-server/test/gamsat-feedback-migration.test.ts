import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = () => readFileSync(new URL("../../../supabase/migrations/20261202000003_gamsat_feedback.sql", import.meta.url), "utf8");

test("feedback tables are server-written and read-own", () => {
  const s = sql().toLowerCase();
  for (const t of ["gamsat_targets", "gamsat_essay_marks"]) {
    assert.ok(s.includes(`create table if not exists public.${t}`), `missing table ${t}`);
    assert.match(s, new RegExp(`alter table public\\.${t} enable row level security`));
  }
  const policies = s.match(/create policy[^;]+;/g) || [];
  assert.equal(policies.length, 2);
  for (const p of policies) {
    assert.match(p, /for select/);
    assert.match(p, /using \(user_id = auth\.uid\(\)\)/);
  }
  for (const bad of ["for insert", "for update", "for delete", "for all"]) assert.equal(s.includes(bad), false, `unexpected ${bad}`);
  assert.equal((s.match(/between 0 and 100/g) || []).length, 2);
  assert.ok(s.includes("references public.writing_attempts") && s.includes("on delete cascade"));
});
