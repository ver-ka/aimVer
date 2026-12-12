// 20261204000024_supporter.sql: the supporter grant ledger, the two cached profile columns that
// private.supporter_recompute derives from it, the owner's supporter_add / supporter_revoke and the
// supporter badge. The stacking is held to the TypeScript's through the shared cases.

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SUPPORTER_CASES } from '../../src/account/supporterCases';
import { ROOM_CODE_ALPHABET } from '../../src/rooms/code';
import { openDb, type Db } from './harness';

const MIGRATION = readFileSync(new URL('../migrations/20261204000024_supporter.sql', import.meta.url), 'utf8');
const ANON = { role: 'anon' } as const;
const SERVICE = { role: 'service_role' } as const;
const user = (uid: string) => ({ role: 'authenticated', uid }) as const;
const DENIED = /permission denied/;
const DAY_MS = 86_400_000;

interface Status { grant_id: string; supporter_until: string | null; supporter_months: number }

describe('migration 000024: supporter ledger', () => {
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
  const status = async (uid: string) => {
    const [r] = await db.sql<{ until: Date | null; months: number }>(
      `select supporter_until as until, supporter_months as months from public.profiles where id = $1`,
      [uid],
    );
    return { until: r.until === null ? null : r.until.toISOString(), months: r.months };
  };
  const badges = async (uid: string) =>
    (await db.sql<{ badge: string }>(`select badge from public.badges where user_id = $1 order by badge`, [uid])).map((r) => r.badge);
  const add = async (uid: string, pack: string, days: number, months: number, note: string | null = null) =>
    (await db.as(SERVICE, (q) => q<{ v: Status }>(`select public.supporter_add($1, $2, $3, $4, $5) as v`, [uid, pack, days, months, note])))[0].v;
  const revoke = async (grant: string, reason: string) =>
    (await db.as(SERVICE, (q) => q<{ v: Status }>(`select public.supporter_revoke($1, $2) as v`, [grant, reason])))[0].v;
  const iso = (v: string | null) => (v === null ? null : new Date(v).toISOString());

  describe('recompute matches stackGrants on every shared case', () => {
    for (const c of SUPPORTER_CASES) {
      it(c.name, async () => {
        const uid = await player('cased');
        for (const g of c.grants) {
          await db.sql(
            `insert into public.supporter_grants (recipient_id, pack, days, months, created_at, revoked_at, revoked_reason)
             values ($1, 'comp', $2, $3, $4, case when $5 then now() end, case when $5 then 'owner' end)`,
            [uid, g.days, g.months, g.createdAt, g.revoked],
          );
        }
        await db.sql(`select private.supporter_recompute($1)`, [uid]);
        expect(await status(uid)).toEqual(c.want);
        expect((await badges(uid)).includes('supporter')).toBe(c.want.months >= 1);
      });
    }
  });

  it('supporter_add returns the new until, stacks a second grant from the first end and awards the badge', async () => {
    const uid = await player('buyer');
    expect(await status(uid)).toEqual({ until: null, months: 0 });
    const before = Date.now();
    const first = await add(uid, '1m', 30, 1, 'thanks');
    const after = Date.now();
    const until = new Date(first.supporter_until!).getTime();
    expect(until).toBeGreaterThanOrEqual(before + 30 * DAY_MS - 1000);
    expect(until).toBeLessThanOrEqual(after + 30 * DAY_MS + 1000);
    expect(first.supporter_months).toBe(1);
    expect(await status(uid)).toEqual({ until: iso(first.supporter_until), months: 1 });
    expect(await badges(uid)).toEqual(['supporter']);
    const [row] = await db.sql(`select recipient_id, buyer_id, pack, days, months, anonymous, note, revoked_at from public.supporter_grants where id = $1`, [first.grant_id]);
    expect(row).toEqual({ recipient_id: uid, buyer_id: null, pack: '1m', days: 30, months: 1, anonymous: false, note: 'thanks', revoked_at: null });

    const second = await add(uid, '3m', 90, 3);
    expect(new Date(second.supporter_until!).getTime()).toBe(until + 90 * DAY_MS);
    expect(second.supporter_months).toBe(4);
    expect(await badges(uid)).toEqual(['supporter']);
  });

  it('a 0 month comp gives time and no badge', async () => {
    const uid = await player('comped');
    const r = await add(uid, 'comp', 7, 0);
    expect(r.supporter_months).toBe(0);
    expect(r.supporter_until).not.toBeNull();
    expect(await badges(uid)).toEqual([]);
  });

  it('a banned recipient gets the time and no badge', async () => {
    const uid = await player('banned1');
    await db.sql(`update public.profiles set banned = true where id = $1`, [uid]);
    const r = await add(uid, '1m', 30, 1);
    expect(r.supporter_months).toBe(1);
    expect(r.supporter_until).not.toBeNull();
    expect(await badges(uid)).toEqual([]);
  });

  it('supporter_add for a user without a profile raises and writes nothing', async () => {
    const ghost = await db.addUser();
    await expect(add(ghost, '1m', 30, 1)).rejects.toThrow();
    await expect(add(crypto.randomUUID(), '1m', 30, 1)).rejects.toThrow();
    expect(await db.sql(`select count(*)::int as n from public.supporter_grants`)).toEqual([{ n: 0 }]);
  });

  it('supporter_add holds the table checks', async () => {
    const uid = await player('checked');
    await expect(add(uid, '6m', 30, 1)).rejects.toThrow(/check/);
    await expect(add(uid, '1m', 0, 1)).rejects.toThrow(/check/);
    await expect(add(uid, '1m', 3651, 1)).rejects.toThrow(/check/);
    await expect(add(uid, '1m', 30, 121)).rejects.toThrow(/check/);
    await expect(add(uid, '1m', 30, 1, 'x'.repeat(201))).rejects.toThrow(/check/);
  });

  it('supporter_revoke of a middle grant re-stacks the later ones, and revoking twice changes nothing', async () => {
    const uid = await player('refunded');
    const g1 = await add(uid, '1m', 30, 1);
    const g2 = await add(uid, '12m', 360, 12);
    const g3 = await add(uid, '1m', 30, 1);
    const end1 = new Date(g1.supporter_until!).getTime();
    expect(new Date(g3.supporter_until!).getTime()).toBe(end1 + 390 * DAY_MS);
    expect(g3.supporter_months).toBe(14);

    const r = await revoke(g2.grant_id, 'refund');
    expect(r.grant_id).toBe(g2.grant_id);
    expect(new Date(r.supporter_until!).getTime()).toBe(end1 + 30 * DAY_MS);
    expect(r.supporter_months).toBe(2);
    expect(await status(uid)).toEqual({ until: iso(r.supporter_until), months: 2 });
    const [first] = await db.sql<{ revoked_at: Date; revoked_reason: string }>(`select revoked_at, revoked_reason from public.supporter_grants where id = $1`, [g2.grant_id]);
    expect(first.revoked_reason).toBe('refund');

    const again = await revoke(g2.grant_id, 'dispute');
    expect(again).toEqual(r);
    expect(await db.sql(`select revoked_at, revoked_reason from public.supporter_grants where id = $1`, [g2.grant_id])).toEqual([first]);
    // The badge stays: the tier is read from the months.
    expect(await badges(uid)).toEqual(['supporter']);
  });

  it('revoking every grant leaves no time and no months, and the badge row stays', async () => {
    const uid = await player('allgone');
    const g1 = await add(uid, '1m', 30, 1);
    const r = await revoke(g1.grant_id, 'owner');
    expect([r.supporter_until, r.supporter_months]).toEqual([null, 0]);
    expect(await status(uid)).toEqual({ until: null, months: 0 });
    expect(await badges(uid)).toEqual(['supporter']);
  });

  it('supporter_revoke refuses a reason off the list and an unknown grant', async () => {
    const uid = await player('reasons');
    const g1 = await add(uid, '1m', 30, 1);
    await expect(revoke(g1.grant_id, 'bored')).rejects.toThrow(/check/);
    await expect(revoke(crypto.randomUUID(), 'owner')).rejects.toThrow();
    expect(await db.sql(`select revoked_at from public.supporter_grants`)).toEqual([{ revoked_at: null }]);
  });

  it('deleting the recipient and the buyer keeps the grant with their ids set to null', async () => {
    const uid = await player('leaver');
    const buyer = await player('giver');
    const g = await add(uid, '1m', 30, 1);
    await db.sql(`update public.supporter_grants set buyer_id = $1 where id = $2`, [buyer, g.grant_id]);
    await db.sql(`delete from auth.users where id = any($1::uuid[])`, [[uid, buyer]]);
    expect(await db.sql(`select recipient_id, buyer_id, pack, days, months from public.supporter_grants where id = $1`, [g.grant_id])).toEqual([
      { recipient_id: null, buyer_id: null, pack: '1m', days: 30, months: 1 },
    ]);
    // A revoke of it still records why; there is nobody to recompute.
    const r = await revoke(g.grant_id, 'refund');
    expect(r).toEqual({ grant_id: g.grant_id, supporter_until: null, supporter_months: 0 });
  });

  it('supporter_active is true only while supporter_until is ahead', async () => {
    const uid = await player('activeone');
    const active = async (id: string) => (await db.sql<{ v: boolean }>(`select public.supporter_active($1) as v`, [id]))[0].v;
    expect(await active(uid)).toBe(false);
    await add(uid, '1m', 30, 1);
    expect(await active(uid)).toBe(true);
    await db.sql(`update public.profiles set supporter_until = now() - interval '1 second' where id = $1`, [uid]);
    expect(await active(uid)).toBe(false);
    expect(await active(crypto.randomUUID())).toBe(false);
  });

  it('supporter_add and supporter_revoke are the service role only', async () => {
    const uid = await player('callers');
    const g = await add(uid, '1m', 30, 1);
    for (const who of [ANON, user(uid)]) {
      await expect(db.as(who, (q) => q(`select public.supporter_add($1, '1m', 30, 1, null)`, [uid]))).rejects.toThrow(DENIED);
      await expect(db.as(who, (q) => q(`select public.supporter_revoke($1, 'owner')`, [g.grant_id]))).rejects.toThrow(DENIED);
    }
    expect(
      await db.sql(
        `select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
                has_function_privilege('anon', p.oid, 'execute') as anon,
                has_function_privilege('authenticated', p.oid, 'execute') as auth,
                has_function_privilege('service_role', p.oid, 'execute') as service
         from pg_proc p where p.oid in ('public.supporter_add(uuid,text,integer,integer,text)'::regprocedure,
           'public.supporter_revoke(uuid,text)'::regprocedure) order by 1`,
      ),
    ).toEqual(
      ['supporter_add(uuid,text,integer,integer,text)', 'supporter_revoke(uuid,text)'].map((fn) => ({
        fn, definer: true, config: ['search_path=""'], anon: false, auth: false, service: true,
      })),
    );
  });

  it('supporter_recompute and supporter_active are internal', async () => {
    expect(
      await db.sql(
        `select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
                has_function_privilege('anon', p.oid, 'execute') as anon,
                has_function_privilege('authenticated', p.oid, 'execute') as auth,
                has_function_privilege('service_role', p.oid, 'execute') as service
         from pg_proc p where p.oid in ('private.supporter_recompute(uuid)'::regprocedure, 'public.supporter_active(uuid)'::regprocedure) order by 1`,
      ),
    ).toEqual(
      ['private.supporter_recompute(uuid)', 'supporter_active(uuid)'].map((fn) => ({
        fn, definer: true, config: ['search_path=""'], anon: false, auth: false, service: false,
      })),
    );
  });

  it('players cannot set their supporter columns or read the ledger', async () => {
    const uid = await player('cheater');
    await add(uid, '1m', 30, 1);
    for (const col of ['supporter_until = now() + interval \'10 years\'', 'supporter_months = 120']) {
      await expect(db.as(user(uid), (q) => q(`update public.profiles set ${col} where id = $1`, [uid]))).rejects.toThrow(DENIED);
    }
    for (const who of [ANON, user(uid)]) {
      await expect(db.as(who, (q) => q(`select * from public.supporter_grants`))).rejects.toThrow(DENIED);
      await expect(
        db.as(who, (q) => q(`insert into public.supporter_grants (recipient_id, pack, days, months) values ($1, 'comp', 30, 1)`, [uid])),
      ).rejects.toThrow(DENIED);
    }
    // They still read their own row, the new columns with it.
    expect((await db.as(user(uid), (q) => q<{ months: number }>(`select supporter_months as months from public.profiles where id = $1`, [uid])))[0].months).toBe(1);
    expect(await db.sql(`select relrowsecurity from pg_class where oid = 'public.supporter_grants'::regclass`)).toEqual([{ relrowsecurity: true }]);
    expect(await db.sql(`select count(*)::int as n from pg_policies where tablename = 'supporter_grants'`)).toEqual([{ n: 0 }]);
  });

  it('the supporter badge is still on the list and the checks', async () => {
    const uid = await player('listed');
    expect(await db.sql(`select ord from public.badge_list() where id = 'supporter'`)).toEqual([{ ord: 2 }]);
    await db.as(user(uid), (q) => q(`update public.profiles set badge = 'supporter' where id = $1`, [uid]));
  });

  describe('supporter status and the name colour on the public reads', () => {
    const page = async (handle: string) =>
      (await db.as(ANON, (q) => q<{ v: Record<string, unknown> | null }>(`select public.profile_page($1) as v`, [handle])))[0].v;
    const pageOf = async (handle: string) => {
      const v = await page(handle);
      return v && { supporter: v.supporter, supporter_tier: v.supporter_tier, name_colour: v.name_colour };
    };
    const stored = async (uid: string) =>
      (await db.sql<{ c: string | null }>(`select name_colour as c from public.profiles where id = $1`, [uid]))[0].c;
    const pick = (uid: string, colour: string | null) =>
      db.as(user(uid), (q) => q(`update public.profiles set name_colour = $2 where id = $1`, [uid, colour]));
    const lapse = (uid: string) => db.sql(`update public.profiles set supporter_until = now() - interval '1 second' where id = $1`, [uid]);
    const runOn = (uid: string, score: number) =>
      db.sql(
        `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified)
         values ($1, gen_random_uuid(), '2026-12-10 10:00:00+00', 'gridshot', 30000, 30000, $2, 0.9, 30, '{}', true)`,
        [uid, score],
      );
    const boardColours = async (uids: string[]) => {
      const rows = await db.as(ANON, (q) => q<{ user_id: string; name_colour: string | null }>(`select user_id, name_colour from public.board_page('gridshot', 30000, null, 100, 0)`));
      const ranks = [];
      for (const uid of uids) {
        const [r] = await db.as(ANON, (q) => q<{ name_colour: string | null }>(`select name_colour from public.board_rank('gridshot', 30000, null, $1)`, [uid]));
        ranks.push([uid, r.name_colour]);
      }
      return { page: uids.map((uid) => [uid, rows.find((r) => r.user_id === uid)!.name_colour]), rank: ranks };
    };

    it('an active supporter reads as one with their tier and colour; lapsed, neither shows and the choice is kept', async () => {
      const uid = await player('shiny');
      await add(uid, '3m', 90, 3);
      await pick(uid, 'teal');
      expect(await pageOf('shiny')).toEqual({ supporter: true, supporter_tier: 1, name_colour: 'teal' });

      await lapse(uid);
      // The badge's tier stays after the time is gone; the colour does not show, and is still stored.
      expect(await pageOf('shiny')).toEqual({ supporter: false, supporter_tier: 1, name_colour: null });
      expect(await stored(uid)).toBe('teal');

      // A new grant brings it back as it was.
      await add(uid, '1m', 30, 1);
      expect(await pageOf('shiny')).toEqual({ supporter: true, supporter_tier: 1, name_colour: 'teal' });
    });

    it('supporter_tier is 0, 1, 2, 3 from the months ever: 1, 6 and 24 and up', async () => {
      const uid = await player('tiered');
      for (const [months, tier] of [[0, 0], [1, 1], [5, 1], [6, 2], [23, 2], [24, 3], [120, 3]]) {
        await db.sql(`update public.profiles set supporter_months = $2 where id = $1`, [uid, months]);
        expect((await pageOf('tiered'))?.supporter_tier, `${months} months`).toBe(tier);
      }
      expect((await pageOf('tiered'))?.supporter).toBe(false);
    });

    it('a non-supporter writing name_colour directly has it stored and never shown', async () => {
      const plain = await player('plain');
      const fan = await player('fan');
      await runOn(plain, 200);
      await runOn(fan, 100);
      await add(fan, '1m', 30, 1);
      await pick(plain, 'rose');
      await pick(fan, 'gold');
      expect(await stored(plain)).toBe('rose');
      expect(await pageOf('plain')).toEqual({ supporter: false, supporter_tier: 0, name_colour: null });
      expect(await boardColours([plain, fan])).toEqual({ page: [[plain, null], [fan, 'gold']], rank: [[plain, null], [fan, 'gold']] });

      // Lapsed: off on the boards too.
      await lapse(fan);
      expect(await boardColours([plain, fan])).toEqual({ page: [[plain, null], [fan, null]], rank: [[plain, null], [fan, null]] });

      // A 0 month comp is supporter time: the colour shows, with tier 0.
      await add(plain, 'comp', 7, 0);
      expect(await pageOf('plain')).toEqual({ supporter: true, supporter_tier: 0, name_colour: 'rose' });
      expect((await boardColours([plain])).page).toEqual([[plain, 'rose']]);
    });

    it('name_colour takes the 12 ids and null, nothing else; a player sets only their own', async () => {
      const uid = await player('picker');
      const other = await player('other');
      for (const c of ['rose', 'coral', 'peach', 'amber', 'gold', 'lime', 'mint', 'teal', 'sky', 'ice', 'violet', 'lilac', null]) {
        await pick(uid, c);
        expect(await stored(uid)).toBe(c);
      }
      for (const bad of ['red', 'Rose', '', ' rose']) await expect(pick(uid, bad)).rejects.toThrow(/check/);
      await db.as(user(other), (q) => q(`update public.profiles set name_colour = 'mint' where id = $1`, [uid]));
      expect(await stored(uid)).toBeNull();
      await expect(db.as(ANON, (q) => q(`update public.profiles set name_colour = 'mint' where id = $1`, [uid]))).rejects.toThrow(DENIED);
    });

    it('room_state members carry the name colour only while supporter_active', async () => {
      const [fan, gone, plain] = [await player('rfan'), await player('rgone'), await player('rplain')];
      await add(fan, '1m', 30, 1);
      await add(gone, '1m', 30, 1);
      await pick(fan, 'teal');
      await pick(gone, 'rose');
      await pick(plain, 'gold');
      await lapse(gone);
      const code = ROOM_CODE_ALPHABET.slice(0, 4);
      const settings = JSON.stringify({ drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' });
      await db.as(SERVICE, (q) => q(`select public.room_create($1, $2, $3::jsonb)`, [fan, code, settings]));
      for (const uid of [gone, plain]) await db.as(SERVICE, (q) => q(`select public.room_join($1, $2)`, [uid, code]));
      const members = async (as: string) =>
        ((await db.as(user(as), (q) => q<{ v: { members: { user_id: string; name_colour: string | null }[] } }>(`select public.room_state($1) as v`, [code])))[0].v.members).map(
          (m) => [m.user_id, m.name_colour],
        );
      expect(await members(plain)).toEqual([[fan, 'teal'], [gone, null], [plain, null]]);
      // A new grant brings the kept pick back.
      await add(gone, '1m', 30, 1);
      expect(await members(fan)).toEqual([[fan, 'teal'], [gone, 'rose'], [plain, null]]);
    });

    it('daily_page and daily_me rows carry the name colour only while supporter_active', async () => {
      const [fan, gone, plain] = [await player('dfan'), await player('dgone'), await player('dplain')];
      await add(fan, '1m', 30, 1);
      await add(gone, '1m', 30, 1);
      await pick(fan, 'mint');
      await pick(gone, 'rose');
      await pick(plain, 'gold');
      await lapse(gone);
      let score = 300;
      for (const uid of [fan, gone, plain]) {
        const id = crypto.randomUUID();
        await db.sql(
          `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified)
           values ($1, $2, '2026-12-10T12:00:00Z', 'gridshot', 30000, 30000, $3, 1, 30, '{}', false)`,
          [uid, id, score],
        );
        await db.sql(`insert into public.daily_runs (user_id, run_id, day, at, score, accuracy, cm360) values ($1, $2, 5, '2026-12-10T12:00:00Z', $3, 1, 30)`, [uid, id, score]);
        score -= 100;
      }
      const rows = await db.as(ANON, (q) => q<{ user_id: string; name_colour: string | null }>(`select user_id, name_colour from public.daily_page(5, 100, 0)`));
      expect(rows.map((r) => [r.user_id, r.name_colour])).toEqual([[fan, 'mint'], [gone, null], [plain, null]]);
      const me = async (uid: string) =>
        (await db.as(ANON, (q) => q<{ v: { row: { name_colour: string | null } } }>(`select public.daily_me(5, $1) as v`, [uid])))[0].v.row.name_colour;
      expect([await me(fan), await me(gone), await me(plain)]).toEqual(['mint', null, null]);
    });

    it('daily_page and daily_me keep their definer, search_path and grants', async () => {
      expect(
        await db.sql(
          `select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
                  has_function_privilege('anon', p.oid, 'execute') as anon,
                  has_function_privilege('authenticated', p.oid, 'execute') as auth,
                  has_function_privilege('service_role', p.oid, 'execute') as service,
                  has_function_privilege('public', p.oid, 'execute') as everyone
           from pg_proc p where p.oid in ('public.daily_page(integer,integer,integer)'::regprocedure, 'public.daily_me(integer,uuid)'::regprocedure) order by 1`,
        ),
      ).toEqual(['daily_me(integer,uuid)', 'daily_page(integer,integer,integer)'].map((fn) => ({ fn, definer: true, config: ['search_path=""'], anon: true, auth: true, service: true, everyone: false })));
      // room_state: members only (authenticated), never anon or the server.
      expect(
        await db.sql(
          `select has_function_privilege('anon', 'public.room_state(text)'::regprocedure, 'execute') as anon,
                  has_function_privilege('authenticated', 'public.room_state(text)'::regprocedure, 'execute') as auth,
                  has_function_privilege('service_role', 'public.room_state(text)'::regprocedure, 'execute') as service`,
        ),
      ).toEqual([{ anon: false, auth: true, service: false }]);
    });

    const badgesOf = async (uid: string) => (await db.sql<{ v: Record<string, unknown>[] }>(`select public.badges_of($1) as v`, [uid]))[0].v;
    const tierOf = async (uid: string) => (await badgesOf(uid)).find((b) => b.id === 'supporter')?.tier;

    it('badges_of gives the supporter entry its tier from the months: down on a revoke, kept after the lapse', async () => {
      const uid = await player('tiers');
      await db.sql(`select public.badge_grant($1, 'beta', null, null, null)`, [uid]);
      const g1 = await add(uid, '3m', 90, 3);
      expect(await tierOf(uid)).toBe(1);
      const g2 = await add(uid, '3m', 120, 4);
      expect(g2.supporter_months).toBe(7);
      expect(await tierOf(uid)).toBe(2);
      // Only the supporter entry carries a tier: the others keep their shape.
      const beta = (await badgesOf(uid)).find((b) => b.id === 'beta')!;
      expect(Object.keys(beta).sort()).toEqual(['at', 'backfill', 'boards', 'id']);
      const supporter = (await badgesOf(uid)).find((b) => b.id === 'supporter')!;
      expect(Object.keys(supporter).sort()).toEqual(['at', 'backfill', 'boards', 'id', 'tier']);
      // The profile page lists the same.
      expect((await page('tiers'))!.badges).toEqual(await badgesOf(uid));

      // A revoke that takes the months to 3 lowers the tier.
      await revoke(g2.grant_id, 'refund');
      expect(await tierOf(uid)).toBe(1);
      // Every grant revoked: the badge is kept, and shows the first tier.
      await revoke(g1.grant_id, 'refund');
      expect(await status(uid)).toEqual({ until: null, months: 0 });
      expect(await tierOf(uid)).toBe(1);

      // Lapsed with 7 months: still the second tier.
      const old = await player('lapsedtiers');
      await add(old, '12m', 30, 7);
      await lapse(old);
      expect(await tierOf(old)).toBe(2);
      for (const [months, tier] of [[6, 2], [23, 2], [24, 3], [120, 3]]) {
        await db.sql(`update public.profiles set supporter_months = $2 where id = $1`, [old, months]);
        expect(await tierOf(old), `${months} months`).toBe(tier);
      }
    });

    it('a board row carries the badge tier only when the badge it shows is supporter', async () => {
      const [fan, other, plain] = [await player('bfan'), await player('bother'), await player('bplain')];
      await add(fan, '12m', 360, 12);
      await add(other, '1m', 30, 1);
      await db.sql(`select public.badge_grant($1, 'beta', null, null, null)`, [other]);
      await runOn(fan, 300);
      await runOn(other, 200);
      await runOn(plain, 100);
      const badgePick = (uid: string, badge: string | null) => db.as(user(uid), (q) => q(`update public.profiles set badge = $2 where id = $1`, [uid, badge]));
      await badgePick(fan, 'supporter');
      await badgePick(other, 'beta');
      // plain picks supporter without holding it: no badge, no tier.
      await badgePick(plain, 'supporter');
      const rows = async () => {
        const page = await db.as(ANON, (q) => q<{ user_id: string; badge: string | null; badge_tier: number | null }>(`select user_id, badge, badge_tier from public.board_page('gridshot', 30000, null, 100, 0)`));
        const out = [];
        for (const r of page) {
          const [rank] = await db.as(ANON, (q) => q<{ badge: string | null; badge_tier: number | null }>(`select badge, badge_tier from public.board_rank('gridshot', 30000, null, $1)`, [r.user_id]));
          expect(rank).toEqual({ badge: r.badge, badge_tier: r.badge_tier });
          out.push([r.user_id, r.badge, r.badge_tier]);
        }
        return out;
      };
      expect(await rows()).toEqual([[fan, 'supporter', 2], [other, 'beta', null], [plain, null, null]]);
      // The tier follows the months, lapsed or not.
      await db.sql(`update public.profiles set supporter_months = 30 where id = $1`, [fan]);
      await lapse(fan);
      expect((await rows())[0]).toEqual([fan, 'supporter', 3]);
      await badgePick(other, 'supporter');
      expect((await rows())[1]).toEqual([other, 'supporter', 1]);
    });

    it('a banned supporter is still hidden', async () => {
      const uid = await player('hidden1');
      await add(uid, '1m', 30, 1);
      await pick(uid, 'sky');
      await db.sql(`update public.profiles set banned = true where id = $1`, [uid]);
      expect(await page('hidden1')).toBeNull();
    });

    it('board_page and board_rank keep the 13 columns in order, then name_colour and badge_tier', async () => {
      const uid = await player('cols');
      await runOn(uid, 100);
      const cols = ['rank', 'total', 'user_id', 'handle', 'avatar_url', 'country', 'run_id', 'score', 'accuracy', 'cm360', 'at', 'has_log', 'badge', 'name_colour', 'badge_tier'];
      const [p] = await db.as(ANON, (q) => q(`select * from public.board_page('gridshot', 30000, null, 100, 0)`));
      const [r] = await db.as(ANON, (q) => q(`select * from public.board_rank('gridshot', 30000, null, $1)`, [uid]));
      expect(Object.keys(p)).toEqual(cols);
      expect(Object.keys(r)).toEqual(cols);
    });

    it('profile_page, board_page and board_rank keep their definer, search_path and grants', async () => {
      expect(
        await db.sql(
          `select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config,
                  has_function_privilege('anon', p.oid, 'execute') as anon,
                  has_function_privilege('authenticated', p.oid, 'execute') as auth,
                  has_function_privilege('service_role', p.oid, 'execute') as service,
                  has_function_privilege('public', p.oid, 'execute') as everyone
           from pg_proc p where p.oid in ('public.profile_page(text)'::regprocedure,
             'public.board_page(text,integer,timestamptz,integer,integer)'::regprocedure,
             'public.board_rank(text,integer,timestamptz,uuid)'::regprocedure) order by 1`,
        ),
      ).toEqual(
        [
          'board_page(text,integer,timestamp with time zone,integer,integer)',
          'board_rank(text,integer,timestamp with time zone,uuid)',
          'profile_page(text)',
        ].map((fn) => ({ fn, definer: true, config: ['search_path=""'], anon: true, auth: true, service: true, everyone: false })),
      );
    });
  });

  it('sets a lock timeout, leaves the transaction to its runner and deletes nothing of storage', () => {
    const statements = MIGRATION.split('\n').filter((l) => l.trim() !== '' && !l.startsWith('--'));
    expect(statements[0]).toBe(`set lock_timeout = '5s';`);
    expect(statements[statements.length - 1]).toBe('reset lock_timeout;');
    expect(statements).not.toContain('begin;');
    expect(statements).not.toContain('commit;');
    // Supabase refuses SQL deletes on the storage tables: the banners bucket is inserted (or its
    // settings set) and storage.objects only read, by banner_lapsed_owners.
    const sql = statements.join('\n');
    expect(sql).not.toMatch(/delete\s+from\s+storage\./i);
    expect(sql).not.toMatch(/update\s+storage\./i);
    expect([...new Set([...sql.matchAll(/storage\.(\w+)/g)].map((m) => m[1]))].sort()).toEqual(['buckets', 'objects']);
  });
});
