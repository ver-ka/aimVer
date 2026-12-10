// scripts/purge-banners.mts over a stubbed storage client: nothing here touches a project.

import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { purgeBanners } from '../../scripts/purge-banners.mts';

type Entry = { name: string; id: string | null };

/** A bucket of `files` (paths of one folder level: `<uid>/banner.png`), or none (`null`), as storage answers. */
function stub(files: string[] | null, opts: { deleteError?: string } = {}) {
  let bucket = files !== null;
  let held = [...(files ?? [])];
  const calls = { removes: [] as string[][], deletes: 0 };
  const notFound = { message: 'Bucket not found', status: 404 };
  const db = {
    storage: {
      getBucket: async () => (bucket ? { data: {}, error: null } : { data: null, error: notFound }),
      deleteBucket: async () => {
        calls.deletes++;
        if (!bucket) return { data: null, error: notFound };
        if (opts.deleteError) return { data: null, error: { message: opts.deleteError } };
        bucket = false;
        return { data: {}, error: null };
      },
      from: () => ({
        list: async (prefix: string, o: { limit: number; offset: number }) => {
          const entries: Entry[] =
            prefix === ''
              ? [...new Set(held.map((p) => p.split('/')[0]))].map((name) => ({ name, id: null }))
              : held.filter((p) => p.startsWith(`${prefix}/`)).map((p) => ({ name: p.slice(prefix.length + 1), id: `id-${p}` }));
          return { data: entries.slice(o.offset, o.offset + o.limit), error: null };
        },
        remove: async (paths: string[]) => {
          calls.removes.push(paths);
          held = held.filter((p) => !paths.includes(p));
          return { data: paths.map((name) => ({ name })), error: null };
        },
      }),
    },
  };
  return { db: db as unknown as SupabaseClient, calls, left: () => held };
}

describe('purgeBanners', () => {
  it('without deleteBucket it empties the bucket and keeps it', async () => {
    const s = stub(['a/banner.png', 'b/banner.png']);
    expect(await purgeBanners(s.db)).toEqual({ bucket: 'kept', listed: 2, removed: 2 });
    expect(s.left()).toEqual([]);
    expect(s.calls.deletes).toBe(0);
    // Again, on the empty bucket: still fine, still kept.
    expect(await purgeBanners(s.db)).toEqual({ bucket: 'kept', listed: 0, removed: 0 });
  });

  it('with deleteBucket it removes every file in batches of 100, then the bucket, and reports the counts', async () => {
    const files = Array.from({ length: 250 }, (_, i) => `user${i}/banner.png`).concat(['user0/banner.webp', 'user0/banner.jpg']);
    const s = stub(files);
    expect(await purgeBanners(s.db, true)).toEqual({ bucket: 'deleted', listed: 252, removed: 252 });
    expect(s.calls.removes.map((r) => r.length)).toEqual([100, 100, 52]);
    expect(s.left()).toEqual([]);
    expect(s.calls.deletes).toBe(1);
  });

  it('an empty bucket is deleted with no removal', async () => {
    const s = stub([]);
    expect(await purgeBanners(s.db, true)).toEqual({ bucket: 'deleted', listed: 0, removed: 0 });
    expect(s.calls.removes).toEqual([]);
  });

  it('a bucket already gone is a no-op, not an error', async () => {
    const s = stub(null);
    expect(await purgeBanners(s.db)).toEqual({ bucket: 'absent', listed: 0, removed: 0 });
    expect(await purgeBanners(s.db, true)).toEqual({ bucket: 'absent', listed: 0, removed: 0 });
    expect(s.calls).toEqual({ removes: [], deletes: 0 });
  });

  it('a refused bucket deletion is an error that says to run again', async () => {
    const s = stub(['a/banner.png'], { deleteError: 'The resource you requested is not empty' });
    await expect(purgeBanners(s.db, true)).rejects.toThrow(/run again/);
  });
});
