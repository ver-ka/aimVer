// scripts/supporter.mts (supporter, supporter:grant, supporter:revoke) over a stubbed client:
// nothing here touches a project.

import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { grantSupporter, revokeSupporter, showSupporter } from '../../scripts/supporter.mts';

const ME = '11111111-1111-4111-8111-111111111111';
const GRANT = '22222222-2222-4222-8222-222222222222';

type Rpc = { fn: string; args: Record<string, unknown> };

function stub(opts: { profile?: Record<string, unknown> | null; grants?: unknown[]; rpc?: { data?: unknown; error?: { message: string } } } = {}) {
  const calls = { from: [] as string[], rpc: [] as Rpc[], order: [] as unknown[] };
  const profile = opts.profile === undefined ? { id: ME, supporter_until: '2027-01-01T00:00:00Z', supporter_months: 2 } : opts.profile;
  const db = {
    from(table: string) {
      calls.from.push(table);
      const q = {
        select: () => q,
        eq: () => q,
        order: (col: string, o: unknown) => {
          calls.order.push([col, o]);
          return q;
        },
        maybeSingle: async () => ({ data: profile, error: null }),
        then: (res: (v: unknown) => unknown) => res({ data: opts.grants ?? [], error: null }),
      };
      return q;
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.rpc.push({ fn, args });
      return opts.rpc?.error ? { data: null, error: opts.rpc.error } : { data: opts.rpc?.data ?? {}, error: null };
    },
  };
  return { db: db as unknown as SupabaseClient, calls };
}

describe('supporter script', () => {
  it('a bad handle is refused before any db call', async () => {
    const s = stub();
    for (const r of [await showSupporter(s.db, 'a b'), await grantSupporter(s.db, 'x', 30, 1)]) expect(r).toEqual({ ok: false, error: 'bad_handle' });
    expect(s.calls.from).toEqual([]);
    expect(s.calls.rpc).toEqual([]);
  });

  it('an unknown handle is no_player and nothing is granted', async () => {
    const s = stub({ profile: null });
    expect(await showSupporter(s.db, 'nobody')).toEqual({ ok: false, error: 'no_player' });
    expect(await grantSupporter(s.db, 'nobody', 30, 1)).toEqual({ ok: false, error: 'no_player' });
    expect(s.calls.rpc).toEqual([]);
  });

  it('bad days, months or note are bad_args with no db call', async () => {
    const s = stub();
    for (const [d, m, n] of [[0, 0, undefined], [-1, 1, undefined], [3651, 1, undefined], [1.5, 1, undefined], [30, 121, undefined], [30, -1, undefined], [30, 0.5, undefined], [30, 1, 'x'.repeat(201)]] as const) {
      expect(await grantSupporter(s.db, 'some_one', d, m, n)).toMatchObject({ ok: false, error: 'bad_args' });
    }
    expect(s.calls.from).toEqual([]);
    expect(s.calls.rpc).toEqual([]);
  });

  it('grant calls supporter_add with the comp pack and returns the new state', async () => {
    const s = stub({ rpc: { data: { grant_id: GRANT, supporter_until: '2027-02-01T00:00:00Z', supporter_months: 3 } } });
    expect(await grantSupporter(s.db, 'Some_One', 30, 1, 'thanks')).toEqual({ ok: true, until: '2027-02-01T00:00:00Z', months: 3 });
    expect(s.calls.rpc).toEqual([{ fn: 'supporter_add', args: { p_user: ME, p_pack: 'comp', p_days: 30, p_months: 1, p_note: 'thanks' } }]);
    await grantSupporter(s.db, 'some_one', 3650, 120);
    expect(s.calls.rpc[1].args).toMatchObject({ p_days: 3650, p_months: 120, p_note: null });
  });

  it('a failing rpc is failed with the detail', async () => {
    const s = stub({ rpc: { error: { message: 'boom' } } });
    expect(await grantSupporter(s.db, 'some_one', 30, 1)).toEqual({ ok: false, error: 'failed', detail: 'supporter_add: boom' });
  });

  it('revoke calls supporter_revoke with reason owner; a non-uuid is bad_args; an unknown grant is failed', async () => {
    const s = stub({ rpc: { data: { grant_id: GRANT, supporter_until: null, supporter_months: 0 } } });
    expect(await revokeSupporter(s.db, 'nope')).toMatchObject({ ok: false, error: 'bad_args' });
    expect(s.calls.rpc).toEqual([]);
    expect(await revokeSupporter(s.db, GRANT)).toEqual({ ok: true, until: null, months: 0 });
    expect(s.calls.rpc).toEqual([{ fn: 'supporter_revoke', args: { p_grant: GRANT, p_reason: 'owner' } }]);
    const f = stub({ rpc: { error: { message: 'no such grant' } } });
    expect(await revokeSupporter(f.db, GRANT)).toEqual({ ok: false, error: 'failed', detail: 'supporter_revoke: no such grant' });
  });

  it('show returns until, months and the grants, newest first', async () => {
    const grants = [{ id: GRANT, pack: 'comp', days: 30, months: 1, created_at: '2026-12-02T00:00:00Z' }];
    const s = stub({ grants });
    expect(await showSupporter(s.db, 'some_one')).toEqual({ ok: true, until: '2027-01-01T00:00:00Z', months: 2, grants });
    expect(s.calls.from).toEqual(['profiles', 'supporter_grants']);
    expect(s.calls.order).toEqual([['created_at', { ascending: false }]]);
  });
});
