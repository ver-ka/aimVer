import { afterEach, describe, expect, it, vi } from 'vitest';
import { ADOPT_TIMEOUT_MS, adoptAvatar, convertLegacyAvatar, needsAdoption, providerPictureUrl } from './adoptAvatar';
import type { Backend, Res, SessionUser } from './backend';
import type { OwnProfile } from './profile';
import { pngOf } from './testing';

const PNG = pngOf(300, 300);
const DISCORD = 'https://cdn.discordapp.com/avatars/412345678901234567/ab12.png';
const DISCORD_NEW = 'https://cdn.discordapp.com/avatars/412345678901234567/cd34.png';
const STORED = 'https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/avatars/00000000-0000-4000-8000-000000000001/avatar.webp?v=1';

type Upload = Res<{ url: string }, 'invalid' | 'too_large' | 'too_fast'>;

/** A backend that records what is uploaded and removed, answering `upload` and `remove`. */
function stubBackend(upload: Upload = { ok: true, data: { url: STORED } }, session: SessionUser | null = null, remove: Res<null, 'too_fast'> = { ok: true, data: null }) {
  const uploaded: Blob[] = [];
  let removals = 0;
  const b: Pick<Backend, 'uploadAvatar' | 'removeAvatar' | 'session'> = {
    uploadAvatar: async (file) => {
      uploaded.push(file);
      return upload;
    },
    removeAvatar: async () => {
      removals++;
      return remove;
    },
    session: async () => session,
  };
  return { b, uploaded, removals: () => removals };
}

/** A fetch answering by URL: a status (with the PNG when 200), an error to throw, or `hang` for none ever. */
function stubFetch(answers: Record<string, number | Error | 'hang' | Response>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    void init;
    const a = answers[String(input)];
    if (a === undefined) throw new Error(`unexpected fetch ${String(input)}`);
    if (a === 'hang') return new Promise<Response>(() => {});
    if (a instanceof Error) throw a;
    if (a instanceof Response) return a;
    return new Response(a === 200 ? new Uint8Array(PNG) : 'no', { status: a, headers: { 'content-type': a === 200 ? 'image/png' : 'text/plain' } });
  });
}

const sized = (url: string) => providerPictureUrl(url)!;

