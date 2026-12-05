import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AVATAR_BYTES_MAX } from '../../../account/avatarUpload';
import { fakeDeps } from '../../../account/fake/server';
import { emptyState, type FakeState } from '../../../account/fake/state';
import { webpOf } from '../../../account/testing';
import type { ServerDeps } from '../../../server/store';

let deps: ServerDeps | null = null;
vi.mock('../../../server/env', async (load) => ({ ...(await load<typeof import('../../../server/env')>()), serverDeps: async () => deps }));
const { DELETE, POST, runtime } = await import('./route');

const ME = '00000000-0000-4000-8000-000000000001';
const URL = 'http://localhost/api/avatar';
const DISCORD = 'https://cdn.discordapp.com/avatars/1/abc.png';
let state: FakeState;

beforeEach(async () => {
  state = emptyState();
  state.users.push({ id: ME, avatarUrl: DISCORD });
  state.profiles.push({
    id: ME,
    handle: 'me',
    avatarUrl: DISCORD,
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
/** A body streamed in chunks, with no Content-Length: a 256 × 256 WebP's header, then zeros. */
function stream(total: number, chunk = 16384): ReadableStream<Uint8Array> {
  let sent = 0;
  pulled = 0;
  return new ReadableStream({
    pull(c) {
      if (sent >= total) return c.close();
      const n = Math.min(chunk, total - sent);
      const part = new Uint8Array(n);
      if (sent === 0) part.set(webpOf(256, 256).subarray(0, Math.min(n, 30)));
      sent += n;
      pulled = sent;
      c.enqueue(part);
    },
  });
}

describe('/api/avatar', () => {
  it('runs on Node, and fails closed without the server keys', async () => {
    expect(runtime).toBe('nodejs');
    deps = null;
    for (const res of [await post(new Uint8Array(webpOf(256, 256))), await DELETE(new Request(URL, { method: 'DELETE' }))]) {
      expect([res.status, await res.json()]).toEqual([503, { error: 'unconfigured' }]);
    }
  });

  it('stores the bytes as the type they are, whatever the request says, and answers the URL', async () => {
    const res = await post(new Uint8Array(webpOf(256, 256)), { 'content-type': 'image/svg+xml' });
    expect(res.status).toBe(200);
    const { url } = await res.json();
    expect(url).toMatch(new RegExp(`/storage/v1/object/public/avatars/${ME}/avatar\\.webp\\?v=\\d+$`));
    expect(state.avatars[`${ME}/avatar.webp`].type).toBe('image/webp');
    expect(state.profiles[0].avatarUrl).toBe(url);
  });

  it('413 past 64 KiB: by its Content-Length unread, and by its bytes when it has none', async () => {
    const declared = await post(new Uint8Array(10), { 'content-length': String(AVATAR_BYTES_MAX + 1) });
    expect([declared.status, await declared.json()]).toEqual([413, { error: 'too_large' }]);
    const res = await post(stream(AVATAR_BYTES_MAX * 8), {}, { duplex: 'half' } as RequestInit);
    expect([res.status, await res.json()]).toEqual([413, { error: 'too_large' }]);
    // Reading stopped just past the limit, not at the end of the body.
    expect(pulled).toBeLessThan(AVATAR_BYTES_MAX * 2);
    expect(state.avatars).toEqual({});
    // Exactly the limit is read whole, then held to the image rule.
    const atLimit = await post(stream(AVATAR_BYTES_MAX), {}, { duplex: 'half' } as RequestInit);
    expect(atLimit.status).toBe(200);
  });

  it('401 without a player or with a token that is none, before any of the body is read', async () => {
    for (const authorization of [undefined, 'Bearer not-a-user', 'Basic x']) {
      const req = new Request(URL, { method: 'POST', body: stream(AVATAR_BYTES_MAX * 8), headers: authorization ? { authorization } : {}, duplex: 'half' } as RequestInit);
      await new Promise((r) => setTimeout(r, 0));
      const ahead = pulled;
      const res = await POST(req);
      expect([res.status, await res.json()]).toEqual([401, { error: 'unauthorised' }]);
      expect(pulled).toBe(ahead);
      expect(req.bodyUsed).toBe(false);
    }
    const del = await DELETE(new Request(URL, { method: 'DELETE' }));
    expect([del.status, await del.json()]).toEqual([401, { error: 'unauthorised' }]);
  });

  it('429 too_fast within 30 s; DELETE then removes it and answers the provider picture', async () => {
    expect((await post(new Uint8Array(webpOf(256, 256)))).status).toBe(200);
    const again = await post(new Uint8Array(webpOf(256, 256)));
    expect([again.status, await again.json()]).toEqual([429, { error: 'too_fast' }]);
    state = { ...state, skewMs: state.skewMs + 30_000 };
    const res = await DELETE(new Request(URL, { method: 'DELETE', headers: { authorization: `Bearer ${ME}` } }));
    expect([res.status, await res.json()]).toEqual([200, { url: DISCORD }]);
    expect(state.avatars).toEqual({});
    expect(state.profiles[0].avatarUrl).toBe(DISCORD);
  });
});
