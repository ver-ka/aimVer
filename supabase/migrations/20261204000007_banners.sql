-- aimver accounts: profile banners (the strip across the top of /u/<handle>).
--
-- profiles.banner holds the player's choice: a built-in banner, an unlockable one, or 'custom' (their
-- own upload, Task 28); null for none. The ids are BANNERS of src/account/banners.ts (a test holds
-- the check and public.banners() equal to it). A client may store any of them; profile_page shows the
-- choice only while it is allowed, so an unlockable banner cannot be forged:
-- - built-in: always;
-- - unlockable: while the player holds its placement by the board rule (board_ranked), all time:
--   podium an all-time rank of 3 or better on any board, top10 10 or better, first-<drill> #1 on
--   any board of that drill; a player who drops below it shows none;
-- - custom: none until Task 28 (no upload exists yet), and never while banner_hidden is set.
-- profiles.banner_hidden is the owner's moderation flag for a custom banner: the service role alone
-- sets it, like banned. The fake (src/account/fake/backend.ts) keeps the same rules.

alter table public.profiles
  add column banner text,
  add column banner_hidden boolean not null default false,
  add constraint profiles_banner_check check (banner is null or banner in (
    'grid', 'flick', 'scope', 'trace', 'swarm', 'dusk', 'contour', 'pulse', 'mosaic', 'aurora',
    'podium', 'top10', 'first-gridshot', 'first-flicks', 'first-precision', 'first-tracking', 'first-clusters',
    'custom'));

-- The client's update grant gains banner, nothing else (banner_hidden stays the server's).
grant update (banner) on public.profiles to authenticated;

-- Internal: the drawn banners and what unlocks each: the best all-time rank it asks for, on any board
-- (drill null) or any board of a drill; null for a built-in. In the order of BANNERS.
create function public.banners() returns table (id text, max_rank integer, drill text)
  language sql immutable security definer set search_path = ''
  as $$
  select * from (values
    ('grid', null::integer, null::text), ('flick', null, null), ('scope', null, null), ('trace', null, null),
    ('swarm', null, null), ('dusk', null, null), ('contour', null, null), ('pulse', null, null),
    ('mosaic', null, null), ('aurora', null, null),
    ('podium', 3, null), ('top10', 10, null),
    ('first-gridshot', 1, 'gridshot'), ('first-flicks', 1, 'flicks'), ('first-precision', 1, 'precision'),
    ('first-tracking', 1, 'tracking'), ('first-clusters', 1, 'clusters')
  ) as b (id, max_rank, drill)
$$;

-- The board in rank order, one counted run after the next: (score desc, at, id) within a board.
create index runs_top on public.runs (drill, duration_ms, score desc, at, id)
  where verified and not held and not hidden;

-- Internal: whether a player's all-time rank on a board is p_max_rank or better, by the board rule
-- (board_ranked with p_since null), at a cost that does not grow with the board: it walks the board
-- from the top (runs_top) one new player at a time, at most p_max_rank steps. Each step takes the
-- next counted run, after the last one taken, of a shown player not yet met; a player is met first
-- at their best run, so the players come in rank order. True once the player is met; false when the
-- walk ends first (or they are not on the board, or not shown).
create function public.ranks_within(p_user uuid, p_drill text, p_duration_ms integer, p_max_rank integer) returns boolean
  language sql stable security definer set search_path = ''
  as $$
  with recursive walk (step, user_id, score, at, id, met) as (
    (select 1, r.user_id, r.score, r.at, r.id, array[r.user_id]
     from public.runs r
     where r.drill = p_drill and r.duration_ms = p_duration_ms and r.verified and not r.held and not r.hidden
       and public.on_board(p_drill, p_duration_ms)
       and exists (select 1 from public.profiles p where p.id = r.user_id and not p.banned)
     order by r.score desc, r.at, r.id
     limit 1)
    union all
    (select w.step + 1, x.user_id, x.score, x.at, x.id, w.met || x.user_id
     from walk w
     cross join lateral (
       select r.user_id, r.score, r.at, r.id
       from public.runs r
       where r.drill = p_drill and r.duration_ms = p_duration_ms and r.verified and not r.held and not r.hidden
         and r.score <= w.score and (r.score < w.score or (r.at, r.id) > (w.at, w.id))
         and r.user_id <> all (w.met)
         and exists (select 1 from public.profiles p where p.id = r.user_id and not p.banned)
       order by r.score desc, r.at, r.id
       limit 1
     ) x
     where w.step < p_max_rank and w.user_id <> p_user)
  )
  select exists (select 1 from walk w where w.user_id = p_user)
$$;

-- Internal: the banner a profile shows (see the header): the stored choice when allowed, else null.
create function public.banner_shown(p_user uuid, p_banner text, p_hidden boolean) returns text
  language sql stable security definer set search_path = ''
  as $$
  select case
    when p_banner is null then null
    -- Task 28 shows it when an upload exists and p_hidden is false; no upload exists yet.
    when p_banner = 'custom' then null
    else (
      select b.id from public.banners() b
      where b.id = p_banner
        and (b.max_rank is null or exists (
          select 1 from public.boards() x
          where (b.drill is null or x.drill = b.drill) and public.ranks_within(p_user, x.drill, x.duration_ms, b.max_rank)))
    )
  end
$$;

revoke execute on function public.banners(), public.ranks_within(uuid, text, integer, integer), public.banner_shown(uuid, text, boolean)
  from public, anon, authenticated, service_role;

-- As in 20261204000002_functions.sql, with the banner the profile shows.
create or replace function public.profile_page(p_handle text) returns jsonb
  language sql stable security definer set search_path = ''
  as $$
  select jsonb_build_object(
    'id', p.id, 'handle', p.handle, 'avatar_url', p.avatar_url, 'bio', p.bio, 'country', p.country,
    'socials', p.socials,
    'setup', case when p.show_setup then p.setup end,
    'finder', case when p.show_finder then p.finder end,
    'banner', public.banner_shown(p.id, p.banner, p.banner_hidden),
    'created_at', p.created_at,
    'runs', s.runs, 'played_ms', s.played_ms, 'drills', s.drills)
  from public.profiles p
  cross join lateral (
    select count(*) as runs, coalesce(sum(r.played_ms), 0) as played_ms, count(distinct r.drill) as drills
    from public.runs r where r.user_id = p.id
  ) s
  where p.handle = lower(p_handle) and not p.banned
$$;

-- create or replace keeps a function's privileges; they are stated again all the same.
revoke execute on function public.profile_page(text) from public, anon, authenticated;
grant execute on function public.profile_page(text) to anon, authenticated, service_role;
