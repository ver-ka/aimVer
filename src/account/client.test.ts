import { describe, expect, it } from 'vitest';
import { backendChoice, loadBackend } from './client';

const URL = 'https://example.supabase.co';
const KEY = 'sb_publishable_x';

describe('backendChoice', () => {
  // Every combination of production, the fake flag and the keys (both set or both missing).
  it.each([
    { production: false, flag: 'fake', url: URL, key: KEY, want: 'fake' },
    { production: false, flag: 'fake', url: undefined, key: undefined, want: 'fake' },
    { production: false, flag: null, url: URL, key: KEY, want: 'supabase' },
    { production: false, flag: null, url: undefined, key: undefined, want: null },
    { production: true, flag: 'fake', url: URL, key: KEY, want: 'supabase' },
    { production: true, flag: 'fake', url: undefined, key: undefined, want: null },
    { production: true, flag: null, url: URL, key: KEY, want: 'supabase' },
    { production: true, flag: null, url: undefined, key: undefined, want: null },
  ] as const)('production $production, flag $flag, url $url → $want', ({ want, ...e }) => {
    expect(backendChoice(e)).toBe(want);
  });

  it('needs both keys, non-empty', () => {
    expect(backendChoice({ production: false, flag: null, url: URL, key: undefined })).toBeNull();
    expect(backendChoice({ production: false, flag: null, url: undefined, key: KEY })).toBeNull();
    expect(backendChoice({ production: false, flag: null, url: '', key: KEY })).toBeNull();
    expect(backendChoice({ production: false, flag: null, url: URL, key: '' })).toBeNull();
  });

  it('takes only the exact flag value', () => {
    expect(backendChoice({ production: false, flag: 'FAKE', url: undefined, key: undefined })).toBeNull();
    expect(backendChoice({ production: false, flag: 'supabase', url: URL, key: KEY })).toBe('supabase');
  });
});

describe('loadBackend', () => {
  it('is null on the server', async () => {
    expect(await loadBackend()).toBeNull();
  });
});