function own(over: Partial<OwnProfile> = {}): OwnProfile {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    handle: 'me',
    avatarUrl: DISCORD,
    bio: '',
    country: null,
    socials: {},
    setup: null,
    finder: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    showSetup: true,
    showFinder: true,
    handleChangedAt: null,
    badgeChoice: null,
    avatarCustom: false,
    avatarHidden: false,
    supporterUntil: null,
    supporterMonths: 0,
    nameColourChoice: null,
    bannerSet: false,
    bannerUrl: null,
    bannerHidden: false,
    ...over,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('adoptAvatar', () => {
  it('providerPictureUrl sizes each host\'s picture for 256 px', () => {
    expect(providerPictureUrl('https://cdn.discordapp.com/avatars/1/a.png')).toBe('https://cdn.discordapp.com/avatars/1/a.png?size=256');
    expect(providerPictureUrl('https://lh3.googleusercontent.com/a/x=s96-c')).toBe('https://lh3.googleusercontent.com/a/x=s256-c');
    expect(providerPictureUrl('https://pbs.twimg.com/profile_images/1/a_normal.jpg')).toBe('https://pbs.twimg.com/profile_images/1/a_400x400.jpg');
    expect(providerPictureUrl('https://example.com/a.png')).toBeNull();
    // A size already asked for is replaced; a picture with none gets one.
    expect(providerPictureUrl('https://cdn.discordapp.com/avatars/1/a.png?size=64')).toBe('https://cdn.discordapp.com/avatars/1/a.png?size=256');
    expect(providerPictureUrl('https://lh3.googleusercontent.com/a/x')).toBe('https://lh3.googleusercontent.com/a/x=s256-c');
    expect(providerPictureUrl('https://pbs.twimg.com/profile_images/1/a_400x400.jpg')).toBe('https://pbs.twimg.com/profile_images/1/a_400x400.jpg');
    // An animated Discord picture (`a_` hash, `.gif`) as its still PNG: checkAvatar reads no GIF.
    expect(providerPictureUrl('https://cdn.discordapp.com/avatars/1/a_ab12.gif')).toBe('https://cdn.discordapp.com/avatars/1/a_ab12.png?size=256');
    expect(providerPictureUrl('https://cdn.discordapp.com/avatars/1/a_ab12.gif?size=64')).toBe('https://cdn.discordapp.com/avatars/1/a_ab12.png?size=256');
    // Only exactly the providers' hosts, over https, with no port or credentials; never a storage URL.
    for (const url of ['http://cdn.discordapp.com/a.png', 'https://cdn.discordapp.com:8443/a.png', 'https://u@cdn.discordapp.com/a.png', 'https://cdn.discordapp.com.evil.com/a.png', STORED, 'not a url']) {
      expect(providerPictureUrl(url), url).toBeNull();
    }
  });

  it('a picture that loads is uploaded and adopted', async () => {
    const { b, uploaded } = stubBackend();
    const f = stubFetch({ [sized(DISCORD)]: 200 });
    expect(await adoptAvatar(b, [DISCORD], f)).toBe('adopted');
    expect(uploaded).toHaveLength(1);
    expect(new Uint8Array(await uploaded[0].arrayBuffer())).toEqual(PNG);
    expect(f).toHaveBeenCalledTimes(1);
    expect(f).toHaveBeenCalledWith(sized(DISCORD), expect.objectContaining({ mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' }));
    expect(f.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('an animated Discord picture is copied through its PNG, never cleared', async () => {
    const gif = 'https://cdn.discordapp.com/avatars/412345678901234567/a_ab12.gif';
    const still = 'https://cdn.discordapp.com/avatars/412345678901234567/a_ab12.png?size=256';
    // The GIF itself is never asked for: were it, the stub would throw, and that would be `later`.
    const { b, uploaded } = stubBackend();
    const f = stubFetch({ [still]: 200 });
    expect(await adoptAvatar(b, [gif], f)).toBe('adopted');
    expect(f).toHaveBeenCalledWith(still, expect.anything());
    expect(uploaded).toHaveLength(1);
    expect(new Uint8Array(await uploaded[0].arrayBuffer())).toEqual(PNG);

    // A legacy profile holding one: copied, and the removal never called.
    const legacy = stubBackend();
    expect(await convertLegacyAvatar(legacy.b, own({ avatarUrl: gif }), stubFetch({ [still]: 200 }))).toBe('adopted');
    expect(legacy.uploaded).toHaveLength(1);
    expect(legacy.removals()).toBe(0);
  });

  it('a gone first source falls through to the next', async () => {
    const { b, uploaded } = stubBackend();
    const f = stubFetch({ [sized(DISCORD)]: 404, [sized(DISCORD_NEW)]: 200 });
    expect(await adoptAvatar(b, [DISCORD, DISCORD_NEW], f)).toBe('adopted');
    expect(f.mock.calls.map((c) => String(c[0]))).toEqual([sized(DISCORD), sized(DISCORD_NEW)]);
    expect(uploaded).toHaveLength(1);
    // A source that is none, or off the hosts, is passed over too.
    const again = stubBackend();
    expect(await adoptAvatar(again.b, [null, 'https://example.com/a.png', DISCORD_NEW], stubFetch({ [sized(DISCORD_NEW)]: 200 }))).toBe('adopted');
  });

  it('gone or unusable is none', async () => {
    // Every source answers 404 (403 and 410 too): gone.
    const gone = stubBackend();
    expect(await adoptAvatar(gone.b, [DISCORD, DISCORD_NEW], stubFetch({ [sized(DISCORD)]: 404, [sized(DISCORD_NEW)]: 410 }))).toBe('none');
    expect(await adoptAvatar(gone.b, [DISCORD], stubFetch({ [sized(DISCORD)]: 403 }))).toBe('none');
    expect(gone.uploaded).toHaveLength(0);
    // A page where the picture was (the upload's check refuses it): unusable.
    const page = stubBackend({ ok: false, error: 'invalid' });
    const html = new Response('<!doctype html><title>x</title>', { status: 200, headers: { 'content-type': 'text/html' } });
    expect(await adoptAvatar(page.b, [DISCORD], stubFetch({ [sized(DISCORD)]: html }))).toBe('none');
    expect(page.uploaded).toHaveLength(1);
    expect(await adoptAvatar(stubBackend({ ok: false, error: 'too_large' }).b, [DISCORD], stubFetch({ [sized(DISCORD)]: 200 }))).toBe('none');
    // Past AVATAR_ORIGINAL_BYTES_MAX by its declared length: unusable, and never uploaded.
    const big = stubBackend();
    const huge = new Response(new Uint8Array(PNG), { status: 200, headers: { 'content-length': String(9 * 1024 * 1024) } });
    expect(await adoptAvatar(big.b, [DISCORD], stubFetch({ [sized(DISCORD)]: huge }))).toBe('none');
    expect(big.uploaded).toHaveLength(0);
    // No source at all: none, with no fetch.
    const f = stubFetch({});
    expect(await adoptAvatar(stubBackend().b, [null], f)).toBe('none');
    expect(f).not.toHaveBeenCalled();
  });

  it('a blocked or hung fetch is later, never none', async () => {
    // Blocked by CORS, or offline: the fetch rejects.
    const blocked = stubBackend();
    expect(await adoptAvatar(blocked.b, [DISCORD, DISCORD_NEW], stubFetch({ [sized(DISCORD)]: new TypeError('Failed to fetch'), [sized(DISCORD_NEW)]: 200 }))).toBe('later');
    expect(blocked.uploaded).toHaveLength(0);
    // A server error, a rate limit or a request timeout.
    for (const status of [500, 503, 429, 408]) {
      expect(await adoptAvatar(stubBackend().b, [DISCORD], stubFetch({ [sized(DISCORD)]: status })), String(status)).toBe('later');
    }
    // A 429 after a gone source is later too: nothing is cleared while anything is unknown.
    expect(await adoptAvatar(stubBackend().b, [DISCORD, DISCORD_NEW], stubFetch({ [sized(DISCORD)]: 404, [sized(DISCORD_NEW)]: 429 }))).toBe('later');

    // No answer at all: given up at ADOPT_TIMEOUT_MS, and the request aborted.
    vi.useFakeTimers();
    const hung = stubFetch({ [sized(DISCORD)]: 'hang' });
    let result: string | null = null;
    const pending = adoptAvatar(stubBackend().b, [DISCORD], hung).then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(ADOPT_TIMEOUT_MS - 1);
    expect(result).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(result).toBe('later');
    expect(hung.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(ADOPT_TIMEOUT_MS).toBe(5000);
  });

  it('too fast or failed uploads are later, and convertLegacyAvatar removes nothing then', async () => {
    for (const error of ['too_fast', 'failed', 'offline'] as const) {
      const { b, removals } = stubBackend({ ok: false, error });
      expect(await adoptAvatar(b, [DISCORD], stubFetch({ [sized(DISCORD)]: 200 })), error).toBe('later');
      expect(await convertLegacyAvatar(b, own(), stubFetch({ [sized(DISCORD)]: 200 })), error).toBe('later');
      expect(removals(), error).toBe(0);
    }
    // A blocked fetch removes nothing either.
    const { b, removals } = stubBackend();
    expect(await convertLegacyAvatar(b, own(), stubFetch({ [sized(DISCORD)]: new TypeError('Failed to fetch') }))).toBe('later');
    expect(removals()).toBe(0);
  });

  it('convertLegacyAvatar copies from the stored URL, then the session\'s, and clears only on none', async () => {
    const session: SessionUser = { id: own().id, avatarUrl: DISCORD_NEW, provider: 'discord' };
    // The stored picture is gone (a new one was set at Discord): the session's is copied.
    const moved = stubBackend(undefined, session);
    const f = stubFetch({ [sized(DISCORD)]: 404, [sized(DISCORD_NEW)]: 200 });
    expect(await convertLegacyAvatar(moved.b, own(), f)).toBe('adopted');
    expect(f.mock.calls.map((c) => String(c[0]))).toEqual([sized(DISCORD), sized(DISCORD_NEW)]);
    expect(moved.uploaded).toHaveLength(1);
    expect(moved.removals()).toBe(0);
    // Both gone: cleared, once.
    const gone = stubBackend(undefined, session);
    expect(await convertLegacyAvatar(gone.b, own(), stubFetch({ [sized(DISCORD)]: 404, [sized(DISCORD_NEW)]: 404 }))).toBe('none');
    expect(gone.removals()).toBe(1);
    // A removal that does not go through (too fast, offline) is tried again on a later load.
    const slow = stubBackend(undefined, null, { ok: false, error: 'too_fast' });
    expect(await convertLegacyAvatar(slow.b, own(), stubFetch({ [sized(DISCORD)]: 404 }))).toBe('later');
    expect(slow.removals()).toBe(1);
  });

  it('needsAdoption: a provider URL that is not custom or hidden', () => {
    expect(needsAdoption(own())).toBe(true);
    expect(needsAdoption(own({ avatarUrl: STORED, avatarCustom: true }))).toBe(false);
    expect(needsAdoption(own({ avatarUrl: null }))).toBe(false);
    expect(needsAdoption(own({ avatarHidden: true }))).toBe(false);
  });
});
