// An in-memory Postgres (PGlite) with Supabase's roles and auth stubbed (stub.sql) and every
// migration applied, for testing the schema and its row-level security without Docker.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

type Role = 'anon' | 'authenticated' | 'service_role';
const ROLES: readonly Role[] = ['anon', 'authenticated', 'service_role'];

export interface Db {
  /** Runs one statement as the superuser. */
  sql<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  /** Runs several statements as the superuser (a migration file's, say). */
  exec(text: string): Promise<void>;
  /** Runs `fn` in one transaction as `role`, with auth.uid() = `uid` (null when absent). */
  as<T>(who: { role: Role; uid?: string }, fn: (q: Db['sql']) => Promise<T>): Promise<T>;
  /** A row in auth.users; returns its id. */
  addUser(): Promise<string>;
  /** Empties every table but the ones the migrations seed (realtime.messages too). */
  reset(): Promise<void>;
  close(): Promise<void>;
}

const DIR = fileURLToPath(new URL('..', import.meta.url));
/** Tables the migrations fill; reset keeps their rows. */
const SEEDED = new Set(['public.reserved_handles', 'storage.buckets']);

/**
 * PGlite in memory: stub.sql, then every file of supabase/migrations in name order; with `through` (a
 * file's name), only those up to and including it, as the database stood before the later ones.
 * `before` names files (paths from supabase/) to run just before a migration, as a database that
 * once ran an earlier draft of it would have.
 */
export async function openDb(opts: { before?: Record<string, readonly string[]>; through?: string } = {}): Promise<Db> {
  const migrations = join(DIR, 'migrations');
  const files = readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort();
  const { through } = opts;
  if (through !== undefined && !files.includes(through)) throw new Error(`no migration ${through}`);
  const pg = new PGlite();
  await pg.exec(readFileSync(join(DIR, 'tests', 'stub.sql'), 'utf8'));
  for (const f of through === undefined ? files : files.filter((name) => name <= through)) {
    for (const extra of opts.before?.[f] ?? []) await pg.exec(readFileSync(join(DIR, extra), 'utf8'));
    await pg.exec(readFileSync(join(migrations, f), 'utf8'));
  }

  const sql: Db['sql'] = async <T>(text: string, params?: unknown[]) => (await pg.query<T>(text, params)).rows;

  return {
    sql,
    exec: async (text) => {
      await pg.exec(text);
    },
    as: (who, fn) => {
      if (!ROLES.includes(who.role)) throw new Error(`unknown role ${who.role}`);
      return pg.transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [who.uid ?? '']);
        await tx.exec(`set local role ${who.role}`);
        return fn(async <T>(text: string, params?: unknown[]) => (await tx.query<T>(text, params)).rows);
      });
    },
    addUser: async () => (await sql<{ id: string }>(`insert into auth.users default values returning id`))[0].id,
    reset: async () => {
      const tables = await sql<{ name: string }>(
        `select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname in ('public', 'auth', 'storage', 'realtime')`,
      );
      const names = tables.map((t) => t.name).filter((n) => !SEEDED.has(n));
      if (names.length) await pg.exec(`truncate ${names.join(', ')} cascade`);
    },
    close: () => pg.close(),
  };
}
