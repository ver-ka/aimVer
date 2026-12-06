// 20261204000013_avatars.sql: the avatars bucket, a storage avatar only the service role writes for
// its own row, the moderation flag, and avatar_claim. 20261204000015_avatars_own.sql: a provider's
// picture is stored as none, clients no longer update avatar_url, and the public reads show only the
// player's own storage avatar (avatar_shown); 20261204000016_avatar_cleanup.sql: hidden_avatar_owners,
// the cleanup's list of banned or hidden players by their files; supabase/pending/avatars_final.sql,
// the step after the conversion window.

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from './harness';

type Who = Parameters<Db['as']>[0];
const user = (uid: string): Who => ({ role: 'authenticated', uid });
const ANON: Who = { role: 'anon' };
const SERVICE: Who = { role: 'service_role' };
const DENIED = /permission denied/;
const RLS = /row-level security/;
/** The trigger's refusal of a storage avatar set by anyone but the server. */
const GUARD = { code: '42501', message: 'avatar_url' };

const HOST = 'https://abcdefghijklmnopqrst.supabase.co';
/** The public URL of `uid`'s avatar in the bucket, as the server stores it. */
const url = (uid: string, ext = 'webp', v: number | string = 1, host = HOST) =>
  `${host}/storage/v1/object/public/avatars/${uid}/avatar.${ext}?v=${v}`;
/** A Discord picture: its path carries the player's Discord user id. */
const DISCORD = 'https://cdn.discordapp.com/avatars/412345678901234567/ab12.png';
/** `uid`'s avatar in this project's bucket, as the server stores it. */
const OWN = (uid: string) => url(uid);
const migration = (name: string) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
/** The step after the conversion window (not a migration until the controller moves it). */
const final = () => readFileSync(new URL('../pending/avatars_final.sql', import.meta.url), 'utf8');

