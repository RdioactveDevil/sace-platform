-- Referrals ("give a mate a free week, get one yourself") and where accounts
-- come from (ad UTMs and click ids).
--
--   referral_codes       – each student's share code, made on first ask by my_referral().
--   account_acquisition  – one row per account, written once by record_acquisition()
--                          from what the app saw on the first page they landed on
--                          (src/lib/attribution.js): the referrer (if any), UTMs, landing page.
--   free_boosts          – "free week": until `until`, the student's free subject has
--                          no daily question limit and Titan has paid-plan limits.
--
-- A referral pays out once the new account has confirmed its email and
-- answered 20 questions (a trigger on answer_log), so empty sign-ups earn
-- nothing. Both students get 7 days, added to any week they already have,
-- never more than 8 weeks ahead. A referrer is rewarded for at most 20 friends;
-- the friend always gets theirs. Students under 15 (needs_parent_consent) get
-- no share code. Paid-only features (past-paper solutions etc.) stay paid.

set local lock_timeout = '10s';

-- ── Tables ──────────────────────────────────────────────────────────────────
create table if not exists public.referral_codes (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  code       text not null unique check (code ~ '^[A-Z0-9]{4,16}$'),
  created_at timestamptz not null default now()
);
alter table public.referral_codes enable row level security;
drop policy if exists referral_codes_read_own on public.referral_codes;
create policy referral_codes_read_own on public.referral_codes for select using (auth.uid() = user_id);

create table if not exists public.account_acquisition (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  referrer_id  uuid references auth.users (id) on delete set null,
  ref_code     text,
  utm          jsonb not null default '{}'::jsonb,
  landing_path text,
  first_seen_at timestamptz,
  recorded_at  timestamptz not null default now(),
  rewarded_at  timestamptz
);
create index if not exists account_acquisition_referrer_idx
  on public.account_acquisition (referrer_id) where referrer_id is not null;
alter table public.account_acquisition enable row level security;
drop policy if exists account_acquisition_read_own on public.account_acquisition;
create policy account_acquisition_read_own on public.account_acquisition for select using (auth.uid() = user_id);

create table if not exists public.free_boosts (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  until      timestamptz not null,
  updated_at timestamptz not null default now()
);
alter table public.free_boosts enable row level security;
drop policy if exists free_boosts_read_own on public.free_boosts;
create policy free_boosts_read_own on public.free_boosts for select using (auth.uid() = user_id);

-- ── Boost helpers ───────────────────────────────────────────────────────────
create or replace function public.free_boost_until(p_user uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
  select until from free_boosts where user_id = p_user and until > now()
$$;

-- Add p_days to the student's free week (from now, or from the end of the one
-- they have), capped at 8 weeks ahead. Returns the new end.
create or replace function public.grant_free_boost(p_user uuid, p_days integer) returns timestamptz
language plpgsql volatile security definer set search_path = public as $$
declare
  cap timestamptz := now() + interval '56 days';
  out_until timestamptz;
begin
  insert into free_boosts as b (user_id, until, updated_at)
    values (p_user, least(now() + make_interval(days => p_days), cap), now())
  on conflict (user_id) do update
    set until = least(greatest(b.until, now()) + make_interval(days => p_days), cap),
        updated_at = now()
  returning until into out_until;
  return out_until;
end
$$;

-- ── The caller's share code and how it's going ──────────────────────────────
-- → { code, joined, rewarded, boost_until } or { code: null, reason: 'under_15' }.
create or replace function public.my_referral() returns json
language plpgsql volatile security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  p profiles;
  c text;
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  -- no 0/O, 1/I
  tries integer := 0;
begin
  if uid is null then raise exception 'not signed in'; end if;
  select * into p from profiles where id = uid;
  if found and public.needs_parent_consent(p.dob, p.year_level) then
    return json_build_object('code', null, 'reason', 'under_15');
  end if;
  select code into c from referral_codes where user_id = uid;
  while c is null loop
    tries := tries + 1;
    if tries > 20 then raise exception 'could not make a referral code'; end if;
    c := 'GF' || (select string_agg(substr(alphabet, 1 + floor(random() * length(alphabet))::integer, 1), '')
                  from generate_series(1, 6));
    begin
      insert into referral_codes (user_id, code) values (uid, c);
    exception when unique_violation then
      -- Taken by someone else, or this user got one in a parallel call.
      select code into c from referral_codes where user_id = uid;
    end;
  end loop;
  return json_build_object(
    'code', c,
    'joined', (select count(*) from account_acquisition where referrer_id = uid),
    'rewarded', (select count(*) from account_acquisition where referrer_id = uid and rewarded_at is not null),
    'boost_until', free_boost_until(uid));
end
$$;

-- ── Record where the caller's account came from (once) ──────────────────────
-- Called by the app on the first sign-in it sees for an account. Only accounts
-- made in the last 14 days are recorded. Unknown keys in p_utm are dropped.
-- → { recorded, new_account, referred }
create or replace function public.record_acquisition(
  p_ref text, p_utm jsonb, p_landing text, p_first_seen timestamptz
) returns json
language plpgsql volatile security definer set search_path = public, auth as $$
declare
  uid uuid := auth.uid();
  created timestamptz;
  v_code text := upper(trim(coalesce(p_ref, '')));
  referrer uuid;
  clean jsonb := '{}'::jsonb;
  k text;
  inserted integer;
