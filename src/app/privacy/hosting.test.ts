// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PrivacyPage from './page';
import { hostingSentence } from './hosting';

describe('the privacy page hosting sentence', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('names the host it is given, with Supabase', () => {
    expect(hostingSentence('Vercel')).toBe('aimVer runs on Vercel (the site) and Supabase (database, sign-in and file storage).');
    expect(hostingSentence('Netlify')).toBe('aimVer runs on Netlify (the site) and Supabase (database, sign-in and file storage).');
  });

  it("the page's hosting paragraph is built from hostName(): Vercel when VERCEL is 1, else Netlify", () => {
    vi.stubEnv('VERCEL', '1');
    const onVercel = renderToStaticMarkup(PrivacyPage());
    expect(onVercel).toContain(hostingSentence('Vercel'));
    expect(onVercel).not.toContain('runs on Netlify');
    vi.stubEnv('VERCEL', '');
    const onNetlify = renderToStaticMarkup(PrivacyPage());
    expect(onNetlify).toContain(hostingSentence('Netlify'));
    expect(onNetlify).not.toContain('runs on Vercel');
  });
});
