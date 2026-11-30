// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPointerLockInput } from './pointerLock';
import type { InputSink } from './types';

type Opts = { unadjustedMovement: boolean } | undefined;

let lockEl: Element | null = null;

function stubLock(el: HTMLElement, impl: (opts: Opts) => Promise<void>) {
  (el as unknown as { requestPointerLock: (o?: Opts) => Promise<void> }).requestPointerLock = (o) => impl(o);
}

function pointer(type: string, init: { ts: number; dx?: number; dy?: number; button?: number }) {
  const e = new Event(type, { bubbles: true });
  Object.defineProperty(e, 'timeStamp', { value: init.ts });
  Object.assign(e, { movementX: init.dx ?? 0, movementY: init.dy ?? 0, button: init.button ?? 0 });
  return e;
}

function recorder() {
  const log: string[] = [];
  const sink: InputSink = {
    move: (ts, dx, dy) => log.push(`m ${ts} ${dx} ${dy}`),
    down: (ts) => log.push(`d ${ts}`),
  };
  return { log, sink };
}

beforeEach(() => {
  lockEl = null;
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => lockEl });
  (document as unknown as { exitPointerLock: () => void }).exitPointerLock = () => {};
});

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).onpointerrawupdate;
});

describe('createPointerLockInput', () => {
  it('reports raw: true when the request with options resolves', async () => {
    const input = createPointerLockInput();
    const el = document.createElement('div');
    stubLock(el, async () => {});
    expect(await input.lock(el)).toEqual({ locked: true, raw: true });
    input.dispose();
  });

  it('retries without options and reports raw: false when options reject', async () => {
    const input = createPointerLockInput();
    const el = document.createElement('div');
    const calls: Opts[] = [];
    stubLock(el, async (o) => {
      calls.push(o);
      if (o) throw new DOMException('no', 'NotSupportedError');
    });
    expect(await input.lock(el)).toEqual({ locked: true, raw: false });
    expect(calls).toEqual([{ unadjustedMovement: true }, undefined]);
    expect(input.supportsRaw()).toBe(false);
    input.dispose();
  });

  it('fires onLockLost when pointerlockchange shows no lock element', () => {
    const input = createPointerLockInput();
    let n = 0;
    input.onLockLost(() => n++);
    document.dispatchEvent(new Event('pointerlockchange'));
    expect(n).toBe(1);
    lockEl = document.body;
    document.dispatchEvent(new Event('pointerlockchange'));
    expect(n).toBe(1);
    input.dispose();
  });

  it('fires onLockLost when the page becomes hidden', () => {
    const input = createPointerLockInput();
    let n = 0;
    input.onLockLost(() => n++);
    let state = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(n).toBe(0);
    state = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(n).toBe(1);
    input.dispose();
  });

  it('passes pointermove deltas through unchanged and left-button downs to the sink', () => {
    const input = createPointerLockInput();
    const { log, sink } = recorder();
    input.setSink(sink);
    document.dispatchEvent(pointer('pointermove', { ts: 10, dx: 1.5, dy: -2 }));
    document.dispatchEvent(pointer('pointerdown', { ts: 11, button: 0 }));
    document.dispatchEvent(pointer('pointerdown', { ts: 12, button: 2 }));
    expect(log).toEqual(['m 10 1.5 -2', 'd 11']);
    input.dispose();
  });

  it('reads each coalesced sample in order with its own timestamp', () => {
    const input = createPointerLockInput();
    const { log, sink } = recorder();
    input.setSink(sink);
    const e = pointer('pointermove', { ts: 5, dx: 9, dy: 9 });
    Object.assign(e, {
      getCoalescedEvents: () => [
        { timeStamp: 1, movementX: 1, movementY: 0 },
        { timeStamp: 2, movementX: 2, movementY: 0 },
        { timeStamp: 3, movementX: 3, movementY: 0 },
      ],
    });
    document.dispatchEvent(e);
    expect(log).toEqual(['m 1 1 0', 'm 2 2 0', 'm 3 3 0']);
    input.dispose();
  });

  it('listens to pointerrawupdate instead of pointermove when available', () => {
    (window as unknown as Record<string, unknown>).onpointerrawupdate = null;
    const input = createPointerLockInput();
    const { log, sink } = recorder();
    input.setSink(sink);
    document.dispatchEvent(pointer('pointermove', { ts: 1, dx: 1 }));
    document.dispatchEvent(pointer('pointerrawupdate', { ts: 2, dx: 2 }));
    expect(log).toEqual(['m 2 2 0']);
    input.dispose();
  });

  it('measuredHz is about 1000 after 1000 moves over one second', () => {
    const input = createPointerLockInput();
    input.setSink(recorder().sink);
    for (let i = 0; i < 1000; i++) document.dispatchEvent(pointer('pointermove', { ts: i, dx: 1 }));
    expect(input.measuredHz()).toBeGreaterThanOrEqual(990);
    expect(input.measuredHz()).toBeLessThanOrEqual(1001);
    input.dispose();
  });

  it('dispose removes every listener', () => {
    const input = createPointerLockInput();
    const { log, sink } = recorder();
    let lost = 0;
    input.setSink(sink);
    input.onLockLost(() => lost++);
    input.dispose();
    document.dispatchEvent(pointer('pointermove', { ts: 1, dx: 1 }));
    document.dispatchEvent(pointer('pointerdown', { ts: 2 }));
    document.dispatchEvent(new Event('pointerlockchange'));
    expect(log).toEqual([]);
    expect(lost).toBe(0);
  });
});
