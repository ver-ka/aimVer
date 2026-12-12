// The dev server that scripts/stills.mts, scripts/look.mts and scripts/clips.mts start on port 3100 (nothing else may be
// listening there: not the browser suite, which uses the same port). Node runs this file as it is
// (type stripping), so it imports no module of the app.

import { spawn, type ChildProcess } from 'node:child_process';

export const PORT = 3100;
const SERVER_MS = 120_000;

export async function answers(origin: string): Promise<boolean> {
  try {
    await fetch(origin, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
}

/** `next dev` in its own process group, so stopping the group stops its workers too; keyless, as the browser suite runs it. */
export function startServer(origin: string): { child: ChildProcess; log: string[] } {
  const child = spawn('npx', ['next', 'dev', '-p', String(PORT)], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, URL: origin, NEXT_PUBLIC_SUPABASE_URL: '', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '', SUPABASE_SECRET_KEY: '' },
  });
  const log: string[] = [];
  const keep = (b: Buffer) => log.push(b.toString());
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);
  return { child, log };
}

/** Stops the server's whole process group (npx, next and its workers). */
export function stopServer(child: ChildProcess): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    // already gone
  }
}

export async function waitUntilUp(origin: string, child: ChildProcess): Promise<void> {
  const until = Date.now() + SERVER_MS;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`next dev exited with ${child.exitCode}`);
    if (await answers(origin)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`next dev did not answer on ${origin} within ${SERVER_MS / 1000} s`);
}
