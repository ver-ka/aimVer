// 20261204000024_supporter.sql: the supporter grant ledger, the two cached profile columns that
// private.supporter_recompute derives from it, the owner's supporter_add / supporter_revoke and the
// supporter badge. The stacking is held to the TypeScript's through the shared cases.

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SUPPORTER_CASES } from '../../src/account/supporterCases';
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

  it('sets a lock timeout, leaves the transaction to its runner and runs no storage statement', () => {
    const statements = MIGRATION.split('\n').filter((l) => l.trim() !== '' && !l.startsWith('--'));
    expect(statements[0]).toBe(`set lock_timeout = '5s';`);
    expect(statements[statements.length - 1]).toBe('reset lock_timeout;');
    expect(statements).not.toContain('begin;');
    expect(statements).not.toContain('commit;');
    expect(statements.join('\n')).not.toMatch(/storage\./);
  });
});