begin
  if uid is null then raise exception 'not signed in'; end if;
  select u.created_at into created from auth.users u where u.id = uid;
  if created is null or created < now() - interval '14 days' then
    return json_build_object('recorded', false, 'new_account', false, 'referred', false);
  end if;
  if v_code ~ '^[A-Z0-9]{4,16}$' then
    select r.user_id into referrer from referral_codes r where r.code = v_code;
    if referrer = uid then referrer := null; end if;
  end if;
  if jsonb_typeof(p_utm) = 'object' then
    foreach k in array array['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'ttclid', 'gclid'] loop
      if jsonb_typeof(p_utm -> k) = 'string' and length(p_utm ->> k) > 0 then
        clean := clean || jsonb_build_object(k, left(p_utm ->> k, 200));
      end if;
    end loop;
  end if;
  insert into account_acquisition (user_id, referrer_id, ref_code, utm, landing_path, first_seen_at)
    values (uid, referrer, case when referrer is not null then v_code end, clean, left(p_landing, 200),
            least(coalesce(p_first_seen, now()), now()))
    on conflict (user_id) do nothing;
  get diagnostics inserted = row_count;
  return json_build_object(
    'recorded', inserted > 0,
    'new_account', inserted > 0 and created > now() - interval '1 day',
    'referred', inserted > 0 and referrer is not null);
end
$$;

-- ── Pay out a referral once the friend has answered 20 questions ────────────
-- Never gets in the way of saving an answer: any error here is swallowed.
create or replace function public.referral_check_answer() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare
  ref_by uuid;
  n integer;
begin
  begin
    select referrer_id into ref_by from account_acquisition
      where user_id = new.user_id and referrer_id is not null and rewarded_at is null;
    if ref_by is null then return null; end if;
    select count(*) into n from (select 1 from answer_log where user_id = new.user_id limit 20) x;
    if n < 20 then return null; end if;
    if not exists (select 1 from auth.users where id = new.user_id and email_confirmed_at is not null) then
      return null;
    end if;
    update account_acquisition set rewarded_at = now()
      where user_id = new.user_id and rewarded_at is null;
    if not found then return null; end if;  -- another answer got here first
    perform grant_free_boost(new.user_id, 7);
    if (select count(*) from account_acquisition where referrer_id = ref_by and rewarded_at is not null) <= 20 then
      perform grant_free_boost(ref_by, 7);
    end if;
  exception when others then
    raise warning 'referral_check_answer: %', sqlerrm;
  end;
  return null;
end
$$;

drop trigger if exists answer_log_referral_reward on public.answer_log;
create trigger answer_log_referral_reward
  after insert on public.answer_log
  for each row execute function public.referral_check_answer();

-- ── Free subject: no daily limit during a free week ─────────────────────────
-- Same as 20261020000000_student_billing.sql, plus boost_until.
create or replace function public.free_questions_today() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'used', coalesce((select used from free_question_usage
                      where user_id = auth.uid() and day = (now() at time zone 'Australia/Adelaide')::date), 0),
    'limit', free_question_limit(),
    'boost_until', free_boost_until(auth.uid()))
$$;

create or replace function public.use_free_question() returns json
language plpgsql volatile security definer set search_path = public as $$
declare
  lim integer := free_question_limit();
  today date := (now() at time zone 'Australia/Adelaide')::date;
  boost timestamptz;
  n integer;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  boost := free_boost_until(auth.uid());
  if boost is not null then
    return json_build_object('used', 0, 'limit', lim, 'allowed', true, 'boost_until', boost);
  end if;
  insert into free_question_usage as u (user_id, day, used) values (auth.uid(), today, 1)
    on conflict (user_id, day) do update set used = u.used + 1 where u.used < lim
    returning used into n;
  if n is null then
    return json_build_object('used', lim, 'limit', lim, 'allowed', false);
  end if;
  return json_build_object('used', n, 'limit', lim, 'allowed', true);
end
$$;

-- ── Titan: paid-plan limits during a free week ──────────────────────────────
-- Same as 20261020000001_question_access_ai_quota.sql, plus the boost.
create or replace function public.ai_limits(p_user uuid) returns json
language sql stable security definer set search_path = public as $$
  with tier as (
    select
      exists (select 1 from profiles where id = p_user and (is_admin or is_tutor)) as staff,
      exists (select 1 from user_subscriptions where user_id = p_user and active and source <> 'free')
        or free_boost_until(p_user) is not null as paid,
      coalesce((select (value ->> 'free_daily_ai_messages')::integer from platform_settings where key = 'pricing'), 10) as free_chat
  )
  select case
    when staff then json_build_object('chat_limit', null, 'call_limit', null)
    when paid then json_build_object('chat_limit', null, 'call_limit', 400)
    else json_build_object('chat_limit', free_chat, 'call_limit', 80)
  end
  from tier
$$;

-- ── Grants ──────────────────────────────────────────────────────────────────
revoke all on function public.free_boost_until(uuid) from public, anon, authenticated;
revoke all on function public.grant_free_boost(uuid, integer) from public, anon, authenticated;
revoke all on function public.referral_check_answer() from public, anon, authenticated;
revoke all on function public.my_referral() from public, anon;
revoke all on function public.record_acquisition(text, jsonb, text, timestamptz) from public, anon;
grant execute on function public.my_referral() to authenticated;
grant execute on function public.record_acquisition(text, jsonb, text, timestamptz) to authenticated;
grant execute on function public.grant_free_boost(uuid, integer) to service_role;
grant execute on function public.free_boost_until(uuid) to service_role;
revoke all on function public.ai_limits(uuid) from public, anon, authenticated;
grant execute on function public.ai_limits(uuid) to service_role;
revoke all on function public.use_free_question() from public, anon;
grant execute on function public.use_free_question() to authenticated;
revoke all on function public.free_questions_today() from public, anon;
grant execute on function public.free_questions_today() to authenticated;