describe('avatars', () => {
  let db: Db;
  let u1: string;
  let u2: string;

  beforeAll(async () => {
    db = await openDb();
  }, 30_000);
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.reset();
    u1 = await db.addUser();
    u2 = await db.addUser();
  });

  const profile = (uid: string, handle: string) => db.sql(`insert into public.profiles (id, handle) values ($1, $2)`, [uid, handle]);
  const setAvatar = (who: Who, uid: string, v: string | null) =>
    db.as(who, (q) => q(`update public.profiles set avatar_url = $1 where id = $2 returning id`, [v, uid]));
  const avatarOf = async (uid: string) =>
    (await db.sql<{ avatar_url: string | null }>(`select avatar_url from public.profiles where id = $1`, [uid]))[0].avatar_url;

  describe('the avatars bucket', () => {
    const ROW = { id: 'avatars', name: 'avatars', public: true, file_size_limit: 65536, allowed_mime_types: ['image/webp', 'image/jpeg'] };
    const read = () => db.sql(`select id, name, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'avatars'`);
    // No `returning`: it would ask a select policy too, and the insert's own refusal is the point.
    const put = async (who: Who, name: string) => {
      await db.as(who, (q) => q(`insert into storage.objects (bucket_id, name) values ('avatars', $1)`, [name]));
      return db.sql(`select name from storage.objects where bucket_id = 'avatars' and name = $1`, [name]);
    };

    it('is public, 64 KiB at most, webp and jpeg only, whatever a bucket made before held', async () => {
      expect(await read()).toEqual([ROW]);
      // The migration's insert again, over a bucket made by hand: private and unlimited.
      const migration = readFileSync(new URL('../migrations/20261204000013_avatars.sql', import.meta.url), 'utf8');
      const insert = /insert into storage\.buckets[\s\S]*?;/.exec(migration)![0];
      await db.sql(`update storage.buckets set public = false, file_size_limit = null, allowed_mime_types = array['image/png'] where id = 'avatars'`);
      await db.sql(insert);
      expect(await read()).toEqual([ROW]);
    });

    it('no client writes, reads or removes an object of it, not even its own; the server does', async () => {
      for (const who of [user(u1), ANON]) {
        for (const ext of ['webp', 'jpg']) await expect(put(who, `${u1}/avatar.${ext}`), `${who.role} ${ext}`).rejects.toThrow(RLS);
      }
      expect(await put(SERVICE, `${u1}/avatar.webp`)).toEqual([{ name: `${u1}/avatar.webp` }]);
      for (const who of [user(u1), ANON]) {
        expect(await db.as(who, (q) => q(`select name from storage.objects where bucket_id = 'avatars'`))).toEqual([]);
        expect(await db.as(who, (q) => q(`update storage.objects set metadata = null where bucket_id = 'avatars' returning name`))).toEqual([]);
        expect(await db.as(who, (q) => q(`delete from storage.objects where bucket_id = 'avatars' returning name`))).toEqual([]);
      }
      expect(await db.sql(`select count(*)::int as n from storage.objects where bucket_id = 'avatars'`)).toEqual([{ n: 1 }]);
      // No policy names the bucket.
      const policies = await db.sql<{ def: string }>(
        `select coalesce(qual, '') || coalesce(with_check, '') as def from pg_policies where schemaname = 'storage' and tablename = 'objects'`,
      );
      expect(policies.filter((p) => p.def.includes('avatars'))).toEqual([]);
    });
  });

  describe('a client cannot set a storage avatar', () => {
    it('not on insert', async () => {
      await expect(db.as(user(u1), (q) => q(`insert into public.profiles (id, handle, avatar_url) values ($1, 'player_one', $2)`, [u1, url(u1)]))).rejects.toMatchObject(
        GUARD,
      );
      expect(await db.sql(`select id from public.profiles`)).toEqual([]);
      // A provider picture is taken (the deployed app's claim sends one) and stored as none; or none.
      await db.as(user(u1), (q) => q(`insert into public.profiles (id, handle, avatar_url) values ($1, 'player_one', $2)`, [u1, DISCORD]));
      await db.as(user(u2), (q) => q(`insert into public.profiles (id, handle, avatar_url) values ($1, 'player_two', null)`, [u2]));
      expect(await avatarOf(u1)).toBe(null);
    });

    it('not on update: no avatar_url at all, its own file, another\'s, another project\'s, a provider picture or none', async () => {
      await profile(u1, 'player_one');
      for (const v of [url(u1), url(u1, 'jpg', 1733300000000), url(u2), url(u1, 'webp', 1, HOST.replace('abc', 'zzz')), DISCORD, null]) {
        await expect(setAvatar(user(u1), u1, v), String(v)).rejects.toMatchObject({ code: '42501', message: DENIED });
      }
      expect(await avatarOf(u1)).toBe(null);
    });

    it('keeps the one the server set: other columns change freely, and avatar_url is never the client\'s to write', async () => {
      await profile(u1, 'player_one');
      await setAvatar(SERVICE, u1, url(u1));
      await db.as(user(u1), (q) => q(`update public.profiles set bio = 'hi' where id = $1`, [u1]));
      // Not even to itself: the column grant is gone.
      await expect(db.as(user(u1), (q) => q(`update public.profiles set avatar_url = avatar_url where id = $1`, [u1]))).rejects.toMatchObject({ code: '42501' });
      expect(await avatarOf(u1)).toBe(url(u1));
      // A new version of its own file is still the server's to set.
      await expect(setAvatar(user(u1), u1, url(u1, 'webp', 2))).rejects.toMatchObject({ code: '42501' });
      await expect(setAvatar(user(u1), u1, DISCORD)).rejects.toMatchObject({ code: '42501' });
      expect(await avatarOf(u1)).toBe(url(u1));
    });
  });

  it('a provider URL written by anyone is stored as null', async () => {
    await db.as(user(u1), (q) => q(`insert into public.profiles (id, handle, avatar_url) values ($1, 'player_one', $2)`, [u1, DISCORD]));
    expect(await avatarOf(u1)).toBe(null);
    expect(await setAvatar(SERVICE, u1, 'https://lh3.googleusercontent.com/a/x=s96-c')).toEqual([{ id: u1 }]);
    expect(await avatarOf(u1)).toBe(null);
    for (const v of [DISCORD, 'https://pbs.twimg.com/profile_images/1/a_400x400.jpg']) {
      expect(await setAvatar(SERVICE, u1, v), v).toEqual([{ id: u1 }]);
      expect(await avatarOf(u1), v).toBe(null);
    }
    expect(await setAvatar(SERVICE, u1, OWN(u1))).toEqual([{ id: u1 }]);
    expect(await avatarOf(u1)).toBe(OWN(u1));
    // A provider picture over the server's own clears it, as a removal does.
    expect(await setAvatar(SERVICE, u1, DISCORD)).toEqual([{ id: u1 }]);
    expect(await avatarOf(u1)).toBe(null);
    // The server inserts none too.
    await db.as(SERVICE, (q) => q(`insert into public.profiles (id, handle, avatar_url) values ($1, 'player_two', $2)`, [u2, DISCORD]));
    expect(await avatarOf(u2)).toBe(null);
  });

  it('clients cannot update avatar_url', async () => {
    await profile(u1, 'player_one');
    await expect(db.as(user(u1), (q) => q(`update public.profiles set avatar_url = null where id = $1`, [u1]))).rejects.toMatchObject({ code: '42501' });
  });

  it('the service role sets a storage avatar for the row\'s own id only, and only the exact shape', async () => {
    await profile(u1, 'player_one');
    for (const v of [url(u1), url(u1, 'jpg', 1733300000000), url(u1, 'webp', '999999999999999')]) {
      expect(await setAvatar(SERVICE, u1, v), v).toEqual([{ id: u1 }]);
    }
    for (const v of [
      url(u2),
      url(u1, 'png'),
      url(u1).replace(/\?v=1$/, ''),
      url(u1, 'webp', ''),
      url(u1, 'webp', '1000000000000000'),
      url(u1, 'webp', '1x'),
      url(u1, 'webp', 1, HOST.replace('abc', 'ab')),
      url(u1, 'webp', 1, HOST.replace('abc', 'ABC')),
      url(u1, 'webp', 1, 'https://abcdefghijklmnopqrst.supabase.co.evil.com'),
      url(u1, 'webp', 1, 'http://abcdefghijklmnopqrst.supabase.co'),
      url(u1).replace('/public/avatars/', '/public/banners/'),
    ]) {
      await expect(setAvatar(SERVICE, u1, v), v).rejects.toThrow(/profiles_avatar_url_check/);
    }
    // The server inserts one too.
    await db.as(SERVICE, (q) => q(`insert into public.profiles (id, handle, avatar_url) values ($1, 'player_two', $2)`, [u2, url(u2)]));
    expect(await avatarOf(u2)).toBe(url(u2));
  });

  it('a hidden avatar holds no storage URL; only the server sets the flag and the claim columns', async () => {
    await profile(u1, 'player_one');
    await setAvatar(SERVICE, u1, url(u1));
    const hide = (set: string) => db.as(SERVICE, (q) => q(`update public.profiles set ${set} where id = $1`, [u1]));
    await expect(hide(`avatar_hidden = true`)).rejects.toThrow(/profiles_avatar_hidden_check/);
    // As the hide script does: the flag and no picture, in one update.
    await hide(`avatar_hidden = true, avatar_url = null`);
    expect(await db.sql(`select avatar_hidden, avatar_url from public.profiles where id = $1`, [u1])).toEqual([{ avatar_hidden: true, avatar_url: null }]);
    await expect(setAvatar(SERVICE, u1, url(u1))).rejects.toThrow(/profiles_avatar_hidden_check/);
    // A provider picture written while hidden is stored as none.
    expect(await setAvatar(SERVICE, u1, DISCORD)).toEqual([{ id: u1 }]);
    expect(await avatarOf(u1)).toBe(null);
    await hide(`avatar_hidden = false`);
    expect(await setAvatar(SERVICE, u1, url(u1))).toEqual([{ id: u1 }]);

    for (const set of [`avatar_hidden = false`, `avatar_busy_until = null`, `avatar_day = null`, `avatar_day_count = 0`]) {
      await expect(db.as(user(u1), (q) => q(`update public.profiles set ${set} where id = $1`, [u1])), set).rejects.toThrow(DENIED);
    }
    await expect(db.as(user(u2), (q) => q(`insert into public.profiles (id, handle, avatar_hidden) values ($1, 'player_two', false)`, [u2]))).rejects.toThrow(
      DENIED,
    );
    await expect(hide(`avatar_day_count = -1`)).rejects.toThrow(/avatar_day_count/);
    expect(await db.sql(`select avatar_hidden, avatar_busy_until, avatar_day, avatar_day_count from public.profiles where id = $1`, [u1])).toEqual([
      { avatar_hidden: false, avatar_busy_until: null, avatar_day: null, avatar_day_count: 0 },
    ]);
  });

  describe('avatar_claim', () => {
    beforeEach(async () => {
      await profile(u1, 'claimer');
    });
    const claim = async (upload: boolean, who = u1) =>
      (await db.as(SERVICE, (q) => q<{ v: string }>(`select public.avatar_claim($1, $2) as v`, [who, upload])))[0].v;
    const row = async () =>
      (await db.sql<{ busy: boolean; day: string | null; n: number }>(
        `select avatar_busy_until > now() as busy, avatar_day::text as day, avatar_day_count as n from public.profiles where id = $1`,
        [u1],
      ))[0];
    /** Moves the slot `interval` into the past. */
    const age = (interval: string) => db.sql(`update public.profiles set avatar_busy_until = avatar_busy_until - $2::interval where id = $1`, [u1, interval]);
    const today = async () => (await db.sql<{ d: string }>(`select (now() at time zone 'utc')::date::text as d`))[0].d;

    it('no_profile for a player with no profile', async () => {
      expect(await claim(true, u2)).toBe('no_profile');
      expect(await claim(false, u2)).toBe('no_profile');
    });

    it('one upload every 30 s; a removal holds the slot too, and counts nothing', async () => {
      expect(await claim(true)).toBe('ok');
      expect(await row()).toEqual({ busy: true, day: await today(), n: 1 });
      expect(await claim(true)).toBe('too_fast');
      expect(await claim(false)).toBe('too_fast');
      await age('29 seconds');
      expect(await claim(true)).toBe('too_fast');
      await age('2 seconds');
      expect(await claim(true)).toBe('ok');
      expect((await row()).n).toBe(2);
      await age('31 seconds');
      expect(await claim(false)).toBe('ok');
      expect(await row()).toMatchObject({ busy: true, n: 2 });
      expect(await claim(true)).toBe('too_fast');
      // The banner's slot is another.
      expect(await db.sql(`select banner_busy_until, banner_day_count from public.profiles where id = $1`, [u1])).toEqual([
        { banner_busy_until: null, banner_day_count: 0 },
      ]);
    });

    it('20 uploads a UTC day; a removal does not reset it; a new day starts over', async () => {
      for (let i = 0; i < 20; i++) {
        expect(await claim(true), `upload ${i + 1}`).toBe('ok');
        await age('30 seconds');
      }
      expect(await claim(true), 'upload 21').toBe('too_fast');
      expect(await claim(false)).toBe('ok');
      await age('30 seconds');
      expect(await claim(true)).toBe('too_fast');
      expect((await row()).n).toBe(20);
      await db.sql(`update public.profiles set avatar_day = avatar_day - 1 where id = $1`, [u1]);
      expect(await claim(true)).toBe('ok');
      expect(await row()).toMatchObject({ day: await today(), n: 1 });
    });

    it('clients cannot execute it', async () => {
      for (const who of [user(u1), ANON]) {
        await expect(db.as(who, (q) => q(`select public.avatar_claim($1, true)`, [u1])), who.role).rejects.toThrow(DENIED);
      }
      expect((await row()).n).toBe(0);
    });
  });

  it('the guard is closed to every API role and pins its search_path', async () => {
    const [fn] = await db.sql<{ config: string[]; definer: boolean; anon: boolean; auth: boolean }>(
      `select proconfig as config, prosecdef as definer,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth
       from pg_proc p where p.oid = 'private.avatar_guard()'::regprocedure`,
    );
    expect(fn).toEqual({ config: ['search_path=""'], definer: false, anon: false, auth: false });
  });

  it('hidden_avatar_owners lists banned or hidden players with a file, whatever avatar_url holds', async () => {
    const [banned, hidden, shown, bare] = [u1, u2, await db.addUser(), await db.addUser()];
    for (const [uid, handle] of [[banned, 'banned_one'], [hidden, 'hidden_one'], [shown, 'shown_one'], [bare, 'bare_one']]) await profile(uid, handle);
    await db.sql(`update public.profiles set banned = true where id = any($1)`, [[banned, bare]]);
    await db.sql(`update public.profiles set avatar_hidden = true where id = $1`, [hidden]);
    await setAvatar(SERVICE, shown, url(shown));
    // The banned player's file is there with no avatar_url naming it; the other banned player has no file.
    for (const name of [`${banned}/avatar.webp`, `${hidden}/avatar.jpg`, `${shown}/avatar.webp`, 'junk/avatar.webp']) {
      await db.sql(`insert into storage.objects (bucket_id, name) values ('avatars', $1)`, [name]);
    }
    expect(await avatarOf(banned)).toBe(null);
    const owners = async (limit: number) =>
      (await db.as(SERVICE, (q) => q<{ id: string }>(`select id::text from public.hidden_avatar_owners($1) as id`, [limit]))).map((r) => r.id);
    expect(await owners(500)).toEqual([banned, hidden].sort());
    expect(await owners(1)).toEqual([[banned, hidden].sort()[0]]);
    for (const who of [user(u1), ANON]) {
      await expect(db.as(who, (q) => q(`select public.hidden_avatar_owners(500)`)), who.role).rejects.toMatchObject({ code: '42501' });
    }
    const [fn] = await db.sql(
      `select proconfig as config, prosecdef as definer, provolatile as volatile,
              has_function_privilege('service_role', p.oid, 'execute') as service
       from pg_proc p where p.oid = 'public.hidden_avatar_owners(integer)'::regprocedure`,
    );
    expect(fn).toEqual({ config: ['search_path=""'], definer: true, volatile: 's', service: true });
  });
});

