// 20261204000023_banners_out.sql: banners are gone (functions, columns, the page's keys) and badge_shown
// is pick-only. The migration runs no storage statement: the banners bucket is scripts/purge-banners.mts's.
// 20261204000024_supporter.sql brings back the custom banner alone, for supporters (supabase/tests/
// banners.test.ts): one page key, five profiles columns and banner_claim; the built-in banners stay gone.

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb, type Db } from './harness';

const MIGRATION = readFileSync(new URL('../migrations/20261204000023_banners_out.sql', import.meta.url), 'utf8');
const ANON = { role: 'anon' } as const;

describe('migration 000023: banners out, badges opt-in', () => {
  let db: Db;
  beforeAll(async () => {
    db = await openDb();
  }, 30_000);
  afterAll(async () => {
    await db.close();
  });

  const player = async (handle: string, badges: string[] = []) => {
    const id = await db.addUser();
    await db.sql(`insert into public.profiles (id, handle) values ($1, $2)`, [id, handle]);
    for (const b of badges) await db.sql(`insert into public.badges (user_id, badge) values ($1, $2)`, [id, b]);
    return id;
  };
  const shown = async (uid: string, choice: string | null) => (await db.sql<{ v: string | null }>(`select public.badge_shown($1, $2) as v`, [uid, choice]))[0].v;

  it('badge_shown is pick-only: a held pick shows, an unheld one and no pick show none', async () => {
    const u = await player('picker', ['podium', 'beta']);
    expect(await shown(u, null)).toBeNull();
    expect(await shown(u, 'beta')).toBe('beta');
    expect(await shown(u, 'podium')).toBe('podium');
    expect(await shown(u, 'dev')).toBeNull();
    expect(await shown(await player('nobadges'), 'beta')).toBeNull();
  });

  it('badge_shown keeps its security definer, its pinned search_path and its revoke', async () => {
    expect(
      await db.sql(
        `select p.prosecdef, p.proconfig, has_function_privilege('anon', p.oid, 'execute') as anon,
                has_function_privilege('authenticated', p.oid, 'execute') as auth, has_function_privilege('service_role', p.oid, 'execute') as service
         from pg_proc p where p.oid = 'public.badge_shown(uuid,text)'::regprocedure`,
      ),
    ).toEqual([{ prosecdef: true, proconfig: ['search_path=""'], anon: false, auth: false, service: false }]);
  });

  it('profile_page has no banner_file key and is still readable by anon, authenticated and service_role', async () => {
    await player('paged', ['beta']);
    const page = (await db.as(ANON, (q) => q<{ v: Record<string, unknown> }>(`select public.profile_page('paged') as v`)))[0].v;
    // 000024 adds the three supporter keys and the supporter's banner; no banner_file comes back.
    expect(Object.keys(page).sort()).toEqual(
      ['avatar_url', 'badges', 'bio', 'country', 'created_at', 'drills', 'finder', 'handle', 'id', 'played_ms', 'runs', 'setup', 'socials',
        'supporter', 'supporter_tier', 'name_colour', 'banner'].sort(),
    );
    expect(page.banner).toBeNull();
    expect(
      await db.sql(
        `select bool_and(has_function_privilege(r, 'public.profile_page(text)'::regprocedure, 'execute')) as ok from unnest(array['anon', 'authenticated', 'service_role']) r`,
      ),
    ).toEqual([{ ok: true }]);
  });

  it('profiles has only 000024\'s banner columns (no choice, no extension), and its constraints and grants are whole', async () => {
    expect(
      (await db.sql<{ c: string }>(`select column_name as c from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name like 'banner%' order by 1`)).map(
        (r) => r.c,
      ),
    ).toEqual(['banner_at', 'banner_busy_until', 'banner_day', 'banner_day_count', 'banner_hidden']);
    expect(await db.sql(`select conname from pg_constraint where conrelid = 'public.profiles'::regclass and conname in ('profiles_banner_check', 'profiles_banner_stamp_check')`)).toEqual([]);
    const u = await player('granted');
    await db.as({ role: 'authenticated', uid: u }, (q) => q(`update public.profiles set bio = 'hi' where id = $1`, [u]));
  });

  it('banner_shown, banners and ranks_within are gone (banner_claim is 000024\'s again); runs_top stays', async () => {
    expect(
      await db.sql(`select proname from pg_proc where pronamespace = 'public'::regnamespace and proname in ('banner_shown', 'banners', 'banner_claim', 'ranks_within') order by 1`),
    ).toEqual([{ proname: 'banner_claim' }]);
    expect(await db.sql(`select indexname from pg_indexes where schemaname = 'public' and indexname = 'runs_top'`)).toEqual([{ indexname: 'runs_top' }]);
  });

  it('sets a lock timeout like 000021 and 000022, leaves the transaction to its runner and runs no storage statement', () => {
    const statements = MIGRATION.split('\n').filter((l) => l.trim() !== '' && !l.startsWith('--'));
    expect(statements[0]).toBe(`set lock_timeout = '5s';`);
    expect(statements[statements.length - 1]).toBe('reset lock_timeout;');
    expect(statements).not.toContain('begin;');
    expect(statements).not.toContain('commit;');
    expect(statements.join('\n')).not.toMatch(/storage\./);
  });

  it('applies to a database whose banners bucket is already gone', async () => {
    const bare = await openDb({ through: '20261204000022_rooms.sql' });
    try {
      await bare.sql(`delete from storage.buckets where id = 'banners'`);
      await bare.exec(MIGRATION);
      expect(await bare.sql(`select count(*)::int as n from pg_proc where proname = 'banner_shown'`)).toEqual([{ n: 0 }]);
    } finally {
      await bare.close();
    }
  }, 30_000);
});
