-- GAMSAT unit stimuli: a passage becomes the shared stimulus of any unit of
-- questions, not only a reading passage or poem.
--
-- • kind gains drama, lyrics, quote (a proverb or one-line quotation), debate
--   (a proposition and comments to sort), image (cartoon, poster, artwork,
--   photo), diagram and science (an experiment or data stimulus).
-- • parts holds several texts in one unit ([{ label, kind, title?, body,
--   from_position? }]); a part with from_position is extra information given
--   from that question of the unit onwards.
-- • image_url (always a copy in the question-images bucket), alt_text,
--   credit, source_url and licence describe an image stimulus. licence is one
--   of public_domain, cc0, no_known_restrictions; a source image is used once.
-- • table_data, graph and diagram are a stimulus figure, in the shapes
--   questions already use.
-- • draft_questions.set_position keeps a question's place in its unit through
--   review (questions already has it).

alter table public.passages drop constraint if exists passages_kind_check;
alter table public.passages add constraint passages_kind_check
  check (kind in ('prose', 'poem', 'drama', 'lyrics', 'quote', 'debate', 'image', 'diagram', 'science'));

alter table public.passages
  add column if not exists parts       jsonb,
  add column if not exists image_url   text,
  add column if not exists alt_text    text,
  add column if not exists credit      text,
  add column if not exists source_url  text,
  add column if not exists licence     text,
  add column if not exists table_data  jsonb,
  add column if not exists graph       jsonb,
  add column if not exists diagram     jsonb;

alter table public.passages drop constraint if exists passages_licence_check;
alter table public.passages add constraint passages_licence_check
  check (licence is null or licence in ('public_domain', 'cc0', 'no_known_restrictions'));

create unique index if not exists passages_source_url_key
  on public.passages (source_url) where source_url is not null;

alter table public.draft_questions
  add column if not exists set_position smallint;

-- A topic's question_style picks its generator: standard questions, reading
-- passages, or one of the GAMSAT unit formats (artifacts/api-server/src/lib/
-- gamsat-units.ts).
alter table public.curriculum_topics drop constraint if exists curriculum_topics_question_style_check;
alter table public.curriculum_topics add constraint curriculum_topics_question_style_check
  check (question_style in ('standard', 'passage', 'gamsat_text', 'gamsat_compare', 'gamsat_short',
                            'gamsat_debate', 'gamsat_diagram', 'gamsat_data', 'gamsat_science'));
