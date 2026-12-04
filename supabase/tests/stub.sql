-- What Supabase provides before our migrations run, for the PGlite tests only. Never applied to a
-- real project.
--
-- Not modelled: storage holds only the columns our policies read, and the real storage API is not
-- here at all: how it reads an object for a download (as the reader's role, through the policies on
-- storage.objects), and any check of storage.buckets it makes on the way, are untested here; Task
-- 24 verifies a log download live (a counted run's log opens to anon, a held one does not). There
-- is no statement_timeout either, so a slow query that Supabase would cut off passes here.

create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;

-- auth: the users table (id only) and auth.uid(), which reads the JWT's subject.
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key default gen_random_uuid());
create function auth.uid() returns uuid
  language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

-- storage: buckets and objects as Supabase ships them: row-level security on, with no policy, and
-- every privilege granted to the API roles, so a client reaches exactly the rows a policy opens.
create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text,
  owner uuid,
  created_at timestamptz default now()
);
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
grant all on storage.buckets, storage.objects to anon, authenticated, service_role;

-- Supabase's defaults: the API roles may use public and everything in it, now and later. The
-- migrations revoke what a role must not have.
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
grant all on all functions in schema public to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;
