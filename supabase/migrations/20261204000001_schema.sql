-- aimver accounts: profiles, synced runs and docs, and ranked submissions, with row-level security.
--
-- A client (role authenticated) reads and writes only its own rows, and never sets verified, held,
-- hidden or log_path, nor banned, created_at or handle_changed_at: only the service role (the server)
-- does. anon has nothing here; public reads are the functions of the next migration.

-- Handles nobody may claim. Must equal RESERVED_HANDLES in src/account/handle.ts (a test checks).
create table public.reserved_handles (handle text primary key);
insert into public.reserved_handles (handle) values
  ('about'), ('account'), ('admin'), ('administrator'), ('aimver'), ('anonymous'), ('api'),
  ('auth'), ('boards'), ('check'), ('custom'), ('delete'), ('deleted'), ('dev'),
  ('edit'), ('everyone'), ('finder'), ('guest'), ('help'), ('here'), ('history'),
  ('home'), ('index'), ('leaderboard'), ('leaderboards'), ('login'), ('logout'), ('mod'),
  ('moderator'), ('new'), ('null'), ('official'), ('owner'), ('play'), ('profile'),
  ('root'), ('run'), ('settings'), ('signin'), ('signout'), ('signup'), ('staff'),
  ('support'), ('system'), ('test'), ('undefined'), ('user'), ('users'), ('www');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  handle text not null unique check (handle ~ '^[a-z0-9_]{3,16}$'),
  -- AVATAR_HOSTS of src/account/profile.ts; the "/" right after the host refuses a port or credentials.
  avatar_url text check (avatar_url is null or avatar_url ~ '^https://(cdn\.discordapp\.com|lh3\.googleusercontent\.com|avatars\.githubusercontent\.com)/'),
  bio text not null default '' check (char_length(bio) <= 80),
  country text check (country ~ '^[a-z]{2}$'),
  socials jsonb not null default '{}' check (octet_length(socials::text) <= 2048),
  setup jsonb check (octet_length(setup::text) <= 1024),
  finder jsonb check (octet_length(finder::text) <= 256),
  show_setup boolean not null default true,
  show_finder boolean not null default true,
  handle_changed_at timestamptz,
  banned boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.runs (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null,
  at timestamptz not null,
  drill text not null check (drill in ('gridshot', 'flicks', 'precision', 'tracking', 'clusters')),
  duration_ms integer not null check (duration_ms between 1 and 600000),
  played_ms integer not null check (played_ms between 0 and 600000),
  score double precision not null,
  accuracy double precision not null,
  cm360 double precision not null,
  data jsonb not null check (octet_length(data::text) <= 4096),   -- the whole RunSummary
  verified boolean not null default false,
  held boolean not null default false,
  hidden boolean not null default false,
  log_path text,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index runs_board on public.runs (drill, duration_ms, score desc) where verified and not held and not hidden;
create index runs_pull on public.runs (user_id, updated_at, id);

create table public.docs (
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('settings', 'finder', 'preset', 'playlist')),
  id text not null check (char_length(id) between 1 and 64),
  data jsonb not null check (octet_length(data::text) <= 524288),
  changed_at timestamptz not null,
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, kind, id)
);
create index docs_pull on public.docs (user_id, updated_at, kind, id);

create table public.submissions (
  ticket_id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  run_id uuid not null,
  at timestamptz not null default now(),
  outcome jsonb,   -- null while pending, then the SubmitResult
  detail jsonb     -- for a mismatch: both number sets and the user agent
);
create index submissions_user on public.submissions (user_id, at desc);

-- Handles: none reserved, and a change waits 30 days after the last (HANDLE_COOLDOWN_MS). The
-- first handle sets no handle_changed_at, so the first change is free. Definer rights, because
-- clients may not read reserved_handles.
create function public.profiles_handle() returns trigger
  language plpgsql security definer set search_path = ''
  as $$