describe('a database with provider avatars before 000013', () => {
  let db: Db;
  beforeAll(async () => {
    db = await openDb({ before: { '20261204000013_avatars.sql': ['tests/drafts/20261204000013_avatars.existing-rows.sql'] } });
  }, 30_000);
  afterAll(async () => {
    await db.close();
  });

  it('keeps them through the migration, and they still validate', async () => {
    // The migration ran over the rows: its column is there, and its check names the bucket.
    const [{ def }] = await db.sql<{ def: string }>(`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'profiles_avatar_url_check'`);
    expect(def).toContain('avatars');
    expect(await db.sql(`select handle, avatar_url, avatar_hidden from public.profiles order by handle`)).toEqual([
      { handle: 'from_discord', avatar_url: 'https://cdn.discordapp.com/avatars/1/a.png', avatar_hidden: false },
      { handle: 'from_google', avatar_url: 'https://lh3.googleusercontent.com/a/b=s96-c', avatar_hidden: false },
      { handle: 'from_x', avatar_url: 'https://pbs.twimg.com/profile_images/1/a_400x400.jpg', avatar_hidden: false },
    ]);
    const x = '00000000-0000-4000-8000-000000000001';
    await db.as(user(x), (q) => q(`update public.profiles set bio = bio where id = $1`, [x]));
    // Since 000015 the player writes no avatar_url, not even its own again.
    await expect(db.as(user(x), (q) => q(`update public.profiles set avatar_url = avatar_url where id = $1 returning avatar_url`, [x]))).rejects.toMatchObject({
      code: '42501',
    });
    // An update that keeps it passes the trigger and the re-added check, and keeps it.
    expect(await db.as(SERVICE, (q) => q(`update public.profiles set avatar_url = avatar_url where id = $1 returning avatar_url`, [x]))).toEqual([
      { avatar_url: 'https://pbs.twimg.com/profile_images/1/a_400x400.jpg' },
    ]);
  });
});


