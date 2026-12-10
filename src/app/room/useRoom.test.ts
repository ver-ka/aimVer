import { describe, expect, it } from 'vitest';
import type { SessionUser } from '../../account/backend';
import type { OwnProfile } from '../../account/profile';
import { roomPlayerOf } from './useRoom';

const user: SessionUser = { id: 'u1', avatarUrl: null, provider: 'discord' };

describe('roomPlayerOf', () => {
  it('only a signed-in player with a handle (or whose profile could not be read) reads the room; no handle stays idle', () => {
    expect(roomPlayerOf({ state: 'in', user, profile: {} as OwnProfile })).toBe('u1');
    expect(roomPlayerOf({ state: 'offline', user })).toBe('u1');
    expect(roomPlayerOf({ state: 'claim', user })).toBeNull();
    expect(roomPlayerOf({ state: 'out' })).toBeNull();
    expect(roomPlayerOf({ state: 'off' })).toBeNull();
    expect(roomPlayerOf({ state: 'loading' })).toBeNull();
  });
});
