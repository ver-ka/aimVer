import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BANNER_BYTES_MAX } from '../account/bannerUpload';
import { fakeDeps, FakeServerStore } from '../account/fake/server';
import { emptyState, type FakeState, type StoredProfile } from '../account/fake/state';
import { apngOf, jpegOf, pngOf, webpOf, webpXOf } from '../account/testing';
import { BANNER_DAY_MAX, BANNER_GAP_MS, bannerGate, bannerUser, handleBanner, handleBannerAs, handleBannerDelete } from './banner';
import type { ServerDeps } from './store';

const ME = '00000000-0000-4000-8000-000000000001';
const NOW = Date.parse('2026-12-04T12:00:00.000Z');
const DAY_MS = 86_400_000;
const text = (s: string) => new TextEncoder().encode(s);

describe('handleBanner, handleBannerAs and handleBannerDelete', () => {
  let state: FakeState;
  let deps: ServerDeps;
  const me = () => state.profiles.find((p) => p.id === ME)!;
  const set = (over: Partial<StoredProfile>) => void (state = { ...state, profiles: state.profiles.map((p) => (p.id === ME ? { ...p, ...over } : p)) });
  const stored = () => Object.keys(state.banners).sort();
  /** Moves the fake's clock (which the slot is kept on) past the slot. */
  const wait = (ms = BANNER_GAP_MS) => void (state = { ...state, skewMs: state.skewMs + ms });

  // The fake's clock is Date.now() + skewMs: pinned, so only wait() moves it.
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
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
      createdAt: new Date(NOW).toISOString(),
      showSetup: true,
      showFinder: true,
      handleChangedAt: null,
      banned: false,
      // a supporter for 30 days more
      supporterUntil: new Date(NOW + 30 * DAY_MS).toISOString(),
      supporterMonths: 1,
    });
    const base = await fakeDeps(
      () => state,
      (s) => void (state = s),
    );
    deps = { ...base, now: () => NOW };
  });

  it('a supporter\'s 1500 × 500 WebP is stored at their one name as image/webp, the profile stamped, the stamp answered', async () => {
    const webp = webpOf(1500, 500);
    expect(await handleBanner(deps, ME, webp)).toEqual({ status: 200, body: { v: NOW, ext: 'webp' } });
    expect(stored()).toEqual([`${ME}/banner.webp`]);
    expect(state.banners[`${ME}/banner.webp`].type).toBe('image/webp');
    expect(Buffer.from(state.banners[`${ME}/banner.webp`].data, 'base64')).toEqual(Buffer.from(webp));
    expect(me().bannerAt).toBe(NOW);
    expect(me().bannerExt).toBe('webp');

    // Replaced: still one file, the stamp moved.
    wait();
    deps = { ...deps, now: () => NOW + 5000 };
    expect(await handleBanner(deps, ME, webpXOf(1200, 400))).toEqual({ status: 200, body: { v: NOW + 5000, ext: 'webp' } });
    expect(stored()).toEqual([`${ME}/banner.webp`]);
    expect(me().bannerAt).toBe(NOW + 5000);
  });

  it('a JPEG (a browser that writes no WebP) is stored at banner.jpg as image/jpeg, its type sniffed; a new format removes the other file', async () => {
    const jpeg = jpegOf(1500, 500);
    expect(await handleBanner(deps, ME, jpeg)).toEqual({ status: 200, body: { v: NOW, ext: 'jpg' } });
    expect(stored()).toEqual([`${ME}/banner.jpg`]);
    expect(state.banners[`${ME}/banner.jpg`].type).toBe('image/jpeg');
    expect(Buffer.from(state.banners[`${ME}/banner.jpg`].data, 'base64')).toEqual(Buffer.from(jpeg));
    expect([me().bannerAt, me().bannerExt]).toEqual([NOW, 'jpg']);
    // A WebP next: stored at banner.webp, stamped so, and the JPEG gone.
    wait();
    expect(await handleBanner(deps, ME, webpOf(10, 10))).toEqual({ status: 200, body: { v: NOW, ext: 'webp' } });
    expect(stored()).toEqual([`${ME}/banner.webp`]);
    expect(me().bannerExt).toBe('webp');
    // And back.
    wait();
    expect((await handleBanner(deps, ME, jpegOf(10, 10))).status).toBe(200);
    expect(stored()).toEqual([`${ME}/banner.jpg`]);
  });

  it('the stored type follows the bytes, never a declared type: a WebP stored as image/webp, a JPEG as image/jpeg', async () => {
    const put = vi.spyOn(deps.store, 'putBanner');
    await handleBannerAs(deps, ME, webpOf(10, 10));
    wait();
    await handleBannerAs(deps, ME, jpegOf(10, 10));
    expect(put.mock.calls.map(([path, , type]) => [path, type])).toEqual([
      [`${ME}/banner.webp`, 'image/webp'],
      [`${ME}/banner.jpg`, 'image/jpeg'],
    ]);
  });

  it('403 not_supporter for a player who is no supporter (never, lapsed), before the image is read or a slot claimed (Review Focus 4)', async () => {
    const claim = vi.spyOn(deps.store, 'claimBanner');
    for (const supporterUntil of [null, new Date(NOW - 1).toISOString(), new Date(NOW - 61 * DAY_MS).toISOString()]) {
      set({ supporterUntil });
      expect(await bannerGate(deps, ME)).toEqual({ status: 403, body: { error: 'not_supporter' } });
      // Even a body that is no image: the gate answers first.
      expect(await handleBannerAs(deps, ME, text('not an image'))).toEqual({ status: 403, body: { error: 'not_supporter' } });
      expect(await handleBannerAs(deps, ME, webpOf(1500, 500))).toEqual({ status: 403, body: { error: 'not_supporter' } });
    }
    expect(claim).not.toHaveBeenCalled();
    expect(stored()).toEqual([]);
    expect(me().bannerAt).toBeUndefined();
  });

  it('the claim is the last word: a supporter who lapses between the gate and the claim is refused not_supporter', async () => {
    vi.spyOn(deps.store, 'claimBanner').mockResolvedValue('not_supporter');
    expect(await handleBannerAs(deps, ME, webpOf(10, 10))).toEqual({ status: 403, body: { error: 'not_supporter' } });
    expect(stored()).toEqual([]);
  });

  it('401 without a player; 403 refused for no handle, a banned player and a hidden banner, before the image is read', async () => {
    const profileOf = vi.spyOn(deps.store, 'profileOf');
    for (const token of [null, 'nobody']) {
      expect(await handleBanner(deps, token, webpOf(10, 10))).toEqual({ status: 401, body: { error: 'unauthorised' } });
      expect(await handleBannerDelete(deps, token)).toEqual({ status: 401, body: { error: 'unauthorised' } });
    }
    expect(await bannerUser(deps, null)).toBeNull();
    expect(await bannerUser(deps, ME)).toBe(ME);
    expect(profileOf).not.toHaveBeenCalled();
    for (const over of [{ banned: true }, { bannerHidden: true }]) {
      set({ banned: false, bannerHidden: false, ...over });
      expect(await bannerGate(deps, ME)).toEqual({ status: 403, body: { error: 'refused' } });
      expect(await handleBannerAs(deps, ME, webpOf(10, 10))).toEqual({ status: 403, body: { error: 'refused' } });
    }
    state = { ...state, profiles: [] };
    expect(await handleBannerAs(deps, ME, new Uint8Array(0))).toEqual({ status: 403, body: { error: 'refused' } });
    expect(stored()).toEqual([]);
  });

  it('refuses what the rule refuses: 400 invalid or too large (pixels), 413 too large (bytes); a refusal takes no slot', async () => {
    expect(await handleBannerAs(deps, ME, text('GIF89a\x01\x00\x01\x00\x00\x00\x00'))).toEqual({ status: 400, body: { error: 'invalid' } });
    expect(await handleBannerAs(deps, ME, pngOf(1500, 500))).toEqual({ status: 400, body: { error: 'invalid' } });
    expect(await handleBannerAs(deps, ME, apngOf(20, 10))).toEqual({ status: 400, body: { error: 'invalid' } });
    expect(await handleBannerAs(deps, ME, webpXOf(20, 10, true))).toEqual({ status: 400, body: { error: 'invalid' } });
    expect(await handleBannerAs(deps, ME, webpOf(1501, 500))).toEqual({ status: 400, body: { error: 'too_large' } });
    expect(await handleBannerAs(deps, ME, webpOf(1500, 501))).toEqual({ status: 400, body: { error: 'too_large' } });
    expect(await handleBannerAs(deps, ME, webpOf(1500, 500, BANNER_BYTES_MAX + 1))).toEqual({ status: 413, body: { error: 'too_large' } });
    expect(stored()).toEqual([]);
    expect(me().bannerAt).toBeUndefined();
    expect(me().bannerBusyUntil).toBeUndefined();
    expect((await handleBannerAs(deps, ME, webpOf(1500, 500, BANNER_BYTES_MAX))).status).toBe(200);
  });

  it('a write that fails answers 500 and leaves the stamp as it was; a removal that fails still clears the stamp first', async () => {
    await handleBannerAs(deps, ME, webpOf(10, 10));
    class Failing extends FakeServerStore {
      fail: 'put' | 'remove' = 'put';
      override async putBanner(path: string, b: Uint8Array, type: string) {
        return this.fail === 'put' ? false : super.putBanner(path, b, type);
      }
      override async removeBanners(paths: readonly string[]) {
        return this.fail === 'remove' ? [] : super.removeBanners(paths);
      }
    }
    const store = new Failing(
      () => state,
      (s) => void (state = s),
    );
    const failing = { ...deps, store, now: () => NOW + 1000 };
    wait();
    expect(await handleBannerAs(failing, ME, webpOf(10, 10))).toEqual({ status: 500, body: { error: 'failed' } });
    expect(me().bannerAt).toBe(NOW);
    store.fail = 'remove';
    wait();
    expect(await handleBannerDelete(failing, ME)).toEqual({ status: 500, body: { error: 'failed' } });
    expect(me().bannerAt).toBeNull();
    expect(me().bannerExt).toBeNull();
  });

  it('delete removes both possible files, whichever is stored (a JPEG, or one of each left by a failed removal)', async () => {
    const remove = vi.spyOn(deps.store, 'removeBanners');
    await handleBannerAs(deps, ME, jpegOf(10, 10));
    state = { ...state, banners: { ...state.banners, [`${ME}/banner.webp`]: { type: 'image/webp', data: '', at: NOW } } };
    wait();
    expect(await handleBannerDelete(deps, ME)).toEqual({ status: 200, body: { removed: true } });
    expect(remove).toHaveBeenLastCalledWith([`${ME}/banner.webp`, `${ME}/banner.jpg`]);
    expect(stored()).toEqual([]);
    expect([me().bannerAt, me().bannerExt]).toEqual([null, null]);
  });

  it('delete removes the file and the stamp, for a lapsed supporter too; none stored is no error', async () => {
    await handleBannerAs(deps, ME, webpOf(10, 10));
    wait();
    set({ supporterUntil: new Date(NOW - DAY_MS).toISOString() });
    expect(await handleBannerDelete(deps, ME)).toEqual({ status: 200, body: { removed: true } });
    expect(stored()).toEqual([]);
    expect(me().bannerAt).toBeNull();
    wait();
    expect(await handleBannerDelete(deps, ME)).toEqual({ status: 200, body: { removed: true } });
    // A player with no profile has nothing to remove: 200 at once.
    state = { ...state, profiles: [] };
    expect(await handleBannerDelete(deps, ME)).toEqual({ status: 200, body: { removed: true } });
  });

  it(`rate limit: one upload every ${BANNER_GAP_MS / 1000} s; a removal holds the slot too`, async () => {
    expect((await handleBannerAs(deps, ME, webpOf(10, 10))).status).toBe(200);
    expect(await handleBannerAs(deps, ME, webpOf(20, 10))).toEqual({ status: 429, body: { error: 'too_fast' } });
    expect(await handleBannerDelete(deps, ME)).toEqual({ status: 429, body: { error: 'too_fast' } });
    expect(stored()).toEqual([`${ME}/banner.webp`]);
    wait(BANNER_GAP_MS - 1);
    expect((await handleBannerAs(deps, ME, webpOf(10, 10))).status).toBe(429);
    wait(1);
    expect(await handleBannerDelete(deps, ME)).toEqual({ status: 200, body: { removed: true } });
    expect((await handleBannerAs(deps, ME, webpOf(10, 10))).status).toBe(429);
    wait();
    expect((await handleBannerAs(deps, ME, webpOf(10, 10))).status).toBe(200);
  });

  it(`rate limit: ${BANNER_DAY_MAX} uploads a UTC day; removals neither count nor reset it; the next day starts over`, async () => {
    const midnight = Date.parse('2026-12-05T00:00:00.000Z');
    state = { ...state, skewMs: midnight - Date.now() + 1000 };
    for (let i = 0; i < BANNER_DAY_MAX; i++) {
      expect((await handleBannerAs(deps, ME, webpOf(10, 10))).status, `upload ${i + 1}`).toBe(200);
      wait();
      if (i === 5) {
        expect((await handleBannerDelete(deps, ME)).status).toBe(200);
        wait();
      }
    }
    expect(me().bannerDayCount).toBe(BANNER_DAY_MAX);
    expect(await handleBannerAs(deps, ME, webpOf(10, 10))).toEqual({ status: 429, body: { error: 'too_fast' } });
    expect((await handleBannerDelete(deps, ME)).status).toBe(200);
    wait();
    expect((await handleBannerAs(deps, ME, webpOf(10, 10))).status).toBe(429);
    state = { ...state, skewMs: midnight + DAY_MS - Date.now() + 1000 };
    expect((await handleBannerAs(deps, ME, webpOf(10, 10))).status).toBe(200);
    expect([me().bannerDay, me().bannerDayCount]).toEqual(['2026-12-06', 1]);
  });
});
