// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { SESSION_HINT_KEY } from '../../account/sessionHint';

const user = { id: 'u1', avatarUrl: null };
let session: typeof user | null = user;
const backend = {
  session: vi.fn(() => Promise.resolve(session)),
  // The profile read hangs: it never answers.
  ownProfile: vi.fn(() => new Promise(() => {})),
  onSession: vi.fn(() => () => {}),
};
const held = { maybe: true };
const loads = vi.fn(() => Promise.resolve(backend));
vi.mock('../../account/client', () => ({ loadBackend: loads, sessionMaybeHeld: () => held.maybe, AUTH_STORAGE_KEY: 'aimver.supabase.auth' }));
// The copy of a provider's picture, answering as each test sets; needsAdoption is the real one.
const convert = vi.fn(() => Promise.resolve<'adopted' | 'none' | 'later'>('later'));
vi.mock('../../account/adoptAvatar', async (load) => ({ ...(await load<typeof import('../../account/adoptAvatar')>()), convertLegacyAvatar: convert }));

const { getAccount, getSessionKnown, onSessionKnown, refreshAccount } = await import('./useAccount');

describe('the session, known before the profile', () => {
  it('is published as soon as the session is read, with the hint, while the profile read hangs', async () => {
    expect(getSessionKnown()).toBeUndefined();
    const seen = vi.fn();
    onSessionKnown(seen);
    await vi.waitFor(() => expect(getSessionKnown()).toEqual(user));
    expect(seen).toHaveBeenCalled();
    expect(backend.ownProfile).toHaveBeenCalled();
    expect(getAccount()).toEqual({ state: 'loading' });
    expect(localStorage.getItem(SESSION_HINT_KEY)).toBe('1');
    expect(document.documentElement.hasAttribute('data-session')).toBe(true);
  });

  it('signed out: null, and the hint cleared', async () => {
    session = null;
    await refreshAccount();
    expect(getSessionKnown()).toBeNull();
    expect(getAccount()).toEqual({ state: 'out' });
    expect(localStorage.getItem(SESSION_HINT_KEY)).toBeNull();
    expect(document.documentElement.hasAttribute('data-session')).toBe(false);
  });
});

describe('a profile out of reach', () => {
  it('is read again at 5 s, 30 s, 2 min and then every 2 min, and when the page becomes visible, until it answers', async () => {
    vi.useFakeTimers();
    try {
      const { RETRY_MS } = await import('./useAccount');
      expect(RETRY_MS).toEqual([5_000, 30_000, 120_000]);
      session = user;
      backend.ownProfile.mockImplementation(() => Promise.resolve({ ok: false, error: 'offline' }));
      await refreshAccount();
      expect(getAccount()).toEqual({ state: 'offline', user });
      const reads = () => backend.ownProfile.mock.calls.length;
      const before = reads();
      for (const [ms, n] of [[4_999, 0], [1, 1], [30_000, 2], [120_000, 3], [120_000, 4]] as const) {
        await vi.advanceTimersByTimeAsync(ms);
        expect(reads() - before).toBe(n);
      }
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
      expect(reads() - before).toBe(5);

      // It answers: in, and no further reads are scheduled.
      backend.ownProfile.mockImplementation(() => Promise.resolve({ ok: true, data: { id: 'u1', handle: 'me', avatarUrl: null, avatarCustom: false, avatarHidden: false } }));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(getAccount()).toMatchObject({ state: 'in' });
      const settled = reads();
      await vi.advanceTimersByTimeAsync(600_000);
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
      expect(reads()).toBe(settled);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('no session stored', () => {
  it('reads as signed out without loading the backend, and loads it once a session may be held', async () => {
    held.maybe = false;
    loads.mockClear();
    await refreshAccount();
    expect(getAccount()).toEqual({ state: 'out' });
    expect(getSessionKnown()).toBeNull();
    expect(loads).not.toHaveBeenCalled();
    held.maybe = true;
    session = null;
    await refreshAccount();
    expect(loads).toHaveBeenCalled();
  });
});

describe('a profile still holding a provider\'s picture', () => {
  const legacy = (id: string) => ({ id, handle: 'me', avatarUrl: 'https://cdn.discordapp.com/avatars/1/a.png', avatarCustom: false, avatarHidden: false });

  it('is copied once a page load for each player, and read again unless the copy is for later', async () => {
    held.maybe = true;
    session = user;
    backend.ownProfile.mockImplementation(() => Promise.resolve({ ok: true, data: legacy('u1') }));
    convert.mockClear();
    convert.mockImplementation(() => Promise.resolve('later'));
    const reads = () => backend.ownProfile.mock.calls.length;
    await refreshAccount();
    expect(getAccount()).toMatchObject({ state: 'in', profile: legacy('u1') });
    await vi.waitFor(() => expect(convert).toHaveBeenCalledTimes(1));
    expect(convert).toHaveBeenCalledWith(backend, legacy('u1'));
    // `later`: no read again; and not tried again this page load.
    const before = reads();
    await refreshAccount();
    await new Promise((r) => setTimeout(r, 0));
    expect(convert).toHaveBeenCalledTimes(1);
    expect(reads()).toBe(before + 1);

    // Another player on the same page load: theirs, once; copied, so the account is read again.
    session = { id: 'u2', avatarUrl: null };
    backend.ownProfile.mockImplementation(() => Promise.resolve({ ok: true, data: legacy('u2') }));
    convert.mockImplementation(() => Promise.resolve('adopted'));
    const start = reads();
    await refreshAccount();
    await vi.waitFor(() => expect(convert).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(reads()).toBe(start + 2));
    expect(convert).toHaveBeenCalledTimes(2);
  });

  it('is not copied when the picture is the player\'s own, hidden, or none', async () => {
    held.maybe = true;
    convert.mockClear();
    for (const [i, over] of [{ avatarCustom: true }, { avatarHidden: true }, { avatarUrl: null }].entries()) {
      session = { id: `p${i}`, avatarUrl: null };
      backend.ownProfile.mockImplementation(() => Promise.resolve({ ok: true, data: { ...legacy(`p${i}`), ...over } }));
      await refreshAccount();
      expect(getAccount()).toMatchObject({ state: 'in' });
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(convert).not.toHaveBeenCalled();
  });
});
