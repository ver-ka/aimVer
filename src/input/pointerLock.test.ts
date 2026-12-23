// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RAW_ZERO_LIMIT, RELOCK_MS, createPointerLockInput } from './pointerLock';
import type { InputSink, InputSource } from './types';

type Opts = { unadjustedMovement: boolean } | undefined;

let lockEl: Element | null = null;

function stubLock(el: HTMLElement, impl: (opts: Opts) => Promise<void>) {
  (el as unknown as { requestPointerLock: (o?: Opts) => Promise<void> }).requestPointerLock = (o) => impl(o);
}

function pointer(type: string, init: { ts: number; dx?: number; dy?: number; button?: number; buttons?: number; pointerType?: string }) {
  const e = new Event(type, { bubbles: true });
  Object.defineProperty(e, 'timeStamp', { value: init.ts });
  Object.assign(e, { movementX: init.dx ?? 0, movementY: init.dy ?? 0, button: init.button ?? 0 });
  if (init.buttons !== undefined) Object.assign(e, { buttons: init.buttons });
  if (init.pointerType !== undefined) Object.assign(e, { pointerType: init.pointerType });
  return e;
}

function recorder() {
  const log: string[] = [];
  const sink: InputSink = {
    move: (ts, dx, dy) => log.push(`m ${ts} ${dx} ${dy}`),
    down: (ts) => log.push(`d ${ts}`),
    up: (ts) => log.push(`u ${ts}`),
  };
  return { log, sink };
}

async function grant(input: InputSource): Promise<void> {
  const el = document.createElement('div');
  stubLock(el, async () => {
    lockEl = el;
  });
  await input.lock(el);
}

beforeEach(() => {
  lockEl = null;
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => lockEl });
  (document as unknown as { exitPointerLock: () => void }).exitPointerLock = () => {};
});

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).onpointerrawupdate;
});

