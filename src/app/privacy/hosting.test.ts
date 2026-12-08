import { describe, expect, it } from 'vitest';
import { hostName } from '../../server/site';
import { hostingSentence } from './hosting';

describe('the privacy page hosting sentence', () => {
  it('names the host it is given, with Supabase', () => {
    expect(hostingSentence('Vercel')).toBe('aimVer runs on Vercel (the site) and Supabase (database, sign-in and file storage).');
    expect(hostingSentence('Netlify')).toBe('aimVer runs on Netlify (the site) and Supabase (database, sign-in and file storage).');
  });

  it("names hostName()'s value, and no other host", () => {
    const s = hostingSentence(hostName());
    expect(s).toContain(hostName());
    expect(s).not.toContain(hostName() === 'Vercel' ? 'Netlify' : 'Vercel');
  });
});
