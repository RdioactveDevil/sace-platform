-- GAMSAT unit stimuli: passages take the new kinds and columns, licences are
-- limited to the three accepted ones, an image is used only once, old passages
-- still insert, and the migration can run twice.
--
-- Runs against a scratch Postgres with just the tables involved:
--   psql -v ON_ERROR_STOP=1 -f <this file> -v migration=<path to the migration>
-- Fails (raises) on the first broken rule; prints PASS at the end.

create table public.curricula (id uuid primary key default gen_random_uuid());
create table public.curriculum_subtopics (id uuid primary key default gen_random_uuid());
create table public.passages (
  id             uuid primary key default gen_random_uuid(),
  curriculum_id  uuid references public.curricula(id) on delete set null,
  subtopic_id    uuid references public.curriculum_subtopics(id) on delete set null,
  title          text not null default '',
  kind           text not null default 'prose' check (kind in ('prose', 'poem')),
  body           text not null,
  created_at     timestamptz not null default now()
);
create table public.draft_questions (id uuid primary key default gen_random_uuid());
create table public.curriculum_topics (
  id uuid primary key default gen_random_uuid(),
  question_style text not null default 'standard',
  constraint curriculum_topics_question_style_check check (question_style in ('standard', 'passage'))
);

\i :migration
\i :migration

do $$
declare ok boolean;
begin
  insert into public.passages (kind, body, image_url, credit, licence, source_url)
    values ('image', 'The following poster was published in 1943.', 'https://x.supabase.co/q/a.png',
            'Weimer Pursell, 1943. Library of Congress. No known restrictions.', 'no_known_restrictions',
            'https://www.loc.gov/item/1');

  ok := false;
  begin insert into public.passages (kind, body) values ('cartoon', 'x');
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: kind cartoon was accepted'; end if;

  ok := false;
  begin insert into public.passages (kind, body, licence) values ('image', '', 'cc_by_sa');
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: licence cc_by_sa was accepted'; end if;

  ok := false;
  begin insert into public.passages (kind, body, source_url) values ('image', '', 'https://www.loc.gov/item/1');
  exception when unique_violation then ok := true; end;
  if not ok then raise exception 'FAIL: the same source_url was accepted twice'; end if;

  insert into public.passages (title, kind, body) values ('Old', 'prose', 'An old passage.');

  insert into public.passages (kind, body, parts, table_data, graph, diagram, alt_text)
    values ('science', 'Use the following information.', '[{"label":"I","kind":"science","body":"x"}]',
            '{"headers":["a"],"rows":[["1"]]}', '{"points":[]}', '{"svg":"<svg/>"}', 'n/a');

  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'draft_questions' and column_name = 'set_position') then
    raise exception 'FAIL: draft_questions.set_position is missing';
  end if;

  insert into public.curriculum_topics (question_style) values ('standard'), ('passage'),
    ('gamsat_text'), ('gamsat_compare'), ('gamsat_short'), ('gamsat_debate'), ('gamsat_diagram'), ('gamsat_data'), ('gamsat_science');

  ok := false;
  begin insert into public.curriculum_topics (question_style) values ('gamsat_essay');
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: an unknown question style was accepted'; end if;

  raise notice 'PASS';
end $$;