/**
 * A database as it stood before 000015, holding two players with a counted run each in December 2026:
 * `legacy`, whose avatar_url is a Discord picture (a profile claimed before 000015), and `own`, with a
 * storage avatar of its own; then 000015 applied over them.
 */
async function legacyDb(): Promise<{ db: Db; legacy: string; own: string }> {
  const db = await openDb({ through: '20261204000014_seasons.sql' });
  const legacy = await db.addUser();
  const own = await db.addUser();
  await db.sql(`insert into public.profiles (id, handle, avatar_url) values ($1, 'legacy', $2), ($3, 'own', $4)`, [legacy, DISCORD, own, OWN(own)]);
  for (const [uid, score] of [[legacy, 200], [own, 100]] as const) {
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified)
       values ($1, $2, '2026-12-10T12:00:00Z', 'gridshot', 30000, 30000, $3, 0.9, 30, '{"drill":"gridshot"}', true)`,
      [uid, uid, score],
    );
  }
  await db.exec(migration('20261204000015_avatars_own.sql'));
  return { db, legacy, own };
}

describe('a database with provider avatars before 000015', () => {
  let db: Db;
  let legacy: string;
  let own: string;
  beforeAll(async () => {
    ({ db, legacy, own } = await legacyDb());
  }, 30_000);
  afterAll(async () => {
    await db.close();
  });

  /** avatar_url as each public read gives it for `uid`: profile_page, board_page, public_run and season_podiums_at. */
  async function shown(uid: string, handle: string): Promise<(string | null)[]> {
    const one = async (text: string, params: unknown[]) => (await db.as(ANON, (q) => q<{ v: string | null }>(text, params)))[0]?.v;
    const page = await one(`select public.profile_page($1)->>'avatar_url' as v`, [handle]);
    const board = await one(`select avatar_url as v from public.board_page('gridshot', 30000, null, 100, 0) where user_id = $1`, [uid]);
    const run = await one(`select public.public_run($1, $1)->>'avatar_url' as v`, [uid]);
    // An internal read: as the superuser, as season_podiums calls it.
    const podium = (await db.sql<{ v: string | null }>(`select avatar_url as v from public.season_podiums_at('2027-01-15T00:00:00Z') where user_id = $1`, [uid]))[0]?.v;
    return [page, board, run, podium];
  }

  it('public reads show only the player\'s own storage avatar', async () => {
    expect(await shown(legacy, 'legacy')).toEqual([null, null, null, null]);
    expect(await shown(own, 'own')).toEqual([OWN(own), OWN(own), OWN(own), OWN(own)]);
    // The player alone still reads the provider's picture, for the browser to copy.
    expect(await db.as(user(legacy), (q) => q(`select avatar_url from public.profiles where id = $1`, [legacy]))).toEqual([{ avatar_url: DISCORD }]);
    // 000015 changes no row.
    expect(await db.sql(`select handle, avatar_url from public.profiles order by handle`)).toEqual([
      { handle: 'legacy', avatar_url: DISCORD },
      { handle: 'own', avatar_url: OWN(own) },
    ]);
  });

  it('avatar_shown takes this player\'s file in the bucket only, of any project, and is closed to every API role', async () => {
    const shownOf = async (uid: string, v: string | null) => (await db.sql<{ v: string | null }>(`select public.avatar_shown($1, $2) as v`, [uid, v]))[0].v;
    for (const v of [OWN(own), url(own, 'jpg', 1733300000000), url(own, 'webp', 1, HOST.replace('abc', 'zzz'))]) expect(await shownOf(own, v), v).toBe(v);
    for (const v of [
      null,
      DISCORD,
      OWN(legacy),
      url(own, 'png'),
      url(own).replace(/\?v=1$/, ''),
      url(own, 'webp', '1x'),
      `${url(own)}#x`,
      url(own, 'webp', 1, 'https://abcdefghijklmnopqrst.supabase.co.evil.com'),
      url(own).replace('/public/avatars/', '/public/banners/'),
      `https://cdn.discordapp.com/storage/v1/object/public/x/../avatars/${own}/avatar.webp?v=1`,
    ]) {
      expect(await shownOf(own, v), String(v)).toBeNull();
    }
    const [fn] = await db.sql(
      `select proconfig as config, provolatile as volatile,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth,
              has_function_privilege('service_role', p.oid, 'execute') as service
       from pg_proc p where p.oid = 'public.avatar_shown(uuid, text)'::regprocedure`,
    );
    expect(fn).toEqual({ config: ['search_path=""'], volatile: 'i', anon: false, auth: false, service: false });
  });
});

