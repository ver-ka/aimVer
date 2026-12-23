import type { InputSink, InputSource, LockResult } from './types';

// Ring of recent move timestamps for measuredHz. 16384 holds a full second of an 8 kHz mouse.
const RING = 16384;

interface PointerEventLike {
  timeStamp: number;
  movementX: number;
  movementY: number;
  button?: number;
  buttons?: number;
  pointerType?: string;
  getCoalescedEvents?: () => PointerEventLike[];
}

// The only two places raw deltas are read. Pass-through: no scaling, no rounding.
// A display-scale correction, if one is ever needed, goes here.
const deltaX = (e: PointerEventLike): number => e.movementX;
const deltaY = (e: PointerEventLike): number => e.movementY;

const anyMoving = (list: PointerEventLike[]): boolean => {
  for (let i = 0; i < list.length; i++) {
    if (deltaX(list[i]) !== 0 || deltaY(list[i]) !== 0) return true;
  }
  return false;
};

/** True when the coalesced list can be trusted: non-empty, and not all-zero while the parent moved. */
function listUsable(list: PointerEventLike[], parent: PointerEventLike): boolean {
  if (list.length === 0) return false;
  if (deltaX(parent) === 0 && deltaY(parent) === 0) return true;
  return anyMoving(list);
}

/** Consecutive zero-movement raw updates, with a moving pointermove seen meanwhile, before falling back to pointermove. */
export const RAW_ZERO_LIMIT = 8;

/**
 * Chromium refuses a new lock for about 1.25 s after Escape took the last one, whoever clicks. A lock()
 * refused within this long of a lost lock waits the rest out and asks once more; the click that asked
 * still counts as the user's gesture by then.
 */
export const RELOCK_MS = 1300;

const isMoving = (e: PointerEventLike): boolean => {
  if (deltaX(e) !== 0 || deltaY(e) !== 0) return true;
  const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
  return list !== null && anyMoving(list);
};

