// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPointerLockInput } from './pointerLock';
import type { InputSink, InputSource } from './types';

type Opts = { unadjustedMovement: boolean } | undefined;

let lockEl: Element | null = null;

function stubLock(el: HTMLElement, impl: (opts: Opts) => Promise<void>) {
  (el as unknown as { requestPointerLock: (o?: Opts) => Promise<void> }).requestPointerLock = (o) => impl(o);
}

function pointer(type: string, init: { ts: number; dx?: number; dy?: number; button?: number; pointerType?: string }) {
  const e = new Event(type, { bubbles: true });
  Object.defineProperty(e, 'timeStamp', { value: init.ts });
  Object.assign(e, { movementX: init.dx ?? 0, movementY: init.dy ?? 0, button: init.button ?? 0 });
  if (init.pointerType !== undefined) Object.assign(e, { pointerType: init.pointerType });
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

  it('does not retry or remember a SecurityError; the next attempt asks for raw again', async () => {
    const input = createPointerLockInput();
    const el = document.createElement('div');
    const calls: Opts[] = [];
    let fail = true;
    stubLock(el, async (o) => {
      calls.push(o);
      if (fail) throw new DOMException('esc', 'SecurityError');
    });
    expect(await input.lock(el)).toEqual({ locked: false, raw: false });
    expect(calls).toEqual([{ unadjustedMovement: true }]);
    fail = false;
    expect(await input.lock(el)).toEqual({ locked: true, raw: true });
    expect(calls[1]).toEqual({ unadjustedMovement: true });
    input.dispose();
  });

  it('resolves immediately on the no-promise path when already locked', async () => {
    const input = createPointerLockInput();
    const el = document.createElement('div');
    (el as unknown as { requestPointerLock: () => void }).requestPointerLock = () => {};
    lockEl = el;
    expect(await input.lock(el)).toEqual({ locked: true, raw: false });
    input.dispose();
  });

  it('passes pointermove deltas through unchanged', () => {
    const input = createPointerLockInput();
    const { log, sink } = recorder();
    input.setSink(sink);
    document.dispatchEvent(pointer('pointermove', { ts: 10, dx: 1.5, dy: -2 }));
    expect(log).toEqual(['m 10 1.5 -2']);
    input.dispose();
  });

  describe('clicks', () => {
    async function locked() {
      const input = createPointerLockInput();
      const el = document.createElement('div');
      stubLock(el, async () => {
        lockEl = el;
      });
      const { log, sink } = recorder();
      input.setSink(sink);
      await input.lock(el);
      return { input, log, el };
    }

    it('delivers left mouse presses while locked to the locked element', async () => {
      const { input, log } = await locked();
      document.dispatchEvent(pointer('pointerdown', { ts: 11, button: 0, pointerType: 'mouse' }));
      document.dispatchEvent(pointer('pointerdown', { ts: 12, button: 0 }));
      expect(log).toEqual(['d 11', 'd 12']);
      input.dispose();
    });

    it('ignores other buttons, touch and pen', async () => {
      const { input, log } = await locked();
      document.dispatchEvent(pointer('pointerdown', { ts: 1, button: 2, pointerType: 'mouse' }));
      document.dispatchEvent(pointer('pointerdown', { ts: 2, button: 0, pointerType: 'touch' }));
      document.dispatchEvent(pointer('pointerdown', { ts: 3, button: 0, pointerType: 'pen' }));
      expect(log).toEqual([]);
      input.dispose();
    });

    it('ignores presses when not locked or locked to another element', async () => {
      const { input, log } = await locked();
      lockEl = null;
      document.dispatchEvent(pointer('pointerdown', { ts: 1, button: 0 }));
      lockEl = document.body;
      document.dispatchEvent(pointer('pointerdown', { ts: 2, button: 0 }));
      expect(log).toEqual([]);
      input.dispose();
    });
  });

  describe('coalesced samples', () => {
    const kid = (ts: number, dx: number, dy = 0) => ({ timeStamp: ts, movementX: dx, movementY: dy });
    function run(parent: { dx: number; dy: number }, kids: unknown[], sinkOverride?: (i: InputSource) => InputSink) {
      const input = createPointerLockInput();
      const { log, sink } = recorder();
      input.setSink(sinkOverride ? sinkOverride(input) : sink);
      const e = pointer('pointermove', { ts: 5, dx: parent.dx, dy: parent.dy });
      Object.assign(e, { getCoalescedEvents: () => kids });
      document.dispatchEvent(e);
      input.dispose();
      return log;
    }

    it('emits each sample with its own timestamp, not the parent', () => {
      expect(run({ dx: 6, dy: 0 }, [kid(1, 1), kid(2, 2), kid(3, 3)])).toEqual(['m 1 1 0', 'm 2 2 0', 'm 3 3 0']);
    });

    it('emits the parent once when the coalesced list is empty', () => {
      expect(run({ dx: 4, dy: 2 }, [])).toEqual(['m 5 4 2']);
    });

    it('emits the parent once when samples are all zero but the parent moved', () => {
      expect(run({ dx: 4, dy: 0 }, [kid(1, 0), kid(2, 0)])).toEqual(['m 5 4 0']);
    });

    it('keeps the samples when parent and samples are both zero', () => {
      expect(run({ dx: 0, dy: 0 }, [kid(1, 0), kid(2, 0)])).toEqual(['m 1 0 0', 'm 2 0 0']);
    });

    it('delivers the whole list even if the sink detaches itself mid-event', () => {
      const log: string[] = [];
      const out = run({ dx: 6, dy: 0 }, [kid(1, 1), kid(2, 2), kid(3, 3)], (input) => ({
        move: (ts, dx, dy) => {
          log.push(`m ${ts} ${dx} ${dy}`);
          input.setSink(null);
        },
        down: () => {},
      }));
      expect(out).toEqual([]);
      expect(log).toEqual(['m 1 1 0', 'm 2 2 0', 'm 3 3 0']);
    });

    it('does not throw when the sink disposes the source mid-event', () => {
      let n = 0;
      run({ dx: 3, dy: 0 }, [kid(1, 1), kid(2, 2)], (input) => ({
        move: () => {
          n++;
          input.dispose();
        },
        down: () => {},
      }));
      expect(n).toBe(2);
    });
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

  describe('measuredHz', () => {
    it('is about 1000 after 1000 moves over one second', () => {
      let t = 999;
      const input = createPointerLockInput(() => t);
      input.setSink(recorder().sink);
      for (let i = 0; i < 1000; i++) document.dispatchEvent(pointer('pointermove', { ts: i, dx: 1 }));
      expect(input.measuredHz()).toBe(1000);
      t = 1499;
      expect(input.measuredHz()).toBe(500);
      input.dispose();
    });

    it('falls to 0 after the mouse stops', () => {
      let t = 999;
      const input = createPointerLockInput(() => t);
      input.setSink(recorder().sink);
      for (let i = 0; i < 1000; i++) document.dispatchEvent(pointer('pointermove', { ts: i, dx: 1 }));
      t = 5000;
      expect(input.measuredHz()).toBe(0);
      input.dispose();
    });
  });

  describe('dispose', () => {
    it('removes every listener it added, including a pending lock request', async () => {
      const added: [string, unknown][] = [];
      const removed: [string, unknown][] = [];
      const add = vi.spyOn(document, 'addEventListener').mockImplementation((t, h) => {
        added.push([t, h]);
      });
      const rem = vi.spyOn(document, 'removeEventListener').mockImplementation((t, h) => {
        removed.push([t, h]);
      });
      const winAdd = vi.spyOn(window, 'addEventListener');
      try {
        const input = createPointerLockInput();
        input.setSink(recorder().sink);
        input.onLockLost(() => {});
        const el = document.createElement('div');
        (el as unknown as { requestPointerLock: () => void }).requestPointerLock = () => {}; // never settles
        void input.lock(el);
        await Promise.resolve();
        expect(added.map((a) => a[0])).toContain('pointerlockerror');
        input.dispose();
        for (const pair of added) {
          expect(removed.some((r) => r[0] === pair[0] && r[1] === pair[1]), String(pair[0])).toBe(true);
        }
        expect(winAdd).not.toHaveBeenCalled();
      } finally {
        add.mockRestore();
        rem.mockRestore();
        winAdd.mockRestore();
      }
    });

    it('stops delivering after dispose', () => {
      const input = createPointerLockInput();
      const { log, sink } = recorder();
      input.setSink(sink);
      input.dispose();
      document.dispatchEvent(pointer('pointermove', { ts: 1, dx: 1 }));
      expect(log).toEqual([]);
    });
  });
});