describe('the final step after the conversion window', () => {
  let db: Db;
  let legacy: string;
  let own: string;
  beforeAll(async () => {
    ({ db, legacy, own } = await legacyDb());
    await db.exec(final());
  }, 30_000);
  afterAll(async () => {
    await db.close();
  });

  it('the final step leaves no provider URL and no client write', async () => {
    expect(await db.sql(`select handle, avatar_url from public.profiles order by handle`)).toEqual([
      { handle: 'legacy', avatar_url: null },
      { handle: 'own', avatar_url: OWN(own) },
    ]);
    const u = await db.addUser();
    await expect(db.as(user(u), (q) => q(`insert into public.profiles (id, handle, avatar_url) values ($1, 'player_three', null)`, [u]))).rejects.toMatchObject({
      code: '42501',
    });
    // A claim without the column still works, as the app's does since 000015.
    await db.as(user(u), (q) => q(`insert into public.profiles (id, handle) values ($1, 'player_three')`, [u]));
    const [{ def }] = await db.sql<{ def: string }>(`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'profiles_avatar_url_check'`);
    expect(def).not.toContain('discordapp');
    // The check now takes the row's own file in the bucket, and nothing else, from the server too.
    await expect(db.sql(`update public.profiles set avatar_url = $1 where id = $2`, ['https://evil.example/a.png', legacy])).rejects.toThrow(/profiles_avatar_url_check/);
    await expect(db.sql(`update public.profiles set avatar_url = $1 where id = $2`, [OWN(own), legacy])).rejects.toThrow(/profiles_avatar_url_check/);
    expect(await db.as(SERVICE, (q) => q(`update public.profiles set avatar_url = $1 where id = $2 returning avatar_url`, [OWN(legacy), legacy]))).toEqual([
      { avatar_url: OWN(legacy) },
    ]);
  });
});
