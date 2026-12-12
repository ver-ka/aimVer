import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BANNER_BYTES_MAX } from '../../../account/bannerUpload';
import { fakeDeps } from '../../../account/fake/server';
import { emptyState, type FakeState } from '../../../account/fake/state';
import { jpegOf, webpOf } from '../../../account/testing';
import type { ServerDeps } from '../../../server/store';

let deps: ServerDeps | null = null;
vi.mock('../../../server/env', async (load) => ({ ...(await load<typeof import('../../../server/env')>()), serverDeps: async () => deps }));
const { DELETE, POST, runtime } = await import('./route');

const ME = '00000000-0000-4000-8000-000000000001';
const URL = 'http://localhost/api/banner';
const DAY_MS = 86_400_000;
let state: FakeState;

beforeEach(async () => {
  state = emptyState();
  state.users.push({ id: ME, avatarUrl: null });
  state.profiles.push({
    id: ME,
    handle: 'me',
    avatarUrl: null,
    bio: '',
    country: null,
    socials: {},
    setup: null,
    finder: null,
    createdAt: new Date().toISOString(),
    showSetup: true,
    showFinder: true,
    handleChangedAt: null,
    banned: false,
    supporterUntil: new Date(Date.now() + 30 * DAY_MS).toISOString(),
    supporterMonths: 1,
  });
  deps = await fakeDeps(
    () => state,
    (s) => void (state = s),
  );
});

const post = (body: BodyInit | null, headers: Record<string, string> = {}, init: RequestInit = {}) =>
  POST(new Request(URL, { method: 'POST', body, headers: { authorization: `Bearer ${ME}`, ...headers }, ...init }));
const lapse = () => void (state = { ...state, profiles: state.profiles.map((p) => ({ ...p, supporterUntil: new Date(Date.now() - DAY_MS).toISOString() })) });

/** Bytes the last stream gave. */
let pulled = 0;
/** A body streamed in chunks, with no Content-Length: a 1500 × 500 WebP's header, then zeros. */
function stream(total: number, chunk = 65536): ReadableStream<Uint8Array> {
  let sent = 0;
  pulled = 0;
  return new ReadableStream({
    pull(c) {
      if (sent >= total) return c.close();
      const n = Math.min(chunk, total - sent);
      const part = new Uint8Array(n);
      if (sent === 0) part.set(webpOf(1500, 500).subarray(0, Math.min(n, 30)));
      sent += n;
      pulled = sent;
      c.enqueue(part);
    },
  });
}