export function createPointerLockInput(now: () => number = () => performance.now()): InputSource {
  let sink: InputSink | null = null;
  let pointerAttached = false;
  let relayAttached = false;
  let pendingLocks = 0;
  let disposed = false;
  let rawKnown: boolean | null = null;
  let lockedEl: Element | null = null;
  let cancelPending: (() => void) | null = null;
  /** When the last lock went, by `now`; and a count of asks, so a newer lock(), unlock() or a hidden page ends a wait. */
  let lostAt = -Infinity;
  let asks = 0;
  let eventName: 'pointerrawupdate' | 'pointermove' = 'pointermove';
  // Firefox fires pointerrawupdate but may carry no movement on it. Until a raw update moves, a
  // counting-only pointermove listener watches; RAW_ZERO_LIMIT zero raw updates with pointermove moving switch over.
  let rawProven = false;
  let fellBack = false;
  let watching = false;
  let zeroRun = 0;
  let pmMoved = false;
  // A left press was reported to the sink and its release has not been. Pointer Events fire pointerup only when the
  // LAST button goes up, so with a chord (left, right, left up, right up) the left release arrives as a move or as
  // another button's pointerup; `buttons` without bit 0 then ends the hold.
  let leftDown = false;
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
    if (!lockHeld()) return;
    const e = ev as unknown as PointerEventLike;
    if (watching) watchRaw(e); // with or without a sink, like onWatch
    const s = sink; // captured once: the sink may detach itself mid-event
    if (s === null) return;
    chordRelease(s, e);
    const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    if (list !== null && listUsable(list, e)) {
      for (let i = 0; i < list.length; i++) emit(s, list[i]);
    } else {
      emit(s, e);
    }
  };

  /** Raw update while unproven: a moving one proves raw; enough zero ones beside a moving pointermove fall back. */
  function watchRaw(e: PointerEventLike): void {
    if (isMoving(e)) {
      rawProven = true;
      stopWatching();
    } else if (++zeroRun >= RAW_ZERO_LIMIT && pmMoved) {
      fellBack = true;
      stopWatching();
      document.removeEventListener(eventName, onMove);
      eventName = 'pointermove';
      document.addEventListener(eventName, onMove);
    }
  }

  const onWatch = (ev: Event): void => {
    if (pmMoved || !lockHeld()) return;
    const e = ev as unknown as PointerEventLike;
    if (deltaX(e) !== 0 || deltaY(e) !== 0) pmMoved = true;
  };

  function stopWatching(): void {
    if (!watching) return;
    watching = false;
    document.removeEventListener('pointermove', onWatch);
  }

  /** A left mouse button event while the lock is held, or false: other buttons, touch and pen, and anything unlocked, are ignored. */
  const leftMouse = (e: PointerEventLike): boolean =>
    e.button === 0 && (e.pointerType === undefined || e.pointerType === 'mouse') && lockHeld();

  /** The left release a chord hides: a reported press, and `buttons` known and without the left bit. Unknown (undefined) does nothing. */
  function chordRelease(s: InputSink, e: PointerEventLike): void {
    if (!leftDown || e.buttons === undefined || (e.buttons & 1) !== 0) return;
    if (e.pointerType !== undefined && e.pointerType !== 'mouse') return;
    leftDown = false;
    s.up(e.timeStamp);
  }

  const onDown = (ev: Event): void => {
    const s = sink;
    if (s === null) return;
    const e = ev as unknown as PointerEventLike;
    if (!leftMouse(e)) return;
    leftDown = true;
    s.down(e.timeStamp);
  };

  /** The release, under the press's rules. A release missed while unlocked is the session's to make up (Session.release). */
  const onUp = (ev: Event): void => {
    const s = sink;
    if (s === null) return;
    const e = ev as unknown as PointerEventLike;
    if (!leftMouse(e)) {
      chordRelease(s, e);
      return;
    }
    leftDown = false;
    s.up(e.timeStamp);
  };

  const fireLost = (): void => {
    for (const cb of [...lostCallbacks]) cb();
  };
  // The pointer listeners go first, so a callback that asks for a new lock gets its listeners back.
  const onLockChange = (): void => {
    if (!document.pointerLockElement) {
      lostAt = now();
      // With a lock() pending this is the old lock's event, arriving late: the new lock is on its way.
      if (pendingLocks === 0) detachPointer();
      fireLost();
    } else if (lockHeld()) {
      attachPointer();
    }
  };
  const onVisibility = (): void => {
    if (document.visibilityState !== 'hidden') return;
    asks++;
    detachPointer();
    // Not every browser releases the lock for a hidden page; do not leave the mouse captured.
    if (document.pointerLockElement) document.exitPointerLock();
    fireLost();
  };

  /** The move, press and release listeners: on while a lock is asked for or held, off otherwise. */
  function attachPointer(): void {
    if (pointerAttached || disposed) return;
    pointerAttached = true;
    // Chromium and Firefox 140+ both have pointerrawupdate; only Chromium honours unadjustedMovement,
    // so before the first lock this is a guess that the lock's answer replaces.
    eventName = !fellBack && 'onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove';
    document.addEventListener(eventName, onMove);
    if (eventName === 'pointerrawupdate' && !rawProven) {
      watching = true;
      zeroRun = 0;
      pmMoved = false;
      document.addEventListener('pointermove', onWatch);
    }
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('pointerup', onUp);
  }

  function detachPointer(): void {
    if (!pointerAttached) return;
    pointerAttached = false;
    leftDown = false;
    document.removeEventListener(eventName, onMove);
    stopWatching();
    document.removeEventListener('pointerdown', onDown);
    document.removeEventListener('pointerup', onUp);
  }

  /** The lock change and visibility listeners: from the first need until dispose. */
  function attachRelay(): void {
    if (relayAttached || disposed) return;
    relayAttached = true;
    document.addEventListener('pointerlockchange', onLockChange);
    document.addEventListener('visibilitychange', onVisibility);
  }

  function detachRelay(): void {
    if (!relayAttached) return;
    relayAttached = false;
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

  /** The request itself: raw first, then without options where the platform lacks it. */
  async function requestLock(el: HTMLElement): Promise<LockResult> {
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
      if (fellBack) return false; // raw updates carry no movement: this is not raw input
      if (rawKnown !== null) return rawKnown;
      // Before the first lock: Chromium and Firefox 140+ both have pointerrawupdate, only Chromium honours
      // unadjustedMovement. A guess that the lock's answer replaces.
      return typeof window !== 'undefined' && 'onpointerrawupdate' in window;
    },

    async lock(el: HTMLElement): Promise<LockResult> {
      attachRelay();
      attachPointer();
      lockedEl = el;
      pendingLocks++;
      const ask = ++asks;
      let result: LockResult;
      try {
        result = await requestLock(el);
        const wait = lostAt + RELOCK_MS - now();
        if (!result.locked && wait > 0) {
          await new Promise((done) => setTimeout(done, wait));
          if (ask === asks) result = await requestLock(el);
        }
      } finally {
        pendingLocks--;
      }
      if (fellBack) result = { ...result, raw: false }; // the lock's answer, corrected by what the events showed
      if (result.locked) attachPointer();
      else if (pendingLocks === 0 && !lockHeld()) detachPointer(); // refused
      return result;
    },

    unlock(): void {
      asks++;
      detachPointer();
      if (typeof document !== 'undefined') document.exitPointerLock();
    },

    setSink(s: InputSink | null): void {
      sink = s;
      leftDown = false;
      if (s !== null) attachRelay();
    },

    onLockLost(cb: () => void): () => void {
      attachRelay();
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
      asks++;
      detachPointer();
      detachRelay();
      cancelPending?.();
      sink = null;
      lockedEl = null;
      lostCallbacks.clear();
    },
  };
}
