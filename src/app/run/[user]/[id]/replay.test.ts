import { afterEach, describe, expect, it, vi } from 'vitest';
import { gzip } from '../../../../account/gzip';
import { humanRun, runCfg } from '../../../../account/testing';
import { MAX_LOG_BYTES, encodeLog } from '../../../../account/wire';
import { analyzeStored, type ReplayMessage } from './analyze';
import { replayStored, type ReplayWorker } from './replay';

/** A stand-in worker the test drives: what was posted to it, and whether it was stopped. */
class StubWorker implements ReplayWorker {
  onmessage: ((e: MessageEvent<ReplayMessage>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  onmessageerror: ((e: MessageEvent) => void) | null = null;
  posted: Uint8Array[] = [];
  terminated = false;
  postMessage(m: Uint8Array): void {
    this.posted.push(m);
  }
  terminate(): void {
    this.terminated = true;
  }
  say(m: ReplayMessage): void {
    this.onmessage?.({ data: m } as MessageEvent<ReplayMessage>);
  }
  fail(): void {
    this.onerror?.({ preventDefault() {} } as ErrorEvent);
  }
}

const run = humanRun(runCfg('gridshot', 15000, 3));
const logGz = () => gzip(encodeLog(run.log)!);
/** Lets the promise chains (and a fallback's setTimeout 0) run. */
const settle = () => new Promise((r) => setTimeout(r, 5));

afterEach(() => {
  vi.useRealTimers();
});

describe('replayStored', () => {
  it('posts the log once the worker is ready, answers its analysis, and stops it', async () => {
    const w = new StubWorker();
    const p = replayStored(await logGz(), new AbortController().signal, () => w);
    expect(w.posted).toHaveLength(0);
    w.say({ kind: 'ready' });
    expect(w.posted).toHaveLength(1);
    w.say({ kind: 'done', analysis: await analyzeStored(w.posted[0]) });
    expect((await p)?.result.score).toBe(run.result.score);
    expect(w.terminated).toBe(true);
  });

  it('a worker that says the log failed answers null', async () => {
    const w = new StubWorker();
    const p = replayStored(await logGz(), new AbortController().signal, () => w);
    w.say({ kind: 'ready' });
    w.say({ kind: 'failed' });
    expect(await p).toBeNull();
    expect(w.terminated).toBe(true);
  });

  it('a worker that crashes once it has the log answers null: the log never runs on the page', async () => {
    const w = new StubWorker();
    const p = replayStored(await logGz(), new AbortController().signal, () => w);
    w.say({ kind: 'ready' });
    w.fail();
    expect(await p).toBeNull();
    expect(w.terminated).toBe(true);
  });

  it('a message that cannot be read answers null', async () => {
    const w = new StubWorker();
    const p = replayStored(await logGz(), new AbortController().signal, () => w);
    w.say({ kind: 'ready' });
    w.onmessageerror?.({} as MessageEvent);
    expect(await p).toBeNull();
    expect(w.terminated).toBe(true);
  });

  it('a worker whose script never loads (an error before ready) is replaced by the main thread', async () => {
    const w = new StubWorker();
    const p = replayStored(await logGz(), new AbortController().signal, () => w);
    w.fail();
    expect(w.posted).toHaveLength(0);
    expect(w.terminated).toBe(true);
    expect((await p)?.result.score).toBe(run.result.score);
  });

  it('only a worker that cannot be made at all falls back to the main thread', async () => {
    const p = replayStored(await logGz(), new AbortController().signal, () => {
      throw new Error('no workers here');
    });
    expect((await p)?.result.score).toBe(run.result.score);
  });

  it('a hanging worker is stopped after 10 s and answers null', async () => {
    const gz = await logGz();
    vi.useFakeTimers();
    const w = new StubWorker();
    let answer: unknown = 'pending';
    void replayStored(gz, new AbortController().signal, () => w).then((v) => (answer = v));
    w.say({ kind: 'ready' });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(answer).toBe('pending');
    expect(w.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toBeNull();
    expect(w.terminated).toBe(true);
  });

  it('aborted before it starts: no worker is made', async () => {
    const abort = new AbortController();
    abort.abort();
    const spawn = vi.fn(() => new StubWorker());
    expect(await replayStored(await logGz(), abort.signal, spawn)).toBeNull();
    expect(spawn).not.toHaveBeenCalled();
  });

  it('aborted while the worker runs: the worker is stopped at once', async () => {
    const abort = new AbortController();
    const w = new StubWorker();
    const p = replayStored(await logGz(), abort.signal, () => w);
    w.say({ kind: 'ready' });
    abort.abort();
    expect(w.terminated).toBe(true);
    expect(await p).toBeNull();
    // A late answer changes nothing.
    w.say({ kind: 'failed' });
    await settle();
  });

  it('a blob over MAX_LOG_BYTES is refused before any worker sees it', async () => {
    const spawn = vi.fn(() => new StubWorker());
    expect(await replayStored(new Uint8Array(MAX_LOG_BYTES + 1), new AbortController().signal, spawn)).toBeNull();
    expect(spawn).not.toHaveBeenCalled();
  });
});