describe('/api/banner', () => {
  it('runs on Node, and fails closed without the server keys', async () => {
    expect(runtime).toBe('nodejs');
    deps = null;
    for (const res of [await post(new Uint8Array(webpOf(10, 10))), await DELETE(new Request(URL, { method: 'DELETE' }))]) {
      expect([res.status, await res.json()]).toEqual([503, { error: 'unconfigured' }]);
    }
  });

  it('a supporter\'s 1500 × 500 WebP is stored as image/webp, whatever the request says its type is', async () => {
    const res = await post(new Uint8Array(webpOf(1500, 500)), { 'content-type': 'image/svg+xml' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(typeof body.v).toBe('number');
    expect(body.ext).toBe('webp');
    expect(state.banners[`${ME}/banner.webp`].type).toBe('image/webp');
    expect(state.profiles[0].bannerAt).toBe(body.v);
  });

  it('a JPEG is accepted and stored as image/jpeg at banner.jpg, its type from its bytes, not the request\'s header', async () => {
    const res = await post(new Uint8Array(jpegOf(1500, 500)), { 'content-type': 'image/webp' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ext).toBe('jpg');
    expect(Object.keys(state.banners)).toEqual([`${ME}/banner.jpg`]);
    expect(state.banners[`${ME}/banner.jpg`].type).toBe('image/jpeg');
    expect([state.profiles[0].bannerAt, state.profiles[0].bannerExt]).toEqual([body.v, 'jpg']);
  });

  it('403 not_supporter for a non-supporter, before any of the body is read (Review Focus 4)', async () => {
    lapse();
    const req = new Request(URL, { method: 'POST', body: stream(BANNER_BYTES_MAX * 4), headers: { authorization: `Bearer ${ME}` }, duplex: 'half' } as RequestInit);
    await new Promise((r) => setTimeout(r, 0));
    const ahead = pulled;
    const res = await POST(req);
    expect([res.status, await res.json()]).toEqual([403, { error: 'not_supporter' }]);
    expect(pulled).toBe(ahead);
    expect(req.bodyUsed).toBe(false);
    expect(state.banners).toEqual({});
    // Never a supporter: the same.
    state = { ...state, profiles: state.profiles.map((p) => ({ ...p, supporterUntil: null })) };
    const never = await post(new Uint8Array(webpOf(10, 10)));
    expect([never.status, await never.json()]).toEqual([403, { error: 'not_supporter' }]);
  });

  it('403 refused for a banned player or a hidden banner, before the body is read', async () => {
    for (const over of [{ banned: true }, { bannerHidden: true }]) {
      state = { ...state, profiles: state.profiles.map((p) => ({ ...p, banned: false, bannerHidden: false, ...over })) };
      const req = new Request(URL, { method: 'POST', body: stream(BANNER_BYTES_MAX), headers: { authorization: `Bearer ${ME}` }, duplex: 'half' } as RequestInit);
      const res = await POST(req);
      expect([res.status, await res.json()]).toEqual([403, { error: 'refused' }]);
      expect(req.bodyUsed).toBe(false);
    }
  });

  it('413 past 512 KiB: by its Content-Length unread, and by its bytes when it has none', async () => {
    const declared = await post(new Uint8Array(10), { 'content-length': String(BANNER_BYTES_MAX + 1) });
    expect([declared.status, await declared.json()]).toEqual([413, { error: 'too_large' }]);
    const res = await post(stream(BANNER_BYTES_MAX * 4), {}, { duplex: 'half' } as RequestInit);
    expect([res.status, await res.json()]).toEqual([413, { error: 'too_large' }]);
    expect(pulled).toBeLessThan(BANNER_BYTES_MAX * 2);
    expect(state.banners).toEqual({});
    // Exactly the limit is read whole, then held to the image rule.
    const atLimit = await post(stream(BANNER_BYTES_MAX), {}, { duplex: 'half' } as RequestInit);
    expect(atLimit.status).toBe(200);
  });

  it('401 without a player or with a token that is none, before any of the body is read', async () => {
    for (const authorization of [undefined, 'Bearer not-a-user', 'Basic x']) {
      const req = new Request(URL, { method: 'POST', body: stream(BANNER_BYTES_MAX * 4), headers: authorization ? { authorization } : {}, duplex: 'half' } as RequestInit);
      await new Promise((r) => setTimeout(r, 0));
      const ahead = pulled;
      const res = await POST(req);
      expect([res.status, await res.json()]).toEqual([401, { error: 'unauthorised' }]);
      expect(pulled).toBe(ahead);
      expect(req.bodyUsed).toBe(false);
    }
  });

  it('429 too_fast for a second upload within 30 s', async () => {
    expect((await post(new Uint8Array(webpOf(10, 10)))).status).toBe(200);
    const res = await post(new Uint8Array(webpOf(20, 10)));
    expect([res.status, await res.json()]).toEqual([429, { error: 'too_fast' }]);
  });

  it('DELETE removes it, a JPEG too, for a lapsed supporter too', async () => {
    await post(new Uint8Array(jpegOf(10, 10)));
    state = { ...state, skewMs: state.skewMs + 30_000 };
    lapse();
    const res = await DELETE(new Request(URL, { method: 'DELETE', headers: { authorization: `Bearer ${ME}` } }));
    expect([res.status, await res.json()]).toEqual([200, { removed: true }]);
    expect(state.banners).toEqual({});
    expect(state.profiles[0].bannerAt).toBeNull();
  });
});
