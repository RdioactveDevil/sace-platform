-- Referrals, acquisition and the free week (migration 20261203000000_referrals.sql).
--
-- Runs against a scratch Postgres with just the tables involved:
--   psql -v ON_ERROR_STOP=1 -f <this file> -v migration=<path to the migration>
-- Fails (raises) on the first broken rule; prints PASS at the end.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;

-- ── Stand-ins for Supabase and earlier migrations ──────────────────────────
create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  email_confirmed_at timestamptz
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid
$$;

create table public.profiles (
  id uuid primary key references auth.users (id),
  dob date, year_level integer,
  is_admin boolean not null default false, is_tutor boolean not null default false
);
create table public.user_subscriptions (user_id uuid, active boolean, source text);
create table public.platform_settings (key text primary key, value jsonb);
insert into public.platform_settings values ('pricing', '{"free_daily_questions": 3, "free_daily_ai_messages": 10}');
create table public.free_question_usage (user_id uuid, day date, used integer not null default 0, primary key (user_id, day));
create function public.free_question_limit() returns integer language sql stable as $$
  select (value ->> 'free_daily_questions')::integer from platform_settings where key = 'pricing'
$$;
create function public.needs_parent_consent(p_dob date, p_year_level integer) returns boolean language sql stable as $$
  select case when p_dob is not null
    then p_dob > ((now() at time zone 'Australia/Adelaide')::date - interval '15 years')::date
    else coalesce(p_year_level <= 9, false) end
$$;
create table public.answer_log (
  id bigserial primary key, user_id uuid not null, question_id text, correct boolean, answered_at timestamptz default now()
);

\i :migration

-- ── Helpers ─────────────────────────────────────────────────────────────────
create function pg_temp.mk(p_age interval, p_confirmed boolean, p_year integer) returns uuid language plpgsql as $$
declare u uuid;
begin
  insert into auth.users (created_at, email_confirmed_at)
    values (now() - p_age, case when p_confirmed then now() end) returning id into u;
  insert into public.profiles (id, year_level) values (u, p_year);
  return u;
end $$;
create function pg_temp.as_user(u uuid) returns void language sql as $$
  select set_config('test.uid', coalesce(u::text, ''), false)
$$;
create function pg_temp.answer(u uuid, n integer) returns void language sql as $$
  insert into public.answer_log (user_id, question_id, correct) select u, 'q' || g, true from generate_series(1, n) g
$$;

do $$
declare
  mia uuid := pg_temp.mk('30 days', true, 12);    -- referrer
  sam uuid := pg_temp.mk('1 hour', true, 11);     -- referred friend
  kid uuid := pg_temp.mk('30 days', true, 7);     -- under 15
  old uuid := pg_temp.mk('60 days', true, 12);    -- account too old to attribute
  unc uuid := pg_temp.mk('1 hour', false, 12);    -- email not confirmed
  r json; code text; code2 text; b timestamptz;
