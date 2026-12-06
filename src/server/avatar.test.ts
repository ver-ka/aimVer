import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AVATAR_BYTES_MAX, isStorageAvatar, storageAvatarUrl } from '../account/avatarUpload';
import { fakeDeps, FakeServerStore } from '../account/fake/server';
import { emptyState, FAKE_STORAGE_ORIGIN, type FakeState } from '../account/fake/state';
import { apngOf, jpegOf, pngOf, webpOf, webpXOf } from '../account/testing';
import { AVATAR_DAY_MAX, AVATAR_GAP_MS, avatarUser, handleAvatar, handleAvatarAs, handleAvatarDelete } from './avatar';
import type { ServerDeps } from './store';

const ME = '00000000-0000-4000-8000-000000000001';
const NOW = Date.parse('2026-12-04T12:00:00.000Z');
const DISCORD = 'https://cdn.discordapp.com/avatars/1/abc.png';

describe('handleAvatar, handleAvatarAs and handleAvatarDelete', () => {
  let state: FakeState;
  let deps: ServerDeps;
  const me = () => state.profiles.find((p) => p.id === ME)!;
  const stored = () => Object.keys(state.avatars).sort();
  /** Moves the fake's clock (which the slot is kept on) past the slot. */
  const wait = (ms = AVATAR_GAP_MS) => void (state = { ...state, skewMs: state.skewMs + ms });
  const url = (ext: 'webp' | 'jpg', v: number) => storageAvatarUrl(FAKE_STORAGE_ORIGIN, ME, ext, v);

  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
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
      createdAt: new Date(NOW).toISOString(),
      showSetup: true,
      showFinder: true,
      handleChangedAt: null,
      banned: false,
    });
    const base = await fakeDeps(
      () => state,
      (s) => void (state = s),
    );
    deps = { ...base, now: () => NOW };
  });

  it('stores the picture at the player\'s name for its sniffed type, removes the other, and points avatar_url at it with ?v= now', async () => {
    const webp = webpOf(256, 256);
    expect(await handleAvatar(deps, ME, webp)).toEqual({ status: 200, body: { url: url('webp', NOW) } });
    expect(stored()).toEqual([`${ME}/avatar.webp`]);
    expect(state.avatars[`${ME}/avatar.webp`].type).toBe('image/webp');
    expect(Buffer.from(state.avatars[`${ME}/avatar.webp`].data, 'base64')).toEqual(Buffer.from(webp));
    expect(me().avatarUrl).toBe(deps.store.avatarPublicUrl(`${ME}/avatar.webp`, NOW));
    expect(isStorageAvatar(me().avatarUrl!, FAKE_STORAGE_ORIGIN)).toBe(true);

    // A JPEG (a browser that writes no WebP) replaces it: one file a player.
    wait();
    deps = { ...deps, now: () => NOW + 5000 };
    expect(await handleAvatar(deps, ME, jpegOf(256, 256))).toEqual({ status: 200, body: { url: url('jpg', NOW + 5000) } });
    expect(stored()).toEqual([`${ME}/avatar.jpg`]);
    expect(state.avatars[`${ME}/avatar.jpg`].type).toBe('image/jpeg');
    expect(me().avatarUrl).toBe(url('jpg', NOW + 5000));
  });

  it('401 without a player, before anything is read or claimed', async () => {
    const profileOf = vi.spyOn(deps.store, 'profileOf');
    const claim = vi.spyOn(deps.store, 'claimAvatar');
    for (const token of [null, 'nobody']) {
      expect(await handleAvatar(deps, token, webpOf(256, 256))).toEqual({ status: 401, body: { error: 'unauthorised' } });
      expect(await handleAvatarDelete(deps, token)).toEqual({ status: 401, body: { error: 'unauthorised' } });
    }
    expect(await avatarUser(deps, null)).toBeNull();
    expect(await avatarUser(deps, ME)).toBe(ME);
    expect(profileOf).not.toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
    expect(stored()).toEqual([]);
    expect(me().avatarUrl).toBe(DISCORD);
  });

  it('403 for no handle, a banned player and a hidden avatar, before the image is read or a slot taken', async () => {
    const webp = webpOf(256, 256);
    const base = me();
    for (const over of [{ banned: true }, { avatarHidden: true }]) {
      state.profiles = [{ ...base, ...over }];
      expect(await handleAvatarAs(deps, ME, webp)).toEqual({ status: 403, body: { error: 'refused' } });
      expect(me().avatarBusyUntil).toBeUndefined();
    }
    state.profiles = [];
    expect(await handleAvatarAs(deps, ME, new Uint8Array(0))).toEqual({ status: 403, body: { error: 'refused' } });
    expect(stored()).toEqual([]);
  });

  it('refuses what the rule refuses: 413 past 64 KiB, 400 invalid; a refused upload takes no slot', async () => {
    expect(await handleAvatarAs(deps, ME, webpOf(256, 256, AVATAR_BYTES_MAX + 1))).toEqual({ status: 413, body: { error: 'too_large' } });
    for (const b of [pngOf(256, 256), webpOf(512, 512), jpegOf(255, 256), webpXOf(256, 256, true), apngOf(256, 256), new Uint8Array([0x3c, 0x73, 0x76, 0x67]), new Uint8Array(0)]) {
      expect(await handleAvatarAs(deps, ME, b)).toEqual({ status: 400, body: { error: 'invalid' } });
    }
    expect(stored()).toEqual([]);
    expect(me().avatarUrl).toBe(DISCORD);
    expect(me().avatarBusyUntil).toBeUndefined();
    expect((await handleAvatarAs(deps, ME, webpOf(256, 256))).status).toBe(200);
  });

  it('a write that fails answers 500 and leaves avatar_url and the file as they were; a failed removal of the other file still answers the new URL', async () => {
    class Failing extends FakeServerStore {
      fail: 'put' | 'remove' | 'throw' | 'none' = 'put';
      override async putAvatar(path: string, b: Uint8Array, type: string) {
        return this.fail === 'put' ? false : super.putAvatar(path, b, type);
      }
      override async removeAvatars(paths: readonly string[]) {
        if (this.fail === 'throw') throw new Error('storage down');
        return this.fail === 'remove' ? [] : super.removeAvatars(paths);
      }
    }
    const store = new Failing(
      () => state,
      (s) => void (state = s),
    );
    const failing = { ...deps, store };
    expect(await handleAvatarAs(failing, ME, webpOf(256, 256))).toEqual({ status: 500, body: { error: 'failed' } });
    expect(me().avatarUrl).toBe(DISCORD);
    expect(stored()).toEqual([]);
    // The new file is written and avatar_url moved to it before the other extension goes: when that
    // removal fails the upload has still taken, and the cleanup removes the file no avatar_url names.
    store.fail = 'none';
    wait();
    expect((await handleAvatarAs(failing, ME, webpOf(256, 256))).status).toBe(200);
    store.fail = 'remove';
    wait();
    failing.now = () => NOW + 5000;
    expect(await handleAvatarAs(failing, ME, jpegOf(256, 256))).toEqual({ status: 200, body: { url: url('jpg', NOW + 5000) } });
    expect(me().avatarUrl).toBe(url('jpg', NOW + 5000));
    expect(stored()).toEqual([`${ME}/avatar.jpg`, `${ME}/avatar.webp`]);
    // and when the removal throws
    store.fail = 'throw';
    wait();
    failing.now = () => NOW + 10_000;
    expect(await handleAvatarAs(failing, ME, webpOf(256, 256))).toEqual({ status: 200, body: { url: url('webp', NOW + 10_000) } });
    expect(me().avatarUrl).toBe(url('webp', NOW + 10_000));
    store.fail = 'remove';
    // A removal: avatar_url goes back to the provider's first, so the custom one shows no more even then.
    wait();
    expect(await handleAvatarDelete(failing, ME)).toEqual({ status: 500, body: { error: 'failed' } });
    expect(me().avatarUrl).toBe(DISCORD);
  });

  it('a change of extension keeps the old file until avatar_url has moved off it', async () => {
    expect((await handleAvatarAs(deps, ME, webpOf(256, 256))).status).toBe(200);
    const before = me().avatarUrl;
    // A transient database error while setting the URL (the route answers 500): the profile still names
    // the old file, and the old file is still there.
    wait();
    deps.store.setAvatarUrl = async () => {
      throw new Error('database down');
    };
    await expect(handleAvatarAs(deps, ME, jpegOf(256, 256))).rejects.toThrow('database down');
    expect(me().avatarUrl).toBe(before);
    expect(stored()).toContain(`${ME}/avatar.webp`);
  });

  it('a player gone before avatar_url is set answers 401', async () => {
    deps.store.setAvatarUrl = async () => false;
    expect(await handleAvatarAs(deps, ME, webpOf(256, 256))).toEqual({ status: 401, body: { error: 'unauthorised' } });
  });

  it('delete removes both files and puts back the provider\'s picture from the auth user, answering it', async () => {
    await handleAvatar(deps, ME, webpOf(256, 256));
    state.avatars[`${ME}/avatar.jpg`] = { type: 'image/jpeg', data: 'AA==', at: NOW };
    // The provider picture is the auth user's, not whatever the profile held before.
    state.users = [{ id: ME, avatarUrl: 'https://pbs.twimg.com/profile_images/1/me_400x400.jpg' }];
    wait();
    expect(await handleAvatarDelete(deps, ME)).toEqual({ status: 200, body: { url: 'https://pbs.twimg.com/profile_images/1/me_400x400.jpg' } });
    expect(stored()).toEqual([]);
    expect(me().avatarUrl).toBe('https://pbs.twimg.com/profile_images/1/me_400x400.jpg');
    // No provider picture: none.
    state.users = [{ id: ME, avatarUrl: null }];
    wait();
    expect(await handleAvatarDelete(deps, ME)).toEqual({ status: 200, body: { url: null } });
    expect(me().avatarUrl).toBeNull();
  });

  it('delete never takes a storage URL or another host from the auth user\'s metadata, which the player may write', async () => {
    for (const forged of [
      // Their own id on another project's storage: the database's check alone would let it through.
      `https://zzzzzzzzzzzzzzzzzzzz.supabase.co/storage/v1/object/public/avatars/${ME}/avatar.webp?v=1`,
      `https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/avatars/${ME}/x.webp`,
      // Even this project's own storage URL: only an upload the server checked may point there.
      url('webp', NOW),
      'https://evil.example/me.png',
      'https://cdn.discordapp.com.evil.example/me.png',
      'http://cdn.discordapp.com/avatars/1/abc.png',
      'javascript:alert(1)',
    ]) {
      state.users = [{ id: ME, avatarUrl: forged }];
      state.profiles = [{ ...me(), avatarUrl: DISCORD }];
      wait();
      expect(await handleAvatarDelete(deps, ME), forged).toEqual({ status: 200, body: { url: null } });
      expect(me().avatarUrl, forged).toBeNull();
    }
  });

  it('delete for a player with no profile answers no picture at once: no auth read, storage call or write, so it needs no slot', async () => {
    state.profiles = [];
    state.avatars[`${ME}/avatar.webp`] = { type: 'image/webp', data: 'AA==', at: NOW };
    const provider = vi.spyOn(deps.store, 'providerAvatar');
    const remove = vi.spyOn(deps.store, 'removeAvatars');
    const set = vi.spyOn(deps.store, 'setAvatarUrl');
    for (let i = 0; i < 3; i++) expect(await handleAvatarDelete(deps, ME)).toEqual({ status: 200, body: { url: null } });
    expect(provider).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
    // a file no profile names: the cleanup's to remove
    expect(stored()).toEqual([`${ME}/avatar.webp`]);
  });

  it(`rate limit: one upload every ${AVATAR_GAP_MS / 1000} s; a removal holds the slot too, so the two never overlap`, async () => {
    expect((await handleAvatar(deps, ME, webpOf(256, 256))).status).toBe(200);
    expect(await handleAvatar(deps, ME, jpegOf(256, 256))).toEqual({ status: 429, body: { error: 'too_fast' } });
    expect(await handleAvatarDelete(deps, ME)).toEqual({ status: 429, body: { error: 'too_fast' } });
    expect(stored()).toEqual([`${ME}/avatar.webp`]);
    wait(AVATAR_GAP_MS - 1);
    expect((await handleAvatar(deps, ME, jpegOf(256, 256))).status).toBe(429);
    wait(1);
    expect((await handleAvatarDelete(deps, ME)).status).toBe(200);
    expect((await handleAvatar(deps, ME, jpegOf(256, 256))).status).toBe(429);
    wait();
    expect((await handleAvatar(deps, ME, jpegOf(256, 256))).status).toBe(200);
  });

  it(`rate limit: ${AVATAR_DAY_MAX} uploads a UTC day; removals neither count nor reset it; the next day starts over`, async () => {
    const midnight = Date.parse('2026-12-05T00:00:00.000Z');
    state = { ...state, skewMs: midnight - Date.now() + 1000 };
    for (let i = 0; i < AVATAR_DAY_MAX; i++) {
      expect((await handleAvatar(deps, ME, webpOf(256, 256))).status, `upload ${i + 1}`).toBe(200);
      wait();
      if (i === 5) {
        expect((await handleAvatarDelete(deps, ME)).status).toBe(200);
        wait();
      }
    }
    expect(me().avatarDayCount).toBe(AVATAR_DAY_MAX);
    expect(await handleAvatar(deps, ME, webpOf(256, 256))).toEqual({ status: 429, body: { error: 'too_fast' } });
    expect((await handleAvatarDelete(deps, ME)).status).toBe(200);
    wait();
    expect((await handleAvatar(deps, ME, webpOf(256, 256))).status).toBe(429);
    expect(me().avatarDayCount).toBe(AVATAR_DAY_MAX);
    state = { ...state, skewMs: midnight + 86_400_000 - Date.now() + 1000 };
    expect((await handleAvatar(deps, ME, webpOf(256, 256))).status).toBe(200);
    expect([me().avatarDay, me().avatarDayCount]).toEqual(['2026-12-06', 1]);
  });

  it('the avatar slot is not the banner\'s: one of each may go up together', async () => {
    const { handleBanner } = await import('./banner');
    expect((await handleAvatar(deps, ME, webpOf(256, 256))).status).toBe(200);
    expect((await handleBanner(deps, ME, pngOf(10, 10))).status).toBe(200);
  });
});
