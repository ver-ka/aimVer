-- aimver accounts: the logs bucket, where the server keeps the gzipped input log of a player's best
-- runs at `<user id>/<run id>.avl.gz` (4 MiB at most).
--
-- Private: Supabase serves a public bucket's objects to anyone who has the path, whatever the run's
-- state, so a held, hidden or banned player's log would stay readable. Instead a read goes through
-- the storage API as the reader's role (anon or authenticated, with the publishable key), and the
-- policy below lets it see an object only while public.log_readable says its run is counted. The
-- check runs on every read, so a run that is held, hidden or banned later closes its log at once,
-- and no server route or signed URL is needed for a read. There is no insert, update or delete
-- policy: only the server's secret key (service_role, which bypasses row-level security) writes.
--
-- Supabase ships storage.objects with row-level security on and every privilege granted to the API
-- roles (supabase/tests/stub.sql copies that), so this migration adds the policy alone.

insert into storage.buckets (id, name, public, file_size_limit) values ('logs', 'logs', false, 4194304)
  on conflict (id) do nothing;

create policy logs_read on storage.objects for select to anon, authenticated
  using (bucket_id = 'logs' and public.log_readable(name));
