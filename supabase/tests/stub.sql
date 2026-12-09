-- What Supabase provides before our migrations run, for the PGlite tests only. Never applied to a
-- real project.
--
-- Not modelled: storage holds only the columns our policies and functions read, and the real
-- storage API is not here at all: how it reads an object for a download (as the reader's role,
-- through the policies on storage.objects), and its checks of storage.buckets on an upload
-- (file_size_limit, allowed_mime_types), are untested here; Task 24 verifies a log download and a
-- banner upload live (a counted run's log opens to anon, a held one does not; a banner past the
-- limits is refused). There is no statement_timeout either, so a slow query that Supabase would cut
-- off passes here.

create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;

-- auth: the users table (id only), auth.uid(), which reads the JWT's subject, and the identities table.
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key default gen_random_uuid());
create function auth.uid() returns uuid
  language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
-- auth.identities: a user's sign-in identities (the provider, and the user's id at that provider), with
-- the columns and the unique key Supabase ships them with that 20261204000018_ban_identities.sql reads.
-- As auth.users, nothing on it is granted to the API roles.
create table auth.identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  provider text not null,
  provider_id text not null,
  unique (provider_id, provider)
);

-- storage: buckets and objects as Supabase ships them: row-level security on, with no policy, and
-- every privilege granted to the API roles, so a client reaches exactly the rows a policy opens.
-- The columns our policies and functions read, with Supabase's types and defaults; the unique
-- (bucket_id, name) index (bucketid_objname) and the trigger that moves updated_at on every update
-- (update_objects_updated_at, which an upsert over an object fires); and the path helpers policies
-- call, foldername and filename, as the storage API's migrations define them.
create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text,
  owner uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  metadata jsonb
);
create unique index bucketid_objname on storage.objects using btree (bucket_id, name);
create function storage.update_updated_at_column() returns trigger
  language plpgsql
  as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
create trigger update_objects_updated_at before update on storage.objects
  for each row execute function storage.update_updated_at_column();
create function storage.foldername(name text) returns text[]
  language plpgsql immutable
  as $$
declare
  _parts text[];
begin
  select string_to_array(name, '/') into _parts;
  return _parts[1:array_length(_parts, 1) - 1];
end
$$;
create function storage.filename(name text) returns text
  language plpgsql immutable
  as $$
declare
  _parts text[];
begin
  select string_to_array(name, '/') into _parts;
  return _parts[array_length(_parts, 1)];
end
$$;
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

-- realtime: the parts of Supabase's Realtime schema the rooms migration touches (20261204000022_rooms.sql).
-- realtime.messages with row-level security on and select, insert granted to authenticated, as Supabase
-- ships it, so the migration's channel policies are what open it; realtime.topic(), which reads the topic
-- of the channel being joined (here a setting a test sets: realtime.topic); and realtime.send(), which
-- here only writes a broadcast row (and raises when the setting realtime.fail_send is 'on', so a test can
-- show a failed send never fails the write). What PGlite cannot show: that Supabase's Realtime server
-- applies these policies when a client joins a private channel, caches them for the connection's life,
-- and delivers the messages; the live suite (npm run live) is where that is tested.
create schema realtime;
grant usage on schema realtime to anon, authenticated, service_role;
create table realtime.messages (
  id bigserial primary key,
  topic text not null,
  extension text not null,
  payload jsonb,
  event text,
  private boolean,
  inserted_at timestamptz default now()
);
alter table realtime.messages enable row level security;
grant select, insert on realtime.messages to authenticated;
grant usage on sequence realtime.messages_id_seq to authenticated;
create function realtime.topic() returns text
  language sql stable
  as $$ select current_setting('realtime.topic', true) $$;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void
  language plpgsql security definer
  as $$
begin
  if current_setting('realtime.fail_send', true) = 'on' then
    raise exception 'realtime.send failed (stub)';
  end if;
  insert into realtime.messages (topic, extension, payload, event, private) values (topic, 'broadcast', payload, event, private);
end;
$$;
