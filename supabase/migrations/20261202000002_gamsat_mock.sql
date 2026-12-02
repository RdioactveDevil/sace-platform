-- GAMSAT full mocks (docs/superpowers/specs/2026-12-02-gamsat-mock-design.md):
-- fixed mock papers whose content lives apart from the practice bank, the
-- attempts students make at them, and bank targets raised so practice keeps
-- 300 questions per section once two mocks are filled.

-- A mock paper: Section 1 and Section 3 questions, plus a Task A and Task B theme.
create table if not exists public.mock_papers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  status text not null default 'draft' check (status in ('draft', 'live', 'retired')),
  s1_curriculum_id uuid,
  s3_curriculum_id uuid,
  theme_a_id uuid,
  theme_b_id uuid,
  blueprint jsonb not null,
  item_order jsonb,
  -- Bumped on every change to the paper's content, so two reviewers adding to
  -- the same topic at once can't both overfill it (the second one retries).
  fill_version int not null default 0,
  published_at timestamptz,
  created_at timestamptz not null default now()
);

-- Copies of the stimuli of units published into a mock (never read by practice).
create table if not exists public.mock_passages (
  id uuid primary key default gen_random_uuid(),
  paper_id uuid not null references public.mock_papers on delete cascade,
  title text,
  kind text,
  body text,
  parts jsonb,
  image_url text,
  alt_text text,
  credit text,
  source_url text,
  licence text,
  table_data jsonb,
  graph jsonb,
  diagram jsonb,
  created_at timestamptz not null default now()
);

-- The questions of a mock paper.
create table if not exists public.mock_questions (
  id uuid primary key default gen_random_uuid(),
  paper_id uuid not null references public.mock_papers on delete cascade,
  section text not null check (section in ('s1', 's3')),
  topic text,
  subtopic text,
  mock_passage_id uuid references public.mock_passages on delete cascade,
  set_position int,
  question text not null,
  options jsonb not null,
  answer_index int not null,
  solution text,
  difficulty int,
  skills text[],
  diagram jsonb,
  table_data jsonb,
  graph jsonb,
  image_url text,
  checks jsonb,
  source_draft_id uuid,
  voided_at timestamptz,
  created_at timestamptz not null default now()
);

-- One sitting of a mock by a student: the Writing sitting or the Reasoning sitting.
create table if not exists public.mock_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  paper_id uuid not null references public.mock_papers on delete cascade,
  sitting text not null check (sitting in ('writing', 'reasoning')),
  first_attempt boolean not null,
  state jsonb not null default '{}',
  answers jsonb not null default '{}',
  essays jsonb not null default '{}',
  scores jsonb,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create unique index if not exists mock_attempts_first on public.mock_attempts (user_id, paper_id, sitting) where first_attempt;

-- Mock content is read only through the API (service role): no policies.
alter table public.mock_papers enable row level security;
alter table public.mock_passages enable row level security;
alter table public.mock_questions enable row level security;
alter table public.mock_attempts enable row level security;
drop policy if exists mock_attempts_read_own on public.mock_attempts;
create policy mock_attempts_read_own on public.mock_attempts for select using (user_id = auth.uid());

-- Where a reviewed draft went: 'bank' or a mock paper id.
alter table public.draft_questions add column if not exists published_to text;

-- A theme held for a mock: never served by Essay Marker or readable by students.
alter table public.writing_themes add column if not exists mock_paper_id uuid references public.mock_papers on delete set null;
drop policy if exists writing_themes_read_approved on public.writing_themes;
create policy writing_themes_read_approved on public.writing_themes for select
  to authenticated using (status = 'approved' and mock_paper_id is null);

-- Targets: practice target + two mocks' worth, only where the old default stands.
update public.curriculum_topics t set target_questions = v.new_target
from public.curricula c, (values
  ('GAMSAT Section 1', 'Prose', 90, 128), ('GAMSAT Section 1', 'Poetry', 35, 49), ('GAMSAT Section 1', 'Drama & lyrics', 20, 28),
  ('GAMSAT Section 1', 'Comparing texts', 25, 35), ('GAMSAT Section 1', 'Arguments', 25, 35), ('GAMSAT Section 1', 'Visual', 45, 63),
  ('GAMSAT Section 1', 'Diagrams', 15, 21), ('GAMSAT Section 1', 'Short stimuli', 20, 28), ('GAMSAT Section 1', 'Social science data', 25, 37),
  ('GAMSAT Section 3', 'Biology', 120, 180), ('GAMSAT Section 3', 'General Chemistry', 70, 106), ('GAMSAT Section 3', 'Organic Chemistry', 50, 74),
  ('GAMSAT Section 3', 'Physics', 45, 67), ('GAMSAT Section 3', 'Quantitative reasoning', 15, 23)
) as v(subject, topic, old_target, new_target)
where t.curriculum_id = c.id and c.name = v.subject and t.name = v.topic and t.target_questions = v.old_target;
