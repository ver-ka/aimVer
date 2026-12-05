-- Rows a database holds before 20261204000013_avatars.sql runs: a profile with each provider's
-- picture, as 20261204000012_avatar_hosts.sql allows. The migration re-adds profiles_avatar_url_check,
-- which validates every existing row; a test applies this first, then the migration, and checks the
-- rows are intact.

insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000002'),
  ('00000000-0000-4000-8000-000000000003');
insert into public.profiles (id, handle, avatar_url) values
  ('00000000-0000-4000-8000-000000000001', 'from_x', 'https://pbs.twimg.com/profile_images/1/a_400x400.jpg'),
  ('00000000-0000-4000-8000-000000000002', 'from_discord', 'https://cdn.discordapp.com/avatars/1/a.png'),
  ('00000000-0000-4000-8000-000000000003', 'from_google', 'https://lh3.googleusercontent.com/a/b=s96-c');