begin
  if tg_op = 'UPDATE' and new.handle = old.handle then
    return new;
  end if;
  if exists (select 1 from public.reserved_handles r where r.handle = new.handle) then
    raise exception 'handle_reserved';
  end if;
  if tg_op = 'UPDATE' then
    -- 720 hours, not 30 days: an interval in days follows the session's time zone across DST.
    if old.handle_changed_at is not null and now() < old.handle_changed_at + interval '720 hours' then
      raise exception 'handle_cooldown';
    end if;
    new.handle_changed_at := now();
  end if;
  return new;
end $$;
create trigger profiles_handle before insert or update of handle on public.profiles
  for each row execute function public.profiles_handle();

-- Pulls page on updated_at, so every write stamps it.
create function public.stamp_updated_at() returns trigger
  language plpgsql
  as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- A doc keeps the newest edit: an update whose changed_at is not later than the stored one is
-- skipped, and so leaves updated_at alone.
create function public.docs_keep_newest() returns trigger
  language plpgsql
  as $$
begin
  if new.changed_at <= old.changed_at then
    return null;
  end if;
  return new;
end $$;

-- At most 100000 runs and 2000 docs a user. A row that already exists is let through, so that an
-- upsert of it (which fires this before finding the conflict) still works at the limit. Clients
-- count under row-level security, which shows them all of their own rows.
create function public.runs_quota() returns trigger
  language plpgsql
  as $$
begin
  if not exists (select 1 from public.runs r where r.user_id = new.user_id and r.id = new.id)
     and (select count(*) from public.runs r where r.user_id = new.user_id) >= 100000 then
    raise exception 'quota';
  end if;
  return new;
end $$;

create function public.docs_quota() returns trigger
  language plpgsql
  as $$
begin
  if not exists (select 1 from public.docs d where d.user_id = new.user_id and d.kind = new.kind and d.id = new.id)
     and (select count(*) from public.docs d where d.user_id = new.user_id) >= 2000 then
    raise exception 'quota';
  end if;
  return new;
end $$;

-- Before-row triggers fire in name order: the quota and the skip before the stamp.
create trigger runs_1_quota before insert on public.runs
  for each row execute function public.runs_quota();
create trigger runs_2_stamp before insert or update on public.runs
  for each row execute function public.stamp_updated_at();
create trigger docs_1_quota before insert on public.docs
  for each row execute function public.docs_quota();
create trigger docs_1_keep_newest before update on public.docs
  for each row execute function public.docs_keep_newest();
create trigger docs_2_stamp before insert or update on public.docs
  for each row execute function public.stamp_updated_at();

-- Trigger functions are not for calling.
revoke execute on function public.profiles_handle(), public.stamp_updated_at(), public.docs_keep_newest(),
  public.runs_quota(), public.docs_quota() from public, anon, authenticated;

-- Row-level security everywhere; then only these grants survive Supabase's defaults.
alter table public.reserved_handles enable row level security;
alter table public.profiles enable row level security;
alter table public.runs enable row level security;
alter table public.docs enable row level security;
alter table public.submissions enable row level security;

revoke all on public.reserved_handles, public.profiles, public.runs, public.docs, public.submissions
  from anon, authenticated;

grant select on public.profiles to authenticated;
grant insert (id, handle, avatar_url) on public.profiles to authenticated;
grant update (handle, avatar_url, bio, country, socials, setup, finder, show_setup, show_finder)
  on public.profiles to authenticated;
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy profiles_insert on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

grant select, insert on public.runs to authenticated;
create policy runs_select on public.runs for select to authenticated
  using (user_id = (select auth.uid()));
create policy runs_insert on public.runs for insert to authenticated
  with check (user_id = (select auth.uid()) and not verified and not held and not hidden and log_path is null);

grant select, insert, update on public.docs to authenticated;
create policy docs_select on public.docs for select to authenticated
  using (user_id = (select auth.uid()));
create policy docs_insert on public.docs for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy docs_update on public.docs for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select on public.submissions to authenticated;
create policy submissions_select on public.submissions for select to authenticated
  using (user_id = (select auth.uid()));
