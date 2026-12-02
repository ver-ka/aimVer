import type { InputSink, InputSource, LockResult } from './types';

// Ring of recent move timestamps for measuredHz. 16384 holds a full second of an 8 kHz mouse.
const RING = 16384;

interface PointerEventLike {
  timeStamp: number;
  movementX: number;
  movementY: number;
  button?: number;
  pointerType?: string;
  getCoalescedEvents?: () => PointerEventLike[];
}

// The only two places raw deltas are read. Pass-through: no scaling, no rounding.
// A display-scale correction, if one is ever needed, goes here.
const deltaX = (e: PointerEventLike): number => e.movementX;
const deltaY = (e: PointerEventLike): number => e.movementY;

/** True when the coalesced list can be trusted: non-empty, and not all-zero while the parent moved. */
function listUsable(list: PointerEventLike[], parent: PointerEventLike): boolean {
  if (list.length === 0) return false;
  if (deltaX(parent) === 0 && deltaY(parent) === 0) return true;
  for (let i = 0; i < list.length; i++) {
    if (deltaX(list[i]) !== 0 || deltaY(list[i]) !== 0) return true;
  }
  return false;
}

export function createPointerLockInput(now: () => number = () => performance.now()): InputSource {
  let sink: InputSink | null = null;
  let attached = false;
  let disposed = false;
  let rawKnown: boolean | null = null;
  let lockedEl: Element | null = null;
  let cancelPending: (() => void) | null = null;
  let eventName: 'pointerrawupdate' | 'pointermove' = 'pointermove';
  const lostCallbacks = new Set<() => void>();
  const ring = new Float64Array(RING);
  let tail = 0;
  let count = 0;

  function emit(s: InputSink, e: PointerEventLike): void {
    ring[(tail + count) % RING] = e.timeStamp;
    if (count < RING) count++;
    else tail = (tail + 1) % RING;
    s.move(e.timeStamp, deltaX(e), deltaY(e));
  }

  /** True only while the lock this source requested is actually held on that element. */
  const lockHeld = (): boolean => lockedEl !== null && document.pointerLockElement === lockedEl;

  const onMove = (ev: Event): void => {
    const s = sink; // captured once: the sink may detach itself mid-event
    if (s === null || !lockHeld()) return;
    const e = ev as unknown as PointerEventLike;
    const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    if (list !== null && listUsable(list, e)) {
      for (let i = 0; i < list.length; i++) emit(s, list[i]);
    } else {
      emit(s, e);
    }
  };

  const onDown = (ev: Event): void => {
    const s = sink;
    if (s === null) return;
    const e = ev as unknown as PointerEventLike;
    if (e.button !== 0) return;
    if (e.pointerType !== undefined && e.pointerType !== 'mouse') return;
    if (!lockHeld()) return;
    s.down(e.timeStamp);
  };

  const fireLost = (): void => {
    for (const cb of [...lostCallbacks]) cb();
  };
  const onLockChange = (): void => {
    if (!document.pointerLockElement) fireLost();
  };
  const onVisibility = (): void => {
    if (document.visibilityState !== 'hidden') return;
    // Not every browser releases the lock for a hidden page; do not leave the mouse captured.
    if (document.pointerLockElement) document.exitPointerLock();
    fireLost();
  };

  function attach(): void {
    if (attached || disposed) return;
    attached = true;
    eventName = 'onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove';
    document.addEventListener(eventName, onMove);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('pointerlockchange', onLockChange);
    document.addEventListener('visibilitychange', onVisibility);
  }

  function detach(): void {
    if (!attached) return;
    attached = false;
    document.removeEventListener(eventName, onMove);
    document.removeEventListener('pointerdown', onDown);
    document.removeEventListener('pointerlockchange', onLockChange);
    document.removeEventListener('visibilitychange', onVisibility);
  }

  /** Resolves locked state. `promised` is false on browsers whose requestPointerLock returns nothing. */
  function request(
    el: HTMLElement,
    options?: { unadjustedMovement: boolean },
  ): Promise<{ locked: boolean; promised: boolean }> {
    return new Promise((resolve, reject) => {
      let ret: unknown;
      try {
        ret = options ? el.requestPointerLock(options) : el.requestPointerLock();
      } catch (err) {
        reject(err);
        return;
      }
      if (ret && typeof (ret as Promise<void>).then === 'function') {
        (ret as Promise<void>).then(() => resolve({ locked: true, promised: true }), reject);
        return;
      }
      if (document.pointerLockElement === el) {
        resolve({ locked: true, promised: false });
        return;
      }
      const done = (locked: boolean) => {
        document.removeEventListener('pointerlockchange', onChange);
        document.removeEventListener('pointerlockerror', onError);
        cancelPending = null;
        resolve({ locked, promised: false });
      };
      const onChange = () => done(document.pointerLockElement === el);
      const onError = () => done(false);
      document.addEventListener('pointerlockchange', onChange);
      document.addEventListener('pointerlockerror', onError);
      cancelPending = () => done(false);
    });
  }

  function prune(): void {
    const cutoff = now() - 1000;
    while (count > 0 && ring[tail] <= cutoff) {
      tail = (tail + 1) % RING;
      count--;
    }
  }

  return {
    supportsRaw(): boolean {
      if (rawKnown !== null) return rawKnown;
      // Before the first lock, Chromium (the only engine with unadjustedMovement) is detected by pointerrawupdate.
      return typeof window !== 'undefined' && 'onpointerrawupdate' in window;
    },

    async lock(el: HTMLElement): Promise<LockResult> {
      attach();
      lockedEl = el;
      try {
        const r = await request(el, { unadjustedMovement: true });
        rawKnown = r.promised;
        return { locked: r.locked, raw: r.promised && r.locked };
      } catch (err) {
        // Only NotSupportedError means the platform lacks unadjusted movement. Anything else
        // (e.g. the transient SecurityError right after Esc) fails this attempt and is not remembered.
        if ((err as { name?: string } | null)?.name !== 'NotSupportedError') {
          return { locked: false, raw: false };
        }
        rawKnown = false;
      }
      try {
        const r = await request(el);
        return { locked: r.locked, raw: false };
      } catch {
        return { locked: false, raw: false };
      }
    },

    unlock(): void {
      if (typeof document !== 'undefined') document.exitPointerLock();
    },

    setSink(s: InputSink | null): void {
      sink = s;
      if (s !== null) attach();
    },

    onLockLost(cb: () => void): () => void {
      attach();
      lostCallbacks.add(cb);
      return () => {
        lostCallbacks.delete(cb);
      };
    },

    measuredHz(): number {
      prune();
      return count;
    },

    dispose(): void {
      disposed = true;
      detach();
      cancelPending?.();
      sink = null;
      lockedEl = null;
      lostCallbacks.clear();
    },
  };
}
