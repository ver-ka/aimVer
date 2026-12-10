import { describe, expect, it } from 'vitest';
import type { OwnProfile } from '../../account/profile';
import { BANNERS, CUSTOM_BANNER } from '../../account/banners';
import { labelCaseOk } from '../copy';
import { ERROR_TEXT, bannerName, claimReturnTo, exportFileName, formOf, patchOf, safeReturnTo, type EditorForm } from './logic';

describe('claimReturnTo', () => {
  it('follows only a room link after the handle claim', () => {
    expect(claimReturnTo('/room/K7QX')).toBe('/room/K7QX');
    expect(claimReturnTo('/rooms')).toBe('/rooms');
    expect(claimReturnTo('/room/K7QX?x=1')).toBe('/room/K7QX?x=1');
  });

  it('stays on the account page for every other stored path', () => {
    for (const v of ['/', '/history', '/leaderboards/gridshot/30?period=week', '/u/a', '/roomy', '/rooms-list', '/rooms/x', '/room', '/room/', '/room/a/b', '//evil.com/room/K7QX', '/room//x', '/account', '', null]) {
      expect(claimReturnTo(v)).toBeNull();
    }
  });
});

describe('safeReturnTo', () => {
  it('keeps a path on this site', () => {
    expect(safeReturnTo('/u/a')).toBe('/u/a');
    expect(safeReturnTo('/leaderboards/gridshot/30?period=week')).toBe('/leaderboards/gridshot/30?period=week');
  });

  it('sends anything else home', () => {
    for (const v of ['//evil.com', 'https://evil.com', '/\\evil', '', null, 'u/a', '/a//b', '/a\\b', '/\t/evil.com', '/\n/evil.com']) expect(safeReturnTo(v)).toBe('/');
    for (const v of ['/account', '/account?from=/u/a', '/account/x', '/auth/callback?code=1', '/auth']) expect(safeReturnTo(v)).toBe('/');
    expect(safeReturnTo('/accounts')).toBe('/accounts');
  });
});

const profile: OwnProfile = {
  id: 'u1',
  handle: 'demo',
  avatarUrl: null,
  bio: 'flicks',
  country: 'se',
  socials: { twitch: 'demo_tv', website: 'https://demo.gg/' },
  setup: null,
  finder: null,
  bannerChoice: null,
  badgeChoice: null,
  bannerUpload: null,
  bannerHidden: false,
  avatarCustom: false,
  avatarHidden: false,
  createdAt: '2026-11-01T12:00:00.000Z',
  showSetup: true,
  showFinder: false,
  handleChangedAt: null,
};

const edit = (over: Partial<EditorForm>): EditorForm => ({ ...formOf(profile), ...over });
const socials = (over: Partial<EditorForm['socials']>): EditorForm => {
  const f = formOf(profile);
  return { ...f, socials: { ...f.socials, ...over } };
};

describe('formOf', () => {
  it('shows each field, an empty string for a missing social or no country', () => {
    expect(formOf(profile)).toEqual({
      handle: 'demo',
      bio: 'flicks',
      country: 'se',
      socials: { x: '', twitch: 'demo_tv', youtube: '', discord: '', tiktok: '', kovaaks: '', website: 'https://demo.gg/' },
      showSetup: true,
      showFinder: false,
      banner: null,
      badge: null,
    });
    expect(formOf({ ...profile, country: null }).country).toBe('');
    expect(formOf({ ...profile, bannerChoice: 'podium' }).banner).toBe('podium');
  });
});

