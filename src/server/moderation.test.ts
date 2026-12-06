// scripts/banner.mts (npm run banner:hide / banner:unhide) and scripts/avatar.mts (avatar:hide /
// avatar:unhide) against a stubbed network: supabase-js builds the real requests as the service role,
// and a fake fetch answers them.

import { describe, expect, it } from 'vitest';
import { hideAvatar, unhideAvatar } from '../../scripts/avatar.mjs';
import { hideBanner, unhideBanner } from '../../scripts/banner.mjs';
import { footprintTable, footprints } from '../../scripts/footprints.mjs';
import { serviceClient } from './supabase';

const URL_ = 'https://test.supabase.co';
const SECRET = 'sb_secret_0123456789abcdefghijklmnop';
const ME = '11111111-1111-4111-8111-111111111111';

interface Sent { method: string; url: URL; headers: Headers; body: string | null }

function rig(answer: (s: Sent) => { status: number; body?: unknown }) {
  const sent: Sent[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const s = { method: req.method, url: new URL(req.url), headers: req.headers, body: req.method === 'GET' ? null : await req.text() };
    sent.push(s);
    const a = answer(s);
    return new Response(a.body === undefined ? null : JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
  };
  return { db: serviceClient(URL_, SECRET, fetchImpl), sent };
}

const ok = (s: Sent) => {
  if (s.method === 'GET') return { status: 200, body: { id: ME } };
  if (s.method === 'DELETE') return { status: 200, body: [] };
  return { status: 204 };
};

describe('banner:hide and banner:unhide', () => {
  it('hide sets the flag and clears the stamp in one update, then deletes all three names, as the service role', async () => {
    const { db, sent } = rig(ok);
    expect(await hideBanner(db, 'Some_One')).toEqual({ ok: true, userId: ME, removed: [`${ME}/banner.png`, `${ME}/banner.jpg`, `${ME}/banner.webp`] });
    expect(sent.map((s) => [s.method, s.url.pathname])).toEqual([
      ['GET', '/rest/v1/profiles'],
      ['PATCH', '/rest/v1/profiles'],
      ['DELETE', '/storage/v1/object/banners'],
    ]);
    expect(sent[0].url.searchParams.get('handle')).toBe('eq.some_one');
    expect([sent[1].url.searchParams.get('id'), JSON.parse(sent[1].body!)]).toEqual([`eq.${ME}`, { banner_hidden: true, banner_ext: null, banner_at: null }]);
    expect(JSON.parse(sent[2].body!)).toEqual({ prefixes: [`${ME}/banner.png`, `${ME}/banner.jpg`, `${ME}/banner.webp`] });
    for (const s of sent) expect(s.headers.get('apikey')).toBe(SECRET);
  });

  it('unhide clears the flag only', async () => {
    const { db, sent } = rig(ok);
    expect(await unhideBanner(db, 'some_one')).toEqual({ ok: true, userId: ME, removed: [] });
    expect(sent.map((s) => s.method)).toEqual(['GET', 'PATCH']);
    expect(JSON.parse(sent[1].body!)).toEqual({ banner_hidden: false });
  });

  it('a bad handle asks nothing; an unknown player is no_player; a failure says where, and a hidden flag stays set', async () => {
    const { db, sent } = rig(ok);
    for (const h of ['ab', '../x', 'a b c', '']) expect(await hideBanner(db, h)).toEqual({ ok: false, error: 'bad_handle' });
    expect(sent).toEqual([]);
    const none = rig((s) => (s.method === 'GET' ? { status: 200, body: null } : { status: 500 }));
    expect(await hideBanner(none.db, 'nobody')).toEqual({ ok: false, error: 'no_player' });
    expect(none.sent).toHaveLength(1);
    const storageDown = rig((s) => (s.method === 'DELETE' ? { status: 500, body: { statusCode: '500', error: 'internal', message: 'down' } } : ok(s)));
    expect(await hideBanner(storageDown.db, 'some_one')).toMatchObject({ ok: false, error: 'failed', detail: expect.stringMatching(/^storage: .*hidden; run again/) });
    const dbDown = rig((s) => (s.method === 'PATCH' ? { status: 500, body: { code: 'XX000', message: 'down' } } : ok(s)));
    expect(await hideBanner(dbDown.db, 'some_one')).toMatchObject({ ok: false, error: 'failed', detail: expect.stringMatching(/^profiles: /) });
    // The flag did not set: nothing was deleted either.
    expect(dbDown.sent.map((s) => s.method)).toEqual(['GET', 'PATCH']);
  });
});

describe('avatar:hide and avatar:unhide', () => {
  it('hide sets the flag and clears avatar_url in one update, then deletes both names, as the service role', async () => {
    const { db, sent } = rig(ok);
    expect(await hideAvatar(db, 'Some_One')).toEqual({ ok: true, userId: ME, removed: [`${ME}/avatar.webp`, `${ME}/avatar.jpg`] });
    expect(sent.map((s) => [s.method, s.url.pathname])).toEqual([
      ['GET', '/rest/v1/profiles'],
      ['PATCH', '/rest/v1/profiles'],
      ['DELETE', '/storage/v1/object/avatars'],
    ]);
    expect(sent[0].url.searchParams.get('handle')).toBe('eq.some_one');
    expect([sent[1].url.searchParams.get('id'), JSON.parse(sent[1].body!)]).toEqual([`eq.${ME}`, { avatar_hidden: true, avatar_url: null }]);
    expect(JSON.parse(sent[2].body!)).toEqual({ prefixes: [`${ME}/avatar.webp`, `${ME}/avatar.jpg`] });
    for (const s of sent) expect(s.headers.get('apikey')).toBe(SECRET);
  });

  it('unhide clears the flag only', async () => {
    const { db, sent } = rig(ok);
    expect(await unhideAvatar(db, 'some_one')).toEqual({ ok: true, userId: ME, removed: [] });
    expect(sent.map((s) => s.method)).toEqual(['GET', 'PATCH']);
    expect(JSON.parse(sent[1].body!)).toEqual({ avatar_hidden: false });
  });

  it('a bad handle asks nothing; an unknown player is no_player; a failure says where, and a hidden flag stays set', async () => {
    const { db, sent } = rig(ok);
    for (const h of ['ab', '../x', 'a b c', '']) {
      expect(await hideAvatar(db, h)).toEqual({ ok: false, error: 'bad_handle' });
      expect(await unhideAvatar(db, h)).toEqual({ ok: false, error: 'bad_handle' });
    }
    expect(sent).toEqual([]);
    const none = rig((s) => (s.method === 'GET' ? { status: 200, body: null } : { status: 500 }));
    expect(await hideAvatar(none.db, 'nobody')).toEqual({ ok: false, error: 'no_player' });
    expect(await unhideAvatar(none.db, 'nobody')).toEqual({ ok: false, error: 'no_player' });
    expect(none.sent).toHaveLength(2);
    const storageDown = rig((s) => (s.method === 'DELETE' ? { status: 500, body: { statusCode: '500', error: 'internal', message: 'down' } } : ok(s)));
    expect(await hideAvatar(storageDown.db, 'some_one')).toMatchObject({ ok: false, error: 'failed', detail: expect.stringMatching(/^storage: .*hidden; run again/) });
    const dbDown = rig((s) => (s.method === 'PATCH' ? { status: 500, body: { code: 'XX000', message: 'down' } } : ok(s)));
    expect(await hideAvatar(dbDown.db, 'some_one')).toMatchObject({ ok: false, error: 'failed', detail: expect.stringMatching(/^profiles: /) });
    expect(dbDown.sent.map((s) => s.method)).toEqual(['GET', 'PATCH']);
    expect(await unhideAvatar(dbDown.db, 'some_one')).toMatchObject({ ok: false, error: 'failed', detail: expect.stringMatching(/^profiles: /) });
    const readDown = rig((s) => (s.method === 'GET' ? { status: 500, body: { code: 'XX000', message: 'down' } } : ok(s)));
    expect(await hideAvatar(readDown.db, 'some_one')).toMatchObject({ ok: false, error: 'failed' });
    expect(readDown.sent.map((s) => s.method)).toEqual(['GET']);
  });
});

describe('footprints', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    user_id: ME,
    handle: 'some_one',
    created_at: '2026-12-01T00:00:00+00:00',
    quota_from: '2026-12-01T00:00:00+00:00',
    banned: false,
    runs: 5000,
    unverified: 4990,
    run_bytes: 16_777_216,
    docs: 12,
    doc_bytes: 524_288,
    ...over,
  });

  it('footprints asks client_footprints and footprintTable prints one line a player', async () => {
    const { db, sent } = rig(() => ({ status: 200, body: [row(), row({ handle: 'other', banned: true, runs: 3, unverified: 0, run_bytes: 1_572_864 })] }));
    const rows = await footprints(db, 20);
    expect([sent[0].method, sent[0].url.pathname, sent[0].body]).toEqual(['POST', '/rest/v1/rpc/client_footprints', '{"p_limit":20}']);
    expect(sent[0].headers.get('apikey')).toBe(SECRET);
    expect(rows[0]).toEqual({
      userId: ME,
      handle: 'some_one',
      createdAt: '2026-12-01T00:00:00+00:00',
      quotaFrom: '2026-12-01T00:00:00+00:00',
      banned: false,
      runs: 5000,
      unverified: 4990,
      runBytes: 16_777_216,
      docs: 12,
      docBytes: 524_288,
    });
    const lines = footprintTable(rows).split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('some_one');
    expect(lines[0]).toContain('16.0');
    expect(lines[0]).toContain('5000 (4990)');
    expect(lines[1]).toContain('1.5');
    expect(lines[1]).toContain('banned');
  });

  it('an error from the database throws', async () => {
    const { db } = rig(() => ({ status: 500, body: { code: 'XX000', message: 'down' } }));
    await expect(footprints(db, 5)).rejects.toThrow(/client_footprints: down/);
  });
});
