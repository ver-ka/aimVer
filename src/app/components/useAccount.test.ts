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
vi.mock('../../account/client', () => ({ loadBackend: () => Promise.resolve(backend) }));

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