begin
  -- Share codes
  perform pg_temp.as_user(mia);
  r := public.my_referral();
  code := r ->> 'code';
  if code !~ '^GF[A-Z2-9]{6}$' then raise exception 'bad code %', code; end if;
  if (r ->> 'joined')::int <> 0 or r ->> 'boost_until' is not null then raise exception 'fresh referral stats wrong: %', r; end if;
  code2 := public.my_referral() ->> 'code';
  if code2 <> code then raise exception 'code changed on second call'; end if;

  perform pg_temp.as_user(kid);
  r := public.my_referral();
  if r ->> 'code' is not null or r ->> 'reason' <> 'under_15' then raise exception 'under-15 got a code: %', r; end if;

  -- Acquisition: utm cleaned, referrer linked, only once
  perform pg_temp.as_user(sam);
  r := public.record_acquisition(lower(code), '{"utm_source":"tiktok","utm_campaign":"y12","evil":"x","utm_term":5}'::jsonb, '/r/' || code, now() - interval '2 days');
  if not (r ->> 'recorded')::boolean or not (r ->> 'new_account')::boolean or not (r ->> 'referred')::boolean then
    raise exception 'first record wrong: %', r;
  end if;
  if (select utm from account_acquisition where user_id = sam) <> '{"utm_source":"tiktok","utm_campaign":"y12"}'::jsonb then
    raise exception 'utm not cleaned: %', (select utm from account_acquisition where user_id = sam);
  end if;
  if (select referrer_id from account_acquisition where user_id = sam) <> mia then raise exception 'referrer not linked'; end if;
  r := public.record_acquisition('ZZZZ99', '{}'::jsonb, '/', now());
  if (r ->> 'recorded')::boolean then raise exception 'recorded twice'; end if;

  -- Old accounts aren't attributed; nobody refers themselves; unknown codes are ignored
  perform pg_temp.as_user(old);
  if (public.record_acquisition(code, '{}', '/', now()) ->> 'recorded')::boolean then raise exception 'old account recorded'; end if;
  perform pg_temp.as_user(mia);
  if (public.record_acquisition(code, '{}', '/', now()) ->> 'recorded')::boolean then raise exception 'mia is 30 days old'; end if;
  perform pg_temp.as_user(unc);
  r := public.record_acquisition('NOSUCH1', '{}', '/', now());
  if (r ->> 'referred')::boolean or not (r ->> 'recorded')::boolean then raise exception 'unknown code handled wrong: %', r; end if;
  delete from account_acquisition where user_id = unc;
  perform public.record_acquisition(code, '{}', '/', now());

  -- Not paid out before 20 answers
  perform pg_temp.answer(sam, 19);
  if exists (select 1 from free_boosts) then raise exception 'paid out at 19 answers'; end if;
  -- Paid out at 20, to both, once
  perform pg_temp.answer(sam, 1);
  if public.free_boost_until(sam) is null or public.free_boost_until(mia) is null then raise exception 'no boost at 20 answers'; end if;
  b := public.free_boost_until(mia);
  if b < now() + interval '6 days 23 hours' or b > now() + interval '7 days 1 hour' then raise exception 'boost not 7 days: %', b; end if;
  perform pg_temp.answer(sam, 5);
  if public.free_boost_until(mia) <> b then raise exception 'paid out twice'; end if;

  -- Unconfirmed email: no payout
  perform pg_temp.answer(unc, 25);
  if public.free_boost_until(unc) is not null then raise exception 'unconfirmed account paid out'; end if;
  if public.free_boost_until(mia) <> b then raise exception 'referrer paid for unconfirmed friend'; end if;
  -- …until it confirms and answers again
  update auth.users set email_confirmed_at = now() where id = unc;
  perform pg_temp.answer(unc, 1);
  if public.free_boost_until(mia) < b + interval '6 days 23 hours' then raise exception 'second referral did not stack'; end if;

  -- Referrer stats
  perform pg_temp.as_user(mia);
  r := public.my_referral();
  if (r ->> 'joined')::int <> 2 or (r ->> 'rewarded')::int <> 2 or r ->> 'boost_until' is null then raise exception 'stats wrong: %', r; end if;

  -- Cap: never more than 8 weeks ahead
  perform public.grant_free_boost(mia, 365);
  if public.free_boost_until(mia) > now() + interval '56 days 1 minute' then raise exception 'boost not capped'; end if;

  -- Free subject: no limit while boosted, limit back afterwards
  perform pg_temp.as_user(sam);
  for i in 1..5 loop
    r := public.use_free_question();
    if not (r ->> 'allowed')::boolean then raise exception 'boosted student blocked at %', i; end if;
  end loop;
  if (public.free_questions_today() ->> 'boost_until') is null then raise exception 'free_questions_today missing boost'; end if;
  update free_boosts set until = now() - interval '1 minute' where user_id = sam;
  for i in 1..3 loop
    if not (public.use_free_question() ->> 'allowed')::boolean then raise exception 'unboosted blocked early at %', i; end if;
  end loop;
  if (public.use_free_question() ->> 'allowed')::boolean then raise exception 'limit not back after boost'; end if;
  if (public.free_questions_today() ->> 'boost_until') is not null then raise exception 'expired boost still shown'; end if;

  -- Titan limits
  if public.ai_limits(sam) ->> 'chat_limit' <> '10' then raise exception 'unboosted chat limit wrong: %', public.ai_limits(sam); end if;
  if public.ai_limits(mia) ->> 'chat_limit' is not null then raise exception 'boosted chat should be unlimited: %', public.ai_limits(mia); end if;

  -- Referrer reward cap: at most 20 friends pay out for the referrer
  update account_acquisition set rewarded_at = now() where referrer_id = mia;
  for i in 1..19 loop
    insert into account_acquisition (user_id, referrer_id, rewarded_at) values (pg_temp.mk('1 hour', true, 12), mia, now());
  end loop;
  delete from free_boosts where user_id = mia;
  declare late uuid := pg_temp.mk('1 hour', true, 12);
  begin
    insert into account_acquisition (user_id, referrer_id) values (late, mia);
    perform pg_temp.answer(late, 20);
    if public.free_boost_until(late) is null then raise exception 'friend past the cap got nothing'; end if;
    if public.free_boost_until(mia) is not null then raise exception 'referrer paid past 20 friends'; end if;
  end;
end $$;

-- A broken payout never blocks saving an answer.
do $$
declare u uuid := pg_temp.mk('1 hour', true, 12); m uuid := pg_temp.mk('1 hour', true, 12);
begin
  insert into account_acquisition (user_id, referrer_id) values (u, m);
  alter table free_boosts rename to free_boosts_away;
  perform pg_temp.answer(u, 20);
  alter table free_boosts_away rename to free_boosts;
  if (select count(*) from answer_log where user_id = u) <> 20 then raise exception 'answers lost'; end if;
end $$;

-- Students can't call the internal functions.
do $$ begin
  if has_function_privilege('authenticated', 'public.grant_free_boost(uuid, integer)', 'execute') then raise exception 'grant_free_boost is callable'; end if;
  if has_function_privilege('authenticated', 'public.ai_limits(uuid)', 'execute') then raise exception 'ai_limits is callable'; end if;
  if not has_function_privilege('authenticated', 'public.my_referral()', 'execute') then raise exception 'my_referral not callable'; end if;
  if has_function_privilege('anon', 'public.record_acquisition(text, jsonb, text, timestamptz)', 'execute') then raise exception 'anon can record'; end if;
end $$;

-- Running the migration twice is harmless.
\i :migration

select 'PASS' as referrals;