// Net listeners on the document per event type, counted through add and remove.
function watch() {
  const live = new Map<string, Set<unknown>>();
  const add = document.addEventListener.bind(document);
  const rem = document.removeEventListener.bind(document);
  let adds = 0;
  const a = vi.spyOn(document, 'addEventListener').mockImplementation((t: string, h: EventListenerOrEventListenerObject, o?: boolean | AddEventListenerOptions) => {
    adds++;
    if (!live.has(t)) live.set(t, new Set());
    live.get(t)!.add(h);
    add(t, h, o);
  });
  const r = vi.spyOn(document, 'removeEventListener').mockImplementation((t: string, h: EventListenerOrEventListenerObject, o?: boolean | EventListenerOptions) => {
    live.get(t)?.delete(h);
    rem(t, h, o);
  });
  return {
    n: (t: string) => live.get(t)?.size ?? 0,
    moves: () => (live.get('pointermove')?.size ?? 0) + (live.get('pointerrawupdate')?.size ?? 0),
    downs: () => live.get('pointerdown')?.size ?? 0,
    ups: () => live.get('pointerup')?.size ?? 0,
    adds: () => adds,
    restore: () => {
      a.mockRestore();
      r.mockRestore();
    },
  };
}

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

  it('releases a held lock when the page becomes hidden, and asks for nothing when none is held', () => {
    const input = createPointerLockInput();
    input.onLockLost(() => undefined);
    const exit = vi.fn();
    const hadExit = Object.getOwnPropertyDescriptor(document, 'exitPointerLock');
    const hadEl = Object.getOwnPropertyDescriptor(document, 'pointerLockElement');
    let held: Element | null = null;
    Object.defineProperty(document, 'exitPointerLock', { configurable: true, value: exit });
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => held });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      expect(exit).not.toHaveBeenCalled();
      held = document.body;
      document.dispatchEvent(new Event('visibilitychange'));
      expect(exit).toHaveBeenCalledTimes(1);
    } finally {
      if (hadExit) Object.defineProperty(document, 'exitPointerLock', hadExit);
      else delete (document as { exitPointerLock?: unknown }).exitPointerLock;
      if (hadEl) Object.defineProperty(document, 'pointerLockElement', hadEl);
      else delete (document as { pointerLockElement?: unknown }).pointerLockElement;
      input.dispose();
    }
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

  describe('a lock asked for right after Escape', () => {
    let clock = 0;
    beforeEach(() => {
      clock = 1000;
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    /** An input whose lock was just lost, and an element that refuses until `clock` reaches `opens`. */
    async function escaped(opens: number) {
      const input = createPointerLockInput(() => clock);
      await grant(input);
      lockEl = null;
      document.dispatchEvent(new Event('pointerlockchange'));
      const el = document.createElement('div');
      let calls = 0;
      stubLock(el, async () => {
        calls++;
        if (clock < opens) throw new DOMException('esc', 'SecurityError');
        lockEl = el;
      });
      const pass = async (ms: number) => {
        await vi.advanceTimersByTimeAsync(0); // the refusal lands before the clock moves
        clock += ms;
        await vi.advanceTimersByTimeAsync(ms);
      };
      return { input, el, pass, calls: () => calls };
    }

    it('waits the refusal out and locks on the same click', async () => {
      const { input, el, pass, calls } = await escaped(1000 + 1250);
      clock += 200;
      const p = input.lock(el);
      await pass(RELOCK_MS - 200);
      expect(await p).toEqual({ locked: true, raw: true });
      expect(calls()).toBe(2);
      input.dispose();
    });

    it('asks once more only, then says it was refused', async () => {
      const { input, el, pass, calls } = await escaped(Infinity);
      const p = input.lock(el);
      await pass(RELOCK_MS);
      expect(await p).toEqual({ locked: false, raw: false });
      expect(calls()).toBe(2);
      input.dispose();
    });

    it('a refusal long after the last lock is final at once', async () => {
      const { input, el, calls } = await escaped(Infinity);
      clock += RELOCK_MS;
      expect((await input.lock(el)).locked).toBe(false);
      expect(calls()).toBe(1);
      input.dispose();
    });

    it.each(['unlock', 'dispose'] as const)('%s during the wait ends it: the mouse is not taken later', async (how) => {
      const { input, el, pass, calls } = await escaped(0);
      stubLock(el, async () => {
        throw new DOMException('esc', 'SecurityError');
      });
      const p = input.lock(el);
      await pass(100);
      let later = 0;
      stubLock(el, async () => {
        later++;
      });
      input[how]();
      await pass(RELOCK_MS);
      expect((await p).locked).toBe(false);
      expect([later, calls()]).toEqual([0, 0]);
      input.dispose();
    });
  });

  it('resolves immediately on the no-promise path when already locked', async () => {
    const input = createPointerLockInput();
    const el = document.createElement('div');
    (el as unknown as { requestPointerLock: () => void }).requestPointerLock = () => {};
    lockEl = el;
    expect(await input.lock(el)).toEqual({ locked: true, raw: false });
    input.dispose();
  });

  it('passes pointermove deltas through unchanged', async () => {
    const input = createPointerLockInput();
    await grant(input);
    const { log, sink } = recorder();
    input.setSink(sink);
    document.dispatchEvent(pointer('pointermove', { ts: 10, dx: 1.5, dy: -2 }));
    expect(log).toEqual(['m 10 1.5 -2']);
    input.dispose();
  });

  describe('lock gating', () => {
    it('drops movement and clicks from before the grant, delivers them after, drops them after loss', async () => {
      const input = createPointerLockInput();
      const { log, sink } = recorder();
      input.setSink(sink);
      const el = document.createElement('div');
      let grantLock: () => void = () => {};
      (el as unknown as { requestPointerLock: () => Promise<void> }).requestPointerLock = () =>
        new Promise<void>((resolve) => {
          grantLock = () => {
            lockEl = el;
            resolve();
          };
        });
      const pending = input.lock(el);
      document.dispatchEvent(pointer('pointermove', { ts: 1, dx: 500, dy: 500 }));
      document.dispatchEvent(pointer('pointerdown', { ts: 2, button: 0 }));
      expect(log).toEqual([]);
      grantLock();
      await pending;
      document.dispatchEvent(pointer('pointermove', { ts: 3, dx: 3, dy: 1 }));
      document.dispatchEvent(pointer('pointerdown', { ts: 4, button: 0 }));
      expect(log).toEqual(['m 3 3 1', 'd 4']);
      lockEl = null;
      document.dispatchEvent(new Event('pointerlockchange'));
      document.dispatchEvent(pointer('pointermove', { ts: 5, dx: 9, dy: 9 }));
      document.dispatchEvent(pointer('pointerdown', { ts: 6, button: 0 }));
      expect(log).toEqual(['m 3 3 1', 'd 4']);
      input.dispose();
    });

    it('does not drop the first movement event after the grant (Chromium reports it correctly)', async () => {
      const input = createPointerLockInput();
      const { log, sink } = recorder();
      input.setSink(sink);
      await grant(input);
      document.dispatchEvent(pointer('pointermove', { ts: 1, dx: 3, dy: 1 }));
      document.dispatchEvent(pointer('pointermove', { ts: 2, dx: 3, dy: 1 }));
      expect(log).toEqual(['m 1 3 1', 'm 2 3 1']);
      input.dispose();
    });

    it('ignores movement when locked to a different element', async () => {
      const input = createPointerLockInput();
      const { log, sink } = recorder();
      input.setSink(sink);
      await grant(input);
      lockEl = document.body;
      document.dispatchEvent(pointer('pointermove', { ts: 1, dx: 1, dy: 1 }));
      expect(log).toEqual([]);
      input.dispose();
    });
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

    it('delivers left mouse releases while locked, after their press', async () => {
      const { input, log } = await locked();
      document.dispatchEvent(pointer('pointerdown', { ts: 11, button: 0, pointerType: 'mouse' }));
      document.dispatchEvent(pointer('pointerup', { ts: 15, button: 0, pointerType: 'mouse' }));
      document.dispatchEvent(pointer('pointerup', { ts: 16, button: 0 }));
      expect(log).toEqual(['d 11', 'u 15', 'u 16']);
      input.dispose();
    });

    it('ignores releases of other buttons, touch and pen, and releases while not locked, when no left press is held', async () => {
      const { input, log } = await locked();
      document.dispatchEvent(pointer('pointerup', { ts: 1, button: 2, pointerType: 'mouse' }));
      document.dispatchEvent(pointer('pointerup', { ts: 2, button: 0, pointerType: 'touch' }));
      document.dispatchEvent(pointer('pointerup', { ts: 3, button: 0, pointerType: 'pen' }));
      lockEl = null;
      document.dispatchEvent(pointer('pointerup', { ts: 4, button: 0 }));
      lockEl = document.body;
      document.dispatchEvent(pointer('pointerup', { ts: 5, button: 0 }));
      expect(log).toEqual([]);
      input.dispose();
    });

    it('chord: left, right, left up (a move with buttons 2), right up gives one up at the move', async () => {
      const { input, log } = await locked();
      document.dispatchEvent(pointer('pointerdown', { ts: 1, button: 0, buttons: 1, pointerType: 'mouse' }));
      document.dispatchEvent(pointer('pointermove', { ts: 2, button: 2, buttons: 3, pointerType: 'mouse' }));
      document.dispatchEvent(pointer('pointermove', { ts: 3, button: 0, buttons: 2, pointerType: 'mouse' }));
      document.dispatchEvent(pointer('pointerup', { ts: 4, button: 2, buttons: 0, pointerType: 'mouse' }));
      expect(log.filter((l) => l[0] === 'u')).toEqual(['u 3']);
      expect(log.filter((l) => l[0] === 'd')).toEqual(['d 1']);
      input.dispose();
    });

    it('chord: left, right, right up, left up gives one up at the final pointerup', async () => {
      const { input, log } = await locked();
      document.dispatchEvent(pointer('pointerdown', { ts: 1, button: 0, buttons: 1, pointerType: 'mouse' }));
      document.dispatchEvent(pointer('pointermove', { ts: 2, button: 2, buttons: 3, pointerType: 'mouse' }));
      document.dispatchEvent(pointer('pointermove', { ts: 3, button: 2, buttons: 1, pointerType: 'mouse' }));
      document.dispatchEvent(pointer('pointerup', { ts: 4, button: 0, buttons: 0, pointerType: 'mouse' }));
      expect(log.filter((l) => l[0] === 'u')).toEqual(['u 4']);
      input.dispose();
    });

    it('a move with buttons undefined does nothing to a held press', async () => {
      const { input, log } = await locked();
      document.dispatchEvent(pointer('pointerdown', { ts: 1, button: 0, pointerType: 'mouse' }));
      document.dispatchEvent(pointer('pointermove', { ts: 2, button: 2, pointerType: 'mouse' }));
      expect(log.filter((l) => l[0] === 'u')).toEqual([]);
      input.dispose();
    });

    it('a plain left click gives one down and one up', async () => {
      const { input, log } = await locked();
      document.dispatchEvent(pointer('pointerdown', { ts: 1, button: 0, buttons: 1, pointerType: 'mouse' }));
      document.dispatchEvent(pointer('pointermove', { ts: 2, button: -1, buttons: 1, pointerType: 'mouse' }));
      document.dispatchEvent(pointer('pointerup', { ts: 3, button: 0, buttons: 0, pointerType: 'mouse' }));
      document.dispatchEvent(pointer('pointermove', { ts: 4, button: -1, buttons: 0, pointerType: 'mouse' }));
      expect(log.filter((l) => l[0] !== 'm')).toEqual(['d 1', 'u 3']);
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
    async function run(parent: { dx: number; dy: number }, kids: unknown[], sinkOverride?: (i: InputSource) => InputSink) {
      const input = createPointerLockInput();
      await grant(input);
      const { log, sink } = recorder();
      input.setSink(sinkOverride ? sinkOverride(input) : sink);
      const e = pointer('pointermove', { ts: 5, dx: parent.dx, dy: parent.dy });
      Object.assign(e, { getCoalescedEvents: () => kids });
      document.dispatchEvent(e);
      input.dispose();
      return log;
    }

    it('emits each sample with its own timestamp, not the parent', async () => {
      expect(await run({ dx: 6, dy: 0 }, [kid(1, 1), kid(2, 2), kid(3, 3)])).toEqual(['m 1 1 0', 'm 2 2 0', 'm 3 3 0']);
    });

    it('emits the parent once when the coalesced list is empty', async () => {
      expect(await run({ dx: 4, dy: 2 }, [])).toEqual(['m 5 4 2']);
    });

    it('emits the parent once when samples are all zero but the parent moved', async () => {
      expect(await run({ dx: 4, dy: 0 }, [kid(1, 0), kid(2, 0)])).toEqual(['m 5 4 0']);
    });

    it('keeps the samples when parent and samples are both zero', async () => {
      expect(await run({ dx: 0, dy: 0 }, [kid(1, 0), kid(2, 0)])).toEqual(['m 1 0 0', 'm 2 0 0']);
    });

    it('delivers the whole list even if the sink detaches itself mid-event', async () => {
      const log: string[] = [];
      const out = await run({ dx: 6, dy: 0 }, [kid(1, 1), kid(2, 2), kid(3, 3)], (input) => ({
        move: (ts, dx, dy) => {
          log.push(`m ${ts} ${dx} ${dy}`);
          input.setSink(null);
        },
        down: () => {},
        up: () => {},
      }));
      expect(out).toEqual([]);
      expect(log).toEqual(['m 1 1 0', 'm 2 2 0', 'm 3 3 0']);
    });

    it('does not throw when the sink disposes the source mid-event', async () => {
      let n = 0;
      await run({ dx: 3, dy: 0 }, [kid(1, 1), kid(2, 2)], (input) => ({
        move: () => {
          n++;
          input.dispose();
        },
        down: () => {},
        up: () => {},
      }));
      expect(n).toBe(2);
    });
  });

  it('listens to pointerrawupdate instead of pointermove when available', async () => {
    (window as unknown as Record<string, unknown>).onpointerrawupdate = null;
    const input = createPointerLockInput();
    await grant(input);
    const { log, sink } = recorder();
    input.setSink(sink);
    document.dispatchEvent(pointer('pointermove', { ts: 1, dx: 1 }));
    document.dispatchEvent(pointer('pointerrawupdate', { ts: 2, dx: 2 }));
    expect(log).toEqual(['m 2 2 0']);
    input.dispose();
  });

  describe('listeners follow the lock', () => {
    let w: ReturnType<typeof watch>;
    beforeEach(() => {
      w = watch();
    });
    afterEach(() => {
      w.restore();
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    });

    function pendingLock(input: InputSource) {
      const el = document.createElement('div');
      let grantLock: () => void = () => {};
      let refuse: (e: unknown) => void = () => {};
      (el as unknown as { requestPointerLock: () => Promise<void> }).requestPointerLock = () =>
        new Promise<void>((resolve, reject) => {
          grantLock = () => {
            lockEl = el;
            resolve();
          };
          refuse = reject;
        });
      const result = input.lock(el);
      return { el, result, grant: () => grantLock(), refuse: (e: unknown) => refuse(e) };
    }
    const lockChange = () => document.dispatchEvent(new Event('pointerlockchange'));

    it('no move listener before the first lock', () => {
      const input = createPointerLockInput();
      input.setSink(recorder().sink);
      input.onLockLost(() => {});
      expect(w.moves()).toBe(0);
      expect(w.downs()).toBe(0);
      expect(w.ups()).toBe(0);
      expect(w.n('pointerlockchange')).toBe(1);
      expect(w.n('visibilitychange')).toBe(1);
      input.dispose();
    });

    it('the move listener goes when the lock does, and returns with the next lock', async () => {
      const input = createPointerLockInput();
      const { log, sink } = recorder();
      input.setSink(sink);
      await grant(input);
      expect([w.moves(), w.downs(), w.ups()]).toEqual([1, 1, 1]);
      lockEl = null; // Escape
      lockChange();
      expect([w.moves(), w.downs(), w.ups()]).toEqual([0, 0, 0]);
      expect(w.n('pointerlockchange')).toBe(1);
      document.dispatchEvent(pointer('pointermove', { ts: 1, dx: 5 }));
      expect(log).toEqual([]);
      await grant(input); // clicking back in
      expect([w.moves(), w.downs()]).toEqual([1, 1]);
      document.dispatchEvent(pointer('pointermove', { ts: 2, dx: 7 }));
      document.dispatchEvent(pointer('pointerdown', { ts: 3, button: 0 }));
      expect(log).toEqual(['m 2 7 0', 'd 3']);
      input.dispose();
    });

    it('a lock change to none while a lock() is pending leaves the move listener attached', async () => {
      const input = createPointerLockInput();
      const { log, sink } = recorder();
      input.setSink(sink);
      await grant(input);
      lockEl = null; // Escape; the old lock's event is queued
      const p = pendingLock(input); // the click back in
      expect(w.moves()).toBe(1);
      lockChange(); // the stale event from the old lock arrives
      expect(w.moves()).toBe(1);
      expect(w.downs()).toBe(1);
      p.grant();
      lockChange(); // the new lock lands
      await p.result;
      expect(w.moves()).toBe(1);
      document.dispatchEvent(pointer('pointermove', { ts: 4, dx: 2 }));
      expect(log).toEqual(['m 4 2 0']);
      input.dispose();
    });

    it('onLockLost still fires for a stale lock change while a lock() is pending', async () => {
      const input = createPointerLockInput();
      let n = 0;
      input.onLockLost(() => n++);
      const p = pendingLock(input);
      lockChange();
      expect(n).toBe(1);
      p.grant();
      await p.result;
      input.dispose();
    });

    it('a move or click between lock() and the grant is dropped, then delivered once the lock lands', async () => {
      const input = createPointerLockInput();
      const { log, sink } = recorder();
      input.setSink(sink);
      const p = pendingLock(input);
      expect(w.moves()).toBe(1);
      document.dispatchEvent(pointer('pointermove', { ts: 1, dx: 9 }));
      document.dispatchEvent(pointer('pointerdown', { ts: 2, button: 0 }));
      expect(log).toEqual([]);
      p.grant();
      lockChange();
      document.dispatchEvent(pointer('pointermove', { ts: 3, dx: 1 }));
      document.dispatchEvent(pointer('pointerdown', { ts: 4, button: 0 }));
      await p.result;
      expect(log).toEqual(['m 3 1 0', 'd 4']);
      expect(w.moves()).toBe(1);
      input.dispose();
    });

    it('the click that asks for the lock has its own mouse down dropped, as before', () => {
      const input = createPointerLockInput();
      const { log, sink } = recorder();
      input.setSink(sink);
      const el = document.createElement('div');
      stubLock(el, async () => {});
      document.addEventListener('pointerdown', () => void input.lock(el), { once: true });
      document.dispatchEvent(pointer('pointerdown', { ts: 1, button: 0 }));
      expect(log).toEqual([]);
      expect(w.moves()).toBe(1);
      input.dispose();
    });

    it('a refused lock removes the move listener, and the next click puts it back', async () => {
      const input = createPointerLockInput();
      const { log, sink } = recorder();
      input.setSink(sink);
      const p = pendingLock(input);
      p.refuse(new DOMException('too soon', 'SecurityError'));
      expect(await p.result).toEqual({ locked: false, raw: false });
      expect([w.moves(), w.downs()]).toEqual([0, 0]);
      expect(w.n('pointerlockchange')).toBe(1);
      await grant(input);
      expect(w.moves()).toBe(1);
      document.dispatchEvent(pointer('pointermove', { ts: 1, dx: 4 }));
      expect(log).toEqual(['m 1 4 0']);
      input.dispose();
    });

    it('a refusal on the no-promise path (pointerlockerror) also removes it', async () => {
      const input = createPointerLockInput();
      const el = document.createElement('div');
      (el as unknown as { requestPointerLock: () => void }).requestPointerLock = () => {};
      const p = input.lock(el);
      expect(w.moves()).toBe(1);
      document.dispatchEvent(new Event('pointerlockerror'));
      expect((await p).locked).toBe(false);
      expect(w.moves()).toBe(0);
      input.dispose();
    });

    it('a refusal while a newer lock() is pending leaves the listener for that one', async () => {
      const input = createPointerLockInput();
      const first = pendingLock(input);
      const second = pendingLock(input);
      first.refuse(new DOMException('no', 'SecurityError'));
      await first.result;
      expect(w.moves()).toBe(1);
      second.grant();
      await second.result;
      expect(w.moves()).toBe(1);
      input.dispose();
    });

    it('the raw fallback keeps one listener through both requests', async () => {
      const input = createPointerLockInput();
      const { log, sink } = recorder();
      input.setSink(sink);
      const el = document.createElement('div');
      stubLock(el, async (o) => {
        expect(w.moves()).toBe(1);
        if (o) throw new DOMException('no', 'NotSupportedError');
        lockEl = el;
      });
      expect(await input.lock(el)).toEqual({ locked: true, raw: false });
      expect(w.moves()).toBe(1);
      document.dispatchEvent(pointer('pointermove', { ts: 1, dx: 2 }));
      expect(log).toEqual(['m 1 2 0']);
      input.dispose();
    });

    it('unlock() removes the move listener, and is harmless when nothing is locked', async () => {
      const input = createPointerLockInput();
      input.unlock();
      expect(w.moves()).toBe(0);
      await grant(input);
      expect(w.moves()).toBe(1);
      input.unlock();
      expect([w.moves(), w.downs()]).toEqual([0, 0]);
      input.unlock();
      expect(w.moves()).toBe(0);
      input.dispose();
    });

    it('hiding the page removes the move listener; the lock change listener stays', async () => {
      const input = createPointerLockInput();
      let lost = 0;
      input.onLockLost(() => lost++);
      await grant(input);
      expect(w.moves()).toBe(1);
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      expect([w.moves(), w.downs()]).toEqual([0, 0]);
      expect(w.n('pointerlockchange')).toBe(1);
      expect(w.n('visibilitychange')).toBe(1);
      expect(lost).toBe(1);
      // Shown again: no lock was kept, so no listener comes back until the next lock.
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(w.moves()).toBe(0);
      await grant(input);
      expect(w.moves()).toBe(1);
      input.dispose();
    });

    it('onLockLost still fires after the pointer listeners are gone', async () => {
      const input = createPointerLockInput();
      let lost = 0;
      input.onLockLost(() => lost++);
      await grant(input);
      input.unlock();
      expect(w.moves()).toBe(0);
      lockEl = null;
      lockChange();
      lockChange();
      expect(lost).toBe(2);
      input.dispose();
    });

    it('lock() called twice, or while locked, adds the listeners once', async () => {
      const input = createPointerLockInput();
      const { log, sink } = recorder();
      input.setSink(sink);
      const a = pendingLock(input);
      const afterFirst = w.adds(); // the relay (2) and the pointer pair (2)
      const b = pendingLock(input);
      a.grant();
      await a.result;
      b.grant();
      await b.result;
      await grant(input);
      // The DOM would ignore a repeated add of the same function, so count the calls: the guard makes none.
      expect(w.adds()).toBe(afterFirst);
      expect(w.moves()).toBe(1);
      document.dispatchEvent(pointer('pointermove', { ts: 1, dx: 3 }));
      expect(log).toEqual(['m 1 3 0']);
      input.dispose();
    });

    it('a lock change to the element this source locked attaches the listeners again after a detach', async () => {
      const input = createPointerLockInput();
      input.setSink(recorder().sink);
      await grant(input);
      input.unlock(); // detaches; the stubbed exitPointerLock leaves the lock held
      expect(w.moves()).toBe(0);
      lockChange(); // the browser reports the lock, which is still on our element
      expect([w.moves(), w.downs()]).toEqual([1, 1]);
      input.dispose();
    });

    it('a lock granted after the page was hidden attaches the listeners again', async () => {
      const input = createPointerLockInput();
      input.setSink(recorder().sink);
      const p = pendingLock(input);
      expect(w.moves()).toBe(1);
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(w.moves()).toBe(0);
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      p.grant(); // no lock change event: the granted request itself brings them back
      expect((await p.result).locked).toBe(true);
      expect([w.moves(), w.downs()]).toEqual([1, 1]);
      input.dispose();
    });

    it('a refused lock() while the first lock is still held keeps the listeners', async () => {
      const input = createPointerLockInput();
      const el = document.createElement('div');
      let calls = 0;
      (el as unknown as { requestPointerLock: () => Promise<void> }).requestPointerLock = () => {
        calls++;
        if (calls > 1) return Promise.reject(Object.assign(new Error('refused'), { name: 'SecurityError' }));
        lockEl = el;
        return Promise.resolve();
      };
      expect((await input.lock(el)).locked).toBe(true);
      expect(w.moves()).toBe(1);
      expect((await input.lock(el)).locked).toBe(false); // refused, the first lock still stands
      expect(lockEl).toBe(el);
      expect([w.moves(), w.downs()]).toEqual([1, 1]);
      input.dispose();
    });

    it('two sinks in turn under one lock: each move reaches the current sink once', async () => {
      const input = createPointerLockInput();
      const a = recorder();
      const b = recorder();
      input.setSink(a.sink);
      await grant(input);
      document.dispatchEvent(pointer('pointermove', { ts: 1, dx: 1 }));
      input.setSink(null);
      input.setSink(b.sink);
      expect(w.moves()).toBe(1);
      document.dispatchEvent(pointer('pointermove', { ts: 2, dx: 2 }));
      document.dispatchEvent(pointer('pointerdown', { ts: 3, button: 0 }));
      expect(a.log).toEqual(['m 1 1 0']);
      expect(b.log).toEqual(['m 2 2 0', 'd 3']);
      input.dispose();
    });

    it('two sinks across a lock gap: the second run locks again and is not doubled', async () => {
      const input = createPointerLockInput();
      const a = recorder();
      const b = recorder();
      input.setSink(a.sink);
      await grant(input);
      input.setSink(null);
      input.unlock();
      lockEl = null;
      lockChange();
      input.setSink(b.sink);
      expect(w.moves()).toBe(0);
      await grant(input);
      expect(w.moves()).toBe(1);
      document.dispatchEvent(pointer('pointermove', { ts: 5, dx: 1 }));
      expect(a.log).toEqual([]);
      expect(b.log).toEqual(['m 5 1 0']);
      input.dispose();
    });

    it('dispose removes everything, and a lock that lands afterwards adds nothing', async () => {
      const input = createPointerLockInput();
      input.setSink(recorder().sink);
      input.onLockLost(() => {});
      const p = pendingLock(input);
      input.dispose();
      expect(w.moves() + w.downs() + w.n('pointerlockchange') + w.n('visibilitychange') + w.n('pointerlockerror')).toBe(0);
      const before = w.adds();
      p.grant();
      lockChange();
      await p.result;
      expect(w.adds()).toBe(before);
      expect(w.moves()).toBe(0);
    });

    it('dispose after a held lock removes everything', async () => {
      const input = createPointerLockInput();
      input.setSink(recorder().sink);
      input.onLockLost(() => {});
      await grant(input);
      input.dispose();
      expect(w.moves() + w.downs() + w.ups() + w.n('pointerlockchange') + w.n('visibilitychange')).toBe(0);
    });
  });

  describe('measuredHz', () => {
    it('is about 1000 after 1000 moves over one second', async () => {
      let t = 999;
      const input = createPointerLockInput(() => t);
      await grant(input);
      input.setSink(recorder().sink);
      for (let i = 0; i < 1000; i++) document.dispatchEvent(pointer('pointermove', { ts: i, dx: 1 }));
      expect(input.measuredHz()).toBe(1000);
      t = 1499;
      expect(input.measuredHz()).toBe(500);
      input.dispose();
    });

    it('falls to 0 after the mouse stops', async () => {
      let t = 999;
      const input = createPointerLockInput(() => t);
      await grant(input);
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

    it('stops delivering after dispose', async () => {
      const input = createPointerLockInput();
      await grant(input);
      const { log, sink } = recorder();
      input.setSink(sink);
      input.dispose();
      document.dispatchEvent(pointer('pointermove', { ts: 1, dx: 1 }));
      expect(log).toEqual([]);
    });
  });
  describe('Firefox fallback', () => {
    const raw = (ts: number, dx = 0) => document.dispatchEvent(pointer('pointerrawupdate', { ts, dx }));
    const move = (ts: number, dx: number, dy = 0) => document.dispatchEvent(pointer('pointermove', { ts, dx, dy }));
    async function setup() {
      (window as unknown as Record<string, unknown>).onpointerrawupdate = null;
      const input = createPointerLockInput();
      await grant(input);
      const { log, sink } = recorder();
      input.setSink(sink);
      return { input, log };
    }

    it('falls back to pointermove when raw updates carry no movement while pointermove moves', async () => {
      const { input, log } = await setup();
      for (let i = 0; i < RAW_ZERO_LIMIT; i++) {
        move(i, 5);
        raw(i);
      }
      log.length = 0;
      move(100, 3, 2);
      expect(log).toEqual(['m 100 3 2']);
      raw(101, 9);
      expect(log).toEqual(['m 100 3 2']);
      expect(input.supportsRaw()).toBe(false);
      input.dispose();
    });

    it('never falls back while raw updates move', async () => {
      const w = watch();
      try {
        const { input, log } = await setup();
        expect(w.n('pointermove')).toBe(1);
        move(1, 4);
        raw(2, 4);
        expect(log).toEqual(['m 2 4 0']);
        expect(w.n('pointermove')).toBe(0);
        for (let i = 0; i < 20; i++) {
          move(10 + i, 4);
          raw(10 + i);
        }
        move(50, 4);
        expect(log).toHaveLength(21);
        expect(input.supportsRaw()).toBe(true);
        input.dispose();
      } finally {
        w.restore();
      }
    });

    it('zero raw updates with a still mouse do not fall back', async () => {
      const { input, log } = await setup();
      for (let i = 0; i < 20; i++) raw(i);
      move(30, 3);
      expect(log.filter((l) => l === 'm 30 3 0')).toEqual([]);
      expect(input.supportsRaw()).toBe(true);
      input.dispose();
    });

    it('fewer than RAW_ZERO_LIMIT zero updates then a moving one do not fall back', async () => {
      const { input, log } = await setup();
      for (let i = 0; i < RAW_ZERO_LIMIT - 1; i++) {
        move(i, 5);
        raw(i);
      }
      raw(50, 2);
      for (let i = 0; i < 20; i++) {
        move(60 + i, 5);
        raw(60 + i);
      }
      move(99, 7);
      expect(log).not.toContain('m 99 7 0');
      expect(input.supportsRaw()).toBe(true);
      input.dispose();
    });

    it('the fallback lasts across a relock', async () => {
      const { input, log } = await setup();
      for (let i = 0; i < RAW_ZERO_LIMIT; i++) {
        move(i, 5);
        raw(i);
      }
      input.unlock();
      lockEl = null;
      document.dispatchEvent(new Event('pointerlockchange'));
      const w = watch();
      try {
        await grant(input);
        expect(w.n('pointerrawupdate')).toBe(0);
        expect(w.n('pointermove')).toBe(1);
        log.length = 0;
        move(200, 6);
        expect(log).toEqual(['m 200 6 0']);
        expect(input.supportsRaw()).toBe(false);
      } finally {
        w.restore();
        input.dispose();
      }
    });

    it('a moving raw update proves raw with no sink set', async () => {
      (window as unknown as Record<string, unknown>).onpointerrawupdate = null;
      const input = createPointerLockInput();
      await grant(input);
      raw(1, 4);
      move(2, 4);
      const { log, sink } = recorder();
      input.setSink(sink);
      for (let i = 0; i < RAW_ZERO_LIMIT + 2; i++) {
        move(10 + i, 5);
        raw(10 + i);
      }
      move(99, 7);
      expect(log).not.toContain('m 99 7 0');
      expect(input.supportsRaw()).toBe(true);
      input.dispose();
    });

    it('lock() reports raw: false once the fallback has fired', async () => {
      const { input } = await setup();
      for (let i = 0; i < RAW_ZERO_LIMIT; i++) {
        move(i, 5);
        raw(i);
      }
      input.unlock();
      lockEl = null;
      document.dispatchEvent(new Event('pointerlockchange'));
      const el = document.createElement('div');
      stubLock(el, async () => {
        lockEl = el;
      });
      expect(await input.lock(el)).toEqual({ locked: true, raw: false });
      input.dispose();
    });

    it('counts a zero parent with a moving coalesced list as moving', async () => {
      const { input, log } = await setup();
      for (let i = 0; i < RAW_ZERO_LIMIT + 4; i++) {
        move(i, 5);
        const e = pointer('pointerrawupdate', { ts: i });
        Object.assign(e, { getCoalescedEvents: () => [{ timeStamp: i, movementX: 2, movementY: 0 }] });
        document.dispatchEvent(e);
      }
      expect(log.filter((l) => l.startsWith('m') && l.endsWith('2 0'))).toHaveLength(RAW_ZERO_LIMIT + 4);
      move(90, 7);
      expect(log).not.toContain('m 90 7 0');
      expect(input.supportsRaw()).toBe(true);
      input.dispose();
    });
  });
});
