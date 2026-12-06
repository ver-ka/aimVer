import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Avatar, avatarSrc } from './Avatar';
import { Flag } from './Flag';

const DISCORD = 'https://cdn.discordapp.com/avatars/1/abc.png';

describe('avatarSrc', () => {
  it('asks Discord for the smallest power of two that is sharp at twice the drawn size', () => {
    expect(avatarSrc(DISCORD, 20)).toBe(`${DISCORD}?size=64`);
    expect(avatarSrc(DISCORD, 32)).toBe(`${DISCORD}?size=64`);
    expect(avatarSrc(DISCORD, 48)).toBe(`${DISCORD}?size=128`);
    expect(avatarSrc(DISCORD, 72)).toBe(`${DISCORD}?size=256`);
    expect(avatarSrc(DISCORD, 4)).toBe(`${DISCORD}?size=16`);
    expect(avatarSrc(DISCORD, 5000)).toBe(`${DISCORD}?size=4096`);
    expect(avatarSrc(`${DISCORD}?size=1024`, 20)).toBe(`${DISCORD}?size=64`);
  });

  it('leaves any other picture as it is', () => {
    for (const url of ['https://lh3.googleusercontent.com/a/xyz=s96-c', 'https://pbs.twimg.com/profile_images/1/me_400x400.jpg', 'data:image/webp;base64,AAAA', 'https://ref.supabase.co/storage/v1/object/public/avatars/u/a.webp', 'not a url']) {
      expect(avatarSrc(url, 20)).toBe(url);
    }
  });
});

describe('board images', () => {
  it('an avatar and a flag load lazily', () => {
    const avatar = renderToStaticMarkup(createElement(Avatar, { handle: 'demo', url: DISCORD, size: 20 }));
    expect(avatar).toContain(`src="${DISCORD}?size=64"`);
    expect(avatar).toContain('loading="lazy"');
    expect(avatar).toContain('decoding="async"');
    const flag = renderToStaticMarkup(createElement(Flag, { code: 'us' }));
    expect(flag).toContain('loading="lazy"');
    expect(flag).toContain('decoding="async"');
  });
});
