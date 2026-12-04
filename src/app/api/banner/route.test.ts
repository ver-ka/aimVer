import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BANNER_BYTES_MAX } from '../../../account/bannerUpload';
import { fakeDeps } from '../../../account/fake/server';
import { emptyState, type FakeState } from '../../../account/fake/state';
import { pngOf } from '../../../account/testing';
import type { ServerDeps } from '../../../server/store';

let deps: ServerDeps | null = null;
vi.mock('../../../server/env', async (load) => ({ ...(await load<typeof import('../../../server/env')>()), serverDeps: async () => deps }));
const { DELETE, POST, runtime } = await import('./route');

const ME = '00000000-0000-4000-8000-000000000001';
const URL = 'http://localhost/api/banner';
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
    bannerChoice: null,
    createdAt: new Date().toISOString(),
    showSetup: true,
    showFinder: true,
    handleChangedAt: null,
    banned: false,
  });
  deps = await fakeDeps(
    () => state,
    (s) => void (state = s),
  );
});

const post = (body: BodyInit | null, headers: Record<string, string> = {}, init: RequestInit = {}) =>
  POST(new Request(URL, { method: 'POST', body, headers: { authorization: `Bearer ${ME}`, ...headers }, ...init }));

/** Bytes the last stream gave. */
let pulled = 0;
/** A body streamed in chunks, with no Content-Length. */
function stream(total: number, chunk = 65536): ReadableStream<Uint8Array> {
  let sent = 0;
  pulled = 0;
  return new ReadableStream({
    pull(c) {
      if (sent >= total) return c.close();
      const n = Math.min(chunk, total - sent);
      const part = new Uint8Array(n);
      // A PNG's signature, IHDR and the head of its IDAT: a header the rule reads.
      if (sent === 0) part.set(pngOf(10, 10).subarray(0, Math.min(n, 41)));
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
    for (const res of [await post(new Uint8Array(pngOf(10, 10))), await DELETE(new Request(URL, { method: 'DELETE' }))]) {
      expect([res.status, await res.json()]).toEqual([503, { error: 'unconfigured' }]);
    }
  });

  it('stores the bytes as the type they are, whatever the request says', async () => {
    const res = await post(new Uint8Array(pngOf(1500, 500)), { 'content-type': 'image/svg+xml' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ext: 'png' });
    expect(state.banners[`${ME}/banner.png`].type).toBe('image/png');
    expect(state.profiles[0].bannerStamp?.ext).toBe('png');
  });

  it('413 past 512 KiB: by its Content-Length unread, and by its bytes when it has none', async () => {
    const declared = await post(new Uint8Array(10), { 'content-length': String(BANNER_BYTES_MAX + 1) });
    expect([declared.status, await declared.json()]).toEqual([413, { error: 'too_large' }]);
    const res = await post(stream(BANNER_BYTES_MAX * 4), {}, { duplex: 'half' } as RequestInit);
    expect([res.status, await res.json()]).toEqual([413, { error: 'too_large' }]);
    // Reading stopped just past the limit, not at the end of the body.
    expect(pulled).toBeLessThan(BANNER_BYTES_MAX * 2);
    expect(state.banners).toEqual({});
    // Exactly the limit is read whole, then held to the image rule (a PNG header, then its data).
    const atLimit = await post(stream(BANNER_BYTES_MAX), {}, { duplex: 'half' } as RequestInit);
    expect([atLimit.status, (await atLimit.json()).ext]).toEqual([200, 'png']);
  });

  it('401 without a player or with a token that is none, before any of the body is read', async () => {
    for (const authorization of [undefined, 'Bearer not-a-user', 'Basic x']) {
      const req = new Request(URL, { method: 'POST', body: stream(BANNER_BYTES_MAX * 4), headers: authorization ? { authorization } : {}, duplex: 'half' } as RequestInit);
      // What the stream fills ahead on its own, before anyone reads it.
      await new Promise((r) => setTimeout(r, 0));
      const ahead = pulled;
      const res = await POST(req);
      expect([res.status, await res.json()]).toEqual([401, { error: 'unauthorised' }]);
      expect(pulled).toBe(ahead);
      expect(req.bodyUsed).toBe(false);
    }
  });

  it('429 too_fast for a second upload within 30 s', async () => {
    expect((await post(new Uint8Array(pngOf(10, 10)))).status).toBe(200);
    const res = await post(new Uint8Array(pngOf(20, 10)));
    expect([res.status, await res.json()]).toEqual([429, { error: 'too_fast' }]);
  });

  it('401 without a player; DELETE removes it', async () => {
    const anon = await POST(new Request(URL, { method: 'POST', body: new Uint8Array(pngOf(10, 10)) }));
    expect(anon.status).toBe(401);
    await post(new Uint8Array(pngOf(10, 10)));
    state = { ...state, skewMs: state.skewMs + 30_000 };
    const res = await DELETE(new Request(URL, { method: 'DELETE', headers: { authorization: `Bearer ${ME}` } }));
    expect([res.status, await res.json()]).toEqual([200, { removed: true }]);
    expect(state.banners).toEqual({});
    expect(state.profiles[0].bannerStamp).toBeNull();
  });
});
