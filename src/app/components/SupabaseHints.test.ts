import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { SupabaseHints, supabaseOrigin } from './SupabaseHints';

const URL_KEY = 'NEXT_PUBLIC_SUPABASE_URL';
const saved = process.env[URL_KEY];
afterEach(() => {
  if (saved === undefined) delete process.env[URL_KEY];
  else process.env[URL_KEY] = saved;
});

/** The head's links, each as its attributes. */
function links(html: string): Record<string, string>[] {
  return [...html.matchAll(/<link ([^>]*?)\/?>/g)].map((m) => Object.fromEntries([...m[1].matchAll(/([a-z-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]])));
}

describe('supabaseOrigin', () => {
  it('is the URL\'s origin, or null for none or a URL that does not parse', () => {
    expect(supabaseOrigin('https://abcdefghijklmnopqrst.supabase.co')).toBe('https://abcdefghijklmnopqrst.supabase.co');
    expect(supabaseOrigin('https://abcdefghijklmnopqrst.supabase.co/')).toBe('https://abcdefghijklmnopqrst.supabase.co');
    expect(supabaseOrigin(undefined)).toBeNull();
    expect(supabaseOrigin('')).toBeNull();
    expect(supabaseOrigin('not a url')).toBeNull();
  });
});

describe('SupabaseHints', () => {
  it('opens a connection without credentials to Supabase, and resolves its name', () => {
    process.env[URL_KEY] = 'https://abcdefghijklmnopqrst.supabase.co';
    const html = renderToString(createElement('html', null, createElement('head'), createElement('body', null, createElement(SupabaseHints))));
    expect(links(html)).toEqual([
      { rel: 'preconnect', href: 'https://abcdefghijklmnopqrst.supabase.co', crossorigin: '' },
      { rel: 'dns-prefetch', href: 'https://abcdefghijklmnopqrst.supabase.co' },
    ]);
  });

  it('adds nothing without Supabase keys', () => {
    process.env[URL_KEY] = '';
    const html = renderToString(createElement('html', null, createElement('head'), createElement('body', null, createElement(SupabaseHints))));
    expect(links(html)).toEqual([]);
  });
});
