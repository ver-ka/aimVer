// 20261204000024_supporter.sql: the custom banner, back for supporters only. The banners bucket (public,
// 512 KiB, WebP or JPEG, written by the server alone), the server's stamp with its format and the owner's flag on profiles,
// banner_claim's rate limit with its supporter check, profile_page's banner key (shown only while the
// player is a supporter and the owner has not hidden it) and banner_lapsed_owners for the daily cleanup.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from './harness';

const ANON = { role: 'anon' } as const;
const SERVICE = { role: 'service_role' } as const;
const user = (uid: string) => ({ role: 'authenticated', uid }) as const;
const DENIED = /permission denied/;
const DAY_MS = 86_400_000;

describe('migration 000024: supporter banners', () => {
  let db: Db;
  beforeAll(async () => {
    db = await openDb();
  }, 30_000);
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.reset();
  });

  const player = async (handle: string) => {
    const id = await db.addUser();
    await db.sql(`insert into public.profiles (id, handle) values ($1, $2)`, [id, handle]);
    return id;
  };
  /** Sets the player's supporter_until `days` days from now (negative: lapsed that long ago; null: none). */
  const supporter = async (uid: string, days: number | null) =>
    db.sql(`update public.profiles set supporter_until = case when $2::float8 is null then null else now() + $2::float8 * interval '1 day' end where id = $1`, [uid, days]);
  /** Sets the server's stamp and the file's format together (both null for none), as the server does. */
  const stamp = async (uid: string, at: string | null, ext: 'webp' | 'jpg' = 'webp') =>
    db.sql(`update public.profiles set banner_at = $2, banner_ext = $3 where id = $1`, [uid, at, at === null ? null : ext]);
  const file = async (uid: string, ext: 'webp' | 'jpg' = 'webp') => db.sql(`insert into storage.objects (bucket_id, name) values ('banners', $1)`, [`${uid}/banner.${ext}`]);
  const page = async (handle: string) =>
    (await db.as(ANON, (q) => q<{ v: Record<string, unknown> | null }>(`select public.profile_page($1) as v`, [handle])))[0].v;
  const claim = async (uid: string, upload: boolean) =>
    (await db.as(SERVICE, (q) => q<{ v: string }>(`select public.banner_claim($1, $2) as v`, [uid, upload])))[0].v;
  const lapsed = async (before: string, limit = 100) =>
    (await db.as(SERVICE, (q) => q<{ v: string }>(`select v from public.banner_lapsed_owners($1, $2) v`, [before, limit]))).map((r) => r.v).sort();
  const ago = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

  describe('profile_page.banner', () => {
    it('is the stored path with ?v= its stamp in ms while the player is a supporter; none without a stamp', async () => {
      const uid = await player('shown');
      await supporter(uid, 10);
      expect((await page('shown'))!.banner).toBeNull();
      await stamp(uid, '2026-12-04T12:00:00.123Z');
      expect((await page('shown'))!.banner).toBe(`${uid}/banner.webp?v=${Date.parse('2026-12-04T12:00:00.123Z')}`);
    });

    it('names the stored format: a JPEG banner is banner.jpg', async () => {
      const uid = await player('jpeg1');
      await supporter(uid, 10);
      await stamp(uid, '2026-12-04T12:00:00.123Z', 'jpg');
      expect((await page('jpeg1'))!.banner).toBe(`${uid}/banner.jpg?v=${Date.parse('2026-12-04T12:00:00.123Z')}`);
    });

    it('is null once supporter_until passes and comes back with new time, the stamp kept (Review Focus 1)', async () => {
      const uid = await player('lapser');
      await supporter(uid, 10);
      await stamp(uid, '2026-12-04T12:00:00.000Z');
      expect((await page('lapser'))!.banner).not.toBeNull();
      await supporter(uid, -1);
      expect((await page('lapser'))!.banner).toBeNull();
      await supporter(uid, null);
      expect((await page('lapser'))!.banner).toBeNull();
      expect((await db.sql<{ at: Date | null }>(`select banner_at as at from public.profiles where id = $1`, [uid]))[0].at).not.toBeNull();
      await supporter(uid, 30);
      expect((await page('lapser'))!.banner).toBe(`${uid}/banner.webp?v=${Date.parse('2026-12-04T12:00:00.000Z')}`);
    });

    it('is null while the owner has hidden it, and for a player who never was a supporter', async () => {
      const uid = await player('hidden1');
      await supporter(uid, 10);
      await stamp(uid, '2026-12-04T12:00:00.000Z');
      await db.sql(`update public.profiles set banner_hidden = true where id = $1`, [uid]);
      expect((await page('hidden1'))!.banner).toBeNull();
      const never = await player('never1');
      await stamp(never, '2026-12-04T12:00:00.000Z');
      expect((await page('never1'))!.banner).toBeNull();
    });
  });

  describe('banner_claim', () => {
    it('refuses an upload of a player who is no supporter, lapsed or never; a removal goes ahead for anyone', async () => {
      const never = await player('claimnever');
      expect(await claim(never, true)).toBe('not_supporter');
      const old = await player('claimold');
      await supporter(old, -1);
      expect(await claim(old, true)).toBe('not_supporter');
      // Nothing recorded by a refusal.
      expect(await db.sql(`select banner_busy_until, banner_day, banner_day_count from public.profiles where id = $1`, [old])).toEqual([
        { banner_busy_until: null, banner_day: null, banner_day_count: 0 },
      ]);
      expect(await claim(old, false)).toBe('ok');
      expect(await claim(old, false)).toBe('too_fast');
      expect(await claim(crypto.randomUUID(), true)).toBe('no_profile');
      expect(await claim(crypto.randomUUID(), false)).toBe('no_profile');
    });

    it('a supporter: one every 30 s and 20 a UTC day; a removal neither counts nor resets it', async () => {
      const uid = await player('claimer');
      await supporter(uid, 10);
      expect(await claim(uid, true)).toBe('ok');
      expect(await claim(uid, true)).toBe('too_fast');
      expect(await claim(uid, false)).toBe('too_fast');
      const free = () => db.sql(`update public.profiles set banner_busy_until = null where id = $1`, [uid]);
      for (let i = 1; i < 20; i++) {
        await free();
        expect(await claim(uid, true), `upload ${i + 1}`).toBe('ok');
      }
      await free();
      expect(await claim(uid, true)).toBe('too_fast');
      expect(await claim(uid, false)).toBe('ok');
      expect((await db.sql<{ n: number }>(`select banner_day_count as n from public.profiles where id = $1`, [uid]))[0].n).toBe(20);
      // Yesterday's count is no limit today.
      await db.sql(`update public.profiles set banner_busy_until = null, banner_day = banner_day - 1 where id = $1`, [uid]);
      expect(await claim(uid, true)).toBe('ok');
      expect((await db.sql<{ n: number }>(`select banner_day_count as n from public.profiles where id = $1`, [uid]))[0].n).toBe(1);
    });
  });

  describe('banner_lapsed_owners', () => {
    it('lists the players with a file or a stamp whose supporter time ended before p_before (61 days ago, not 59), or none at all', async () => {
      const at = '2026-12-04T12:00:00.000Z';
      const old = await player('lapsed61');
      await supporter(old, -61);
      await file(old);
      await stamp(old, at);
      const recent = await player('lapsed59');
      await supporter(recent, -59);
      await file(recent);
      await stamp(recent, at);
      const active = await player('active1');
      await supporter(active, 10);
      await file(active);
      await stamp(active, at);
      // A file left with no stamp, of a player whose grants were all revoked.
      const revoked = await player('revoked1');
      await file(revoked);
      // A stamp whose file is gone already.
      const stampOnly = await player('stamponly');
      await supporter(stampOnly, -90);
      await stamp(stampOnly, at);
      // A JPEG file left with no stamp, of a lapsed player.
      const jpeg = await player('lapsedjpg');
      await supporter(jpeg, -61);
      await file(jpeg, 'jpg');
      // Neither file nor stamp: nothing to clean.
      const bare = await player('bare1');
      await supporter(bare, -90);
      expect(await lapsed(ago(60))).toEqual([old, revoked, stampOnly, jpeg].sort());
    });

    it('lists hidden and banned players with a file, supporter or not; p_limit caps it, in id order', async () => {
      const hidden = await player('hidden2');
      await supporter(hidden, 10);
      await file(hidden);
      await db.sql(`update public.profiles set banner_hidden = true where id = $1`, [hidden]);
      const banned = await player('banned2');
      await supporter(banned, 10);
      await file(banned);
      await db.sql(`update public.profiles set banned = true where id = $1`, [banned]);
      const all = [hidden, banned].sort();
      expect(await lapsed(ago(60))).toEqual(all);
      expect(await lapsed(ago(60), 1)).toEqual([all[0]]);
    });

    it('reads only the banners bucket', async () => {
      const uid = await player('elsewhere');
      await supporter(uid, -90);
      await db.sql(`insert into storage.objects (bucket_id, name) values ('avatars', $1), ('avatars', $2)`, [`${uid}/banner.webp`, `${uid}/banner.jpg`]);
      // Nor a name that is no banner's.
      await db.sql(`insert into storage.objects (bucket_id, name) values ('banners', $1)`, [`${uid}/banner.png`]);
      expect(await lapsed(ago(60))).toEqual([]);
    });
  });

  it('the banners bucket is public, 512 KiB, WebP or JPEG', async () => {
    expect(await db.sql(`select id, public, file_size_limit::int as size, allowed_mime_types as types from storage.buckets where id = 'banners'`)).toEqual([
      { id: 'banners', public: true, size: 524288, types: ['image/webp', 'image/jpeg'] },
    ]);
  });

  it('banner_ext is webp or jpg, set exactly when the stamp is', async () => {
    const uid = await player('extcheck');
    await stamp(uid, '2026-12-04T12:00:00.000Z', 'jpg');
    await stamp(uid, null);
    for (const set of [`banner_ext = 'png'`, `banner_at = now(), banner_ext = null`, `banner_at = null, banner_ext = 'webp'`]) {
      await expect(db.sql(`update public.profiles set ${set} where id = $1`, [uid]), set).rejects.toThrow(/violates check constraint/);
    }
  });

  it('players cannot set the stamp, the flag or the rate limit columns; they read their own', async () => {
    const uid = await player('writer');
    await supporter(uid, 10);
    for (const col of [`banner_at = now()`, `banner_ext = 'webp'`, `banner_hidden = false`, `banner_busy_until = null`, `banner_day = null`, `banner_day_count = 0`]) {
      await expect(db.as(user(uid), (q) => q(`update public.profiles set ${col} where id = $1`, [uid])), col).rejects.toThrow(DENIED);
    }
    expect(await db.as(user(uid), (q) => q(`select banner_at, banner_ext, banner_hidden from public.profiles where id = $1`, [uid]))).toEqual([{ banner_at: null, banner_ext: null, banner_hidden: false }]);
  });

  it('banner_claim and banner_lapsed_owners are the service role only, definer, search_path pinned', async () => {
    expect(
      await db.sql(
        `select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
                has_function_privilege('anon', p.oid, 'execute') as anon,
                has_function_privilege('authenticated', p.oid, 'execute') as auth,
                has_function_privilege('service_role', p.oid, 'execute') as service
         from pg_proc p where p.oid in ('public.banner_claim(uuid,boolean)'::regprocedure, 'public.banner_lapsed_owners(timestamptz,integer)'::regprocedure)
         order by 1`,
      ),
    ).toEqual(
      ['banner_claim(uuid,boolean)', 'banner_lapsed_owners(timestamp with time zone,integer)'].map((fn) => ({
        fn,
        definer: true,
        config: ['search_path=""'],
        anon: false,
        auth: false,
        service: true,
      })),
    );
    const uid = await player('caller');
    await expect(db.as(user(uid), (q) => q(`select public.banner_claim($1, true)`, [uid]))).rejects.toThrow(DENIED);
    await expect(db.as(ANON, (q) => q(`select * from public.banner_lapsed_owners(now(), 10)`))).rejects.toThrow(DENIED);
  });
});
