import { afterEach, describe, expect, it, vi } from 'vitest';
import { withDb } from './db';

interface FakeDb {
  closed: number;
  onversionchange: (() => void) | null;
  close: () => void;
  objectStoreNames: { contains: () => boolean };
  createObjectStore: () => void;
}

function fakeDb(): FakeDb {
  const db: FakeDb = {
    closed: 0,
    onversionchange: null,
    close: () => void db.closed++,
    objectStoreNames: { contains: () => true },
    createObjectStore: () => undefined,
  };
  return db;
}

type Req = { result: FakeDb; error?: Error; [k: string]: unknown };

function stubOpen(script: (req: Req) => void): FakeDb {
  const db = fakeDb();
  vi.stubGlobal('indexedDB', {
    open: () => {
      const req: Req = { result: db };
      setTimeout(() => script(req), 0);
      return req;
    },
  });
  return db;
}

const call = (req: Req, name: string): void => (req[name] as (() => void) | undefined)?.();

describe('db open', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('closes a connection that arrives after the open was reported blocked', async () => {
    const db = stubOpen((req) => {
      call(req, 'onblocked');
      setTimeout(() => call(req, 'onsuccess'), 0);
    });
    expect(await withDb('fallback', async () => 'opened')).toBe('fallback');
    await new Promise((r) => setTimeout(r, 10));
    expect(db.closed).toBe(1);
  });

  it('makes a handed-out connection close itself on versionchange', async () => {
    const db = stubOpen((req) => call(req, 'onsuccess'));
    await withDb('fallback', async (d) => {
      expect(d).toBe(db);
      expect(db.closed).toBe(0);
      db.onversionchange?.();
      expect(db.closed).toBe(1);
      return 'ok';
    });
  });

  it('resolves the fallback when the upgrade fails', async () => {
    stubOpen((req) => {
      call(req, 'onupgradeneeded');
      req.error = new Error('upgrade failed');
      call(req, 'onerror');
    });
    expect(await withDb('fallback', async () => 'opened')).toBe('fallback');
  });
});
