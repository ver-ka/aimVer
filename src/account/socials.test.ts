import { describe, expect, it } from 'vitest';
import { PLATFORMS, parseSocial, repairSocials, socialLink, socialText, type Platform } from './socials';

const parses: [Platform, string, string | null][] = [
  ['x', '@Jack', 'Jack'],
  ['x', 'jack', 'jack'],
  ['x', 'x.com/jack', 'jack'],
  ['x', 'https://www.x.com/jack/', 'jack'],
  ['x', 'https://twitter.com/jack?s=20', 'jack'],
  ['x', 'https://evil.com/jack', null],
  ['x', 'https://twitch.tv/jack', null],
  ['x', 'a/../b', null],
  ['x', 'x.com/jack/status/1', null],
  ['x', 'https://x.com', null],
  ['x', 'a'.repeat(16), null],
  ['x', '', null],
  ['twitch', 'Twitch.tv/Shroud', 'shroud'],
  ['twitch', 'shroud', 'shroud'],
  ['twitch', 'ab', null],
  ['youtube', 'youtube.com/@mkbhd', 'mkbhd'],
  ['youtube', '@mkbhd', 'mkbhd'],
  ['youtube', 'mkbhd', 'mkbhd'],
  ['youtube', 'youtube.com/channel/UCxyz', null],
  ['youtube', 'youtube.com/watch', null],
  ['discord', 'Some.User', 'some.user'],
  ['discord', 'user#1234', null],
  ['discord', 'discord.com/some.user', null],
  ['tiktok', 'tiktok.com/@Some.One', 'Some.One'],
  ['tiktok', '@someone', 'someone'],
  ['tiktok', 'tiktok.com/someone', null],
  ['kovaaks', 'https://steamcommunity.com/profiles/76561198000000000/', '76561198000000000'],
  ['kovaaks', 'steamcommunity.com/id/gabe', 'gabe'],
  ['kovaaks', 'gabe', 'gabe'],
  ['kovaaks', '76561198000000000', '76561198000000000'],
  ['kovaaks', 'steamcommunity.com/profiles/gabe', null],
  ['kovaaks', 'steamcommunity.com/groups/gabe', null],
  ['website', 'example.com', 'https://example.com/'],
  ['website', 'https://www.example.com/a?b=1', 'https://www.example.com/a?b=1'],
  ['website', 'HTTPS://Example.COM', 'https://example.com/'],
  ['website', 'http://example.com', null],
  ['website', 'https://u:p@example.com', null],
  ['website', 'https://example.com:8080', null],
  ['website', 'javascript:alert(1)', null],
  ['website', 'https://localhost', null],
  ['website', `https://example.com/${'a'.repeat(101 - 'https://example.com/'.length)}`, null],
  ['website', '', null],
  ['website', 'https://1.2.3.4', null],
  ['website', '1.2.3.4/a', null],
  ['website', 'https://0x7f.1', null],
  ['website', 'https://[::1]', null],
  ['website', 'https://a..b.com', null],
  ['website', 'https://.example.com', null],
  ['website', 'https://example.com.', null],
  ['website', 'https://a1.example2.com', 'https://a1.example2.com/'],
];

describe('parseSocial', () => {
  it.each(parses)('(%s, %j) → %j', (p, input, stored) => {
    expect(parseSocial(p, input)).toBe(stored);
  });

  it('accepts a website of exactly 100 characters', () => {
    const url = `https://example.com/${'a'.repeat(100 - 'https://example.com/'.length)}`;
    expect(url.length).toBe(100);
    expect(parseSocial('website', url)).toBe(url);
  });

  it('every stored form re-validates', () => {
    for (const [p, , stored] of parses) if (stored !== null) expect(parseSocial(p, stored)).toBe(stored);
  });
});

describe('socialLink', () => {
  it.each<[Platform, string, string | null]>([
    ['x', 'jack', 'https://x.com/jack'],
    ['twitch', 'shroud', 'https://twitch.tv/shroud'],
    ['youtube', 'mkbhd', 'https://youtube.com/@mkbhd'],
    ['discord', 'some.user', null],
    ['tiktok', 'someone', 'https://tiktok.com/@someone'],
    ['kovaaks', '76561198000000000', 'https://steamcommunity.com/profiles/76561198000000000'],
    ['kovaaks', 'gabe', 'https://steamcommunity.com/id/gabe'],
    ['website', 'https://www.example.com/a?b=1', 'https://www.example.com/a?b=1'],
    ['x', '../evil', null],
    ['twitch', 'Shroud', null],
    ['website', 'http://example.com/', null],
    ['website', 'example.com', null],
  ])('(%s, %j) → %j', (p, stored, link) => {
    expect(socialLink(p, stored)).toBe(link);
  });
});

describe('socialText', () => {
  it('shows a website as its domain without www.', () => {
    expect(socialText('website', 'https://www.example.com/a?b=1')).toBe('example.com');
    expect(socialText('website', 'https://blog.example.com/')).toBe('blog.example.com');
  });

  it('shows a handle as stored', () => {
    expect(socialText('x', 'Jack')).toBe('Jack');
    expect(socialText('discord', 'some.user')).toBe('some.user');
  });
});

describe('repairSocials', () => {
  it('drops unknown keys and invalid values', () => {
    expect(repairSocials({ x: 'ok_name', twitch: 'a b', evil: 'x', website: 'http://a.b' })).toEqual({ x: 'ok_name' });
  });

  it('keeps every valid platform', () => {
    const all = { x: 'jack', twitch: 'shroud', youtube: 'mkbhd', discord: 'some.user', tiktok: 'someone', kovaaks: 'gabe', website: 'https://example.com/' };
    expect(Object.keys(all)).toEqual([...PLATFORMS]);
    expect(repairSocials(all)).toEqual(all);
  });

  it.each([null, undefined, 'x', 3, ['jack'], { x: 3 }])('%j repairs to {}', (v) => {
    expect(repairSocials(v)).toEqual({});
  });
});
