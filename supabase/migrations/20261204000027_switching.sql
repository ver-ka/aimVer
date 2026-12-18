-- aimver switching drills: the database accepts `switchtrack` and `switchflick`, and their six boards.
--
-- The two switching drills (src/sim, DRILL_IDS) are playable; this lets the runs table hold their runs and
-- puts them on the boards. It changes two things and no function's body besides boards():
-- - public.runs: the drill check (runs_drill_check, the unnamed inline check of 000001 that Postgres named)
--   takes the seven ids of DRILL_IDS: gridshot, flicks, precision, tracking, clusters, switchtrack,
--   switchflick. It is added NOT VALID and then validated, but the migration is pasted inside one
--   begin/commit and `drop constraint` already holds ACCESS EXCLUSIVE until commit, so the VALIDATE scan blocks
--   reads of runs for its short run (the table is small); no stored run changes (every row already has one of
--   the first five).
-- - public.boards(): 19 rows, in the order of BOARDS in src/account/boards.ts. Boards 1..13 are as they were;
--   14..16 are switchtrack at 15, 30 and 60 s and 17..19 switchflick at 15, 30 and 60 s. on_board(),
--   board_ranked(), board_window(), the boards' reads, the seasons and the badges all read boards(), so
--   they list the new boards without being replaced.
--
-- Every other SQL drill list, each left or extended on purpose:
-- - 000001 the runs check: extended (above).
-- - 000002 boards(): extended (above).
-- - 000007 banners `first-<drill>` badge seed, kept as it is: the first-switchtrack and first-switchflick
--   badges are a non-goal, so the badge list stays the original five.
-- - 000020 / 000026 badges_due's perfect-run badge (`r.drill in ('gridshot', 'precision')`): left, it is
--   about those two drills only.
-- A test (supabase/tests/switching.test.ts) reads the check's list and boards()'s values out of this file and
-- holds them equal to DRILL_IDS and BOARDS.
--
-- Grants: create or replace keeps boards()'s privileges (revoked from everyone, 000002), so none is stated
-- again; a test holds its ACL equal before and after this file.
--
-- Applied live through the SQL editor, like the earlier ones; the schema_migrations row is inserted
-- then, not here.

-- A migration that waits on a lock gives up after five seconds, rather than queue reads behind it.
set lock_timeout = '5s';

alter table public.runs drop constraint runs_drill_check;
alter table public.runs add constraint runs_drill_check
  check (drill in ('gridshot', 'flicks', 'precision', 'tracking', 'clusters', 'switchtrack', 'switchflick')) not valid;
alter table public.runs validate constraint runs_drill_check;

-- Internal: the 19 boards, in the order of BOARDS in src/account/boards.ts.
create or replace function public.boards() returns table (ord integer, drill text, duration_ms integer)
  language sql immutable security definer set search_path = ''
  as $$
  select * from (values
    (1, 'gridshot', 15000), (2, 'gridshot', 30000), (3, 'gridshot', 60000),
    (4, 'flicks', 15000), (5, 'flicks', 30000), (6, 'flicks', 60000),
    (7, 'precision', 15000), (8, 'precision', 30000), (9, 'precision', 60000),
    (10, 'tracking', 15000), (11, 'tracking', 30000), (12, 'tracking', 60000),
    (13, 'clusters', 120000),
    (14, 'switchtrack', 15000), (15, 'switchtrack', 30000), (16, 'switchtrack', 60000),
    (17, 'switchflick', 15000), (18, 'switchflick', 30000), (19, 'switchflick', 60000)
  ) as b (ord, drill, duration_ms)
$$;

reset lock_timeout;