describe('patchOf', () => {
  it('nothing changed is an empty patch', () => {
    expect(patchOf(formOf(profile), profile)).toEqual({ ok: true, patch: {} });
  });

  it('formOf/patchOf carry the badge pick; unchanged sends nothing', () => {
    const picked = { ...profile, badgeChoice: 'podium' as const };
    expect(formOf(picked).badge).toBe('podium');
    expect(patchOf(formOf(picked), picked)).toEqual({ ok: true, patch: {} });
    expect(patchOf(edit({ badge: 'beta' }), profile)).toEqual({ ok: true, patch: { badgeChoice: 'beta' } });
    // back to auto is null
    expect(patchOf({ ...formOf(picked), badge: null }, picked)).toEqual({ ok: true, patch: { badgeChoice: null } });
  });

  it('a changed banner is the banner alone; none is null', () => {
    expect(patchOf(edit({ banner: 'dusk' }), profile)).toEqual({ ok: true, patch: { bannerChoice: 'dusk' } });
    const withBanner = { ...profile, bannerChoice: 'first-flicks' as const };
    expect(patchOf(formOf(withBanner), withBanner)).toEqual({ ok: true, patch: {} });
    expect(patchOf({ ...formOf(withBanner), banner: null }, withBanner)).toEqual({ ok: true, patch: { bannerChoice: null } });
  });

  it('a changed bio is the bio alone, cleaned', () => {
    expect(patchOf(edit({ bio: 'tracking ' }), profile)).toEqual({ ok: true, patch: { bio: 'tracking' } });
    // only trailing space added: cleaned, it is the stored bio
    expect(patchOf(edit({ bio: 'flicks ' }), profile)).toEqual({ ok: true, patch: {} });
  });

  it('a bio past 80 code points is invalid; 80 emoji are not', () => {
    expect(patchOf(edit({ bio: 'a'.repeat(81) }), profile)).toEqual({ ok: false, field: 'bio' });
    expect(patchOf(edit({ bio: '🎯'.repeat(80) }), profile)).toEqual({ ok: true, patch: { bio: '🎯'.repeat(80) } });
  });

  it('a social is stored as parsed, with the others kept', () => {
    const r = patchOf(socials({ x: '@Jack' }), profile);
    expect(r).toEqual({ ok: true, patch: { socials: { x: 'Jack', twitch: 'demo_tv', website: 'https://demo.gg/' } } });
    if (r.ok) expect(r.patch.socials?.x).toBe('Jack');
  });

  it('an emptied social is removed', () => {
    const r = patchOf(socials({ twitch: '  ' }), profile);
    expect(r).toEqual({ ok: true, patch: { socials: { website: 'https://demo.gg/' } } });
    if (r.ok) expect(r.patch.socials).not.toHaveProperty('twitch');
  });

  it('an invalid social names its platform', () => {
    expect(patchOf(socials({ website: 'http://a.b' }), profile)).toEqual({ ok: false, field: 'website' });
    expect(patchOf(socials({ x: 'https://evil.com/jack' }), profile)).toEqual({ ok: false, field: 'x' });
  });

  it('the handle: lowercased, checked for shape only', () => {
    expect(patchOf(edit({ handle: 'ab' }), profile)).toEqual({ ok: false, field: 'handle' });
    expect(patchOf(edit({ handle: ' New_Name ' }), profile)).toEqual({ ok: true, patch: { handle: 'new_name' } });
    // a reserved handle goes to the server, which answers `taken`
    expect(patchOf(edit({ handle: 'admin' }), profile)).toEqual({ ok: true, patch: { handle: 'admin' } });
  });

  it('the country: none is null, an unknown code is invalid', () => {
    expect(patchOf(edit({ country: '' }), profile)).toEqual({ ok: true, patch: { country: null } });
    expect(patchOf(edit({ country: 'jp' }), profile)).toEqual({ ok: true, patch: { country: 'jp' } });
    expect(patchOf(edit({ country: 'zz' }), profile)).toEqual({ ok: false, field: 'country' });
    // a stored code the editor does not offer is kept while untouched
    const odd = { ...profile, country: 'zz' };
    expect(patchOf(formOf(odd), odd)).toEqual({ ok: true, patch: {} });
  });

  it('an unchanged stored value is not checked again, so it never blocks a save', () => {
    const odd: OwnProfile = { ...profile, bio: 'b'.repeat(81), socials: { x: 'not a handle!', twitch: 'demo_tv' } };
    expect(patchOf(formOf(odd), odd)).toEqual({ ok: true, patch: {} });
    expect(patchOf({ ...formOf(odd), showSetup: false }, odd)).toEqual({ ok: true, patch: { showSetup: false } });
    // another social changed: the untouched one goes back as stored
    const f = formOf(odd);
    expect(patchOf({ ...f, socials: { ...f.socials, youtube: '@mkbhd' } }, odd)).toEqual({
      ok: true,
      patch: { socials: { x: 'not a handle!', twitch: 'demo_tv', youtube: 'mkbhd' } },
    });
    // once edited, it is checked
    expect(patchOf({ ...f, socials: { ...f.socials, x: 'still not!' } }, odd)).toEqual({ ok: false, field: 'x' });
    expect(patchOf({ ...f, bio: 'b'.repeat(82) }, odd)).toEqual({ ok: false, field: 'bio' });
  });

  it('the cards', () => {
    expect(patchOf(edit({ showSetup: false, showFinder: true }), profile)).toEqual({ ok: true, patch: { showSetup: false, showFinder: true } });
  });
});

describe('exportFileName', () => {
  it('is the handle and the UTC day', () => {
    expect(exportFileName('demo', new Date('2026-12-04T10:00:00Z'))).toBe('aimVer-demo-2026-12-04.json');
    expect(exportFileName('demo', new Date('2026-12-04T23:30:00-05:00'))).toBe('aimVer-demo-2026-12-05.json');
  });
});

describe('the words the account shows', () => {
  it('errors are lowercase', () => {
    expect(ERROR_TEXT).toEqual({ invalid: 'invalid', taken: 'taken', cooldown: 'too soon', too_large: 'too large', too_fast: 'too fast', offline: 'offline', failed: 'failed' });
  });

  it('banner names: lowercase, drill names as names', () => {
    expect(BANNERS.map((b) => bannerName(b.id))).toEqual([
      'grid',
      'flick',
      'scope',
      'trace',
      'swarm',
      'dusk',
      'contour',
      'pulse',
      'mosaic',
      'aurora',
      'podium',
      'top 10',
      '#1 gridshot',
      '#1 flicks',
      '#1 precision',
      '#1 tracking',
      '#1 clusters',
    ]);
    expect(bannerName(CUSTOM_BANNER)).toBe('custom');
  });

  it('every one passes the case rule and starts as a label should', () => {
    for (const t of [...Object.values(ERROR_TEXT), ...BANNERS.map((b) => bannerName(b.id)), bannerName(CUSTOM_BANNER)]) {
      expect(labelCaseOk(t), t).toBe(true);
    }
  });
});
