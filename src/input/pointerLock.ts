import type { InputSink, InputSource, LockResult } from './types';

// Ring of recent move timestamps for measuredHz. 16384 holds a full second of an 8 kHz mouse.
const RING = 16384;

interface PointerEventLike {
  timeStamp: number;
  movementX: number;
  movementY: number;
  button?: number;
  getCoalescedEvents?: () => PointerEventLike[];
}

/** The single place raw deltas are read. Pass-through: no scaling, no rounding. */
function readDelta(e: PointerEventLike): { dx: number; dy: number } {
  return { dx: e.movementX, dy: e.movementY };
}

export function createPointerLockInput(): InputSource {
  let sink: InputSink | null = null;
  let attached = false;
  let disposed = false;
  let rawKnown: boolean | null = null;
  let eventName: 'pointerrawupdate' | 'pointermove' = 'pointermove';
  const lostCallbacks = new Set<() => void>();
  const ring = new Float64Array(RING);
  let head = 0;
  let count = 0;

  function emit(e: PointerEventLike): void {
    const d = readDelta(e);
    ring[head] = e.timeStamp;
    head = (head + 1) % RING;
    if (count < RING) count++;
    sink!.move(e.timeStamp, d.dx, d.dy);
  }

  const onMove = (ev: Event): void => {
    if (sink === null) return;
    const e = ev as unknown as PointerEventLike;
    const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
    if (list !== null && list.length > 0) {
      for (let i = 0; i < list.length; i++) emit(list[i]);
    } else {
      emit(e);
    }
  };

  const onDown = (ev: Event): void => {
    if (sink === null) return;
    const e = ev as unknown as PointerEventLike;
    if (e.button === 0) sink.down(e.timeStamp);
  };

  const fireLost = (): void => {
    for (const cb of [...lostCallbacks]) cb();
  };
  const onLockChange = (): void => {
    if (!document.pointerLockElement) fireLost();
  };
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') fireLost();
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

  /** Resolves true if locked. `promised` is false on browsers whose requestPointerLock returns nothing. */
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
      const done = (locked: boolean) => {
        document.removeEventListener('pointerlockchange', onChange);
        document.removeEventListener('pointerlockerror', onError);
        resolve({ locked, promised: false });
      };
      const onChange = () => done(document.pointerLockElement === el);
      const onError = () => done(false);
      document.addEventListener('pointerlockchange', onChange);
      document.addEventListener('pointerlockerror', onError);
    });
  }

  return {
    supportsRaw(): boolean {
      if (rawKnown !== null) return rawKnown;
      // Before the first lock, Chromium (the only engine with unadjustedMovement) is detected by pointerrawupdate.
      return typeof window !== 'undefined' && 'onpointerrawupdate' in window;
    },

    async lock(el: HTMLElement): Promise<LockResult> {
      attach();
      try {
        const r = await request(el, { unadjustedMovement: true });
        rawKnown = r.promised;
        return { locked: r.locked, raw: r.promised && r.locked };
      } catch {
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
      if (count === 0) return 0;
      const newest = ring[(head - 1 + RING) % RING];
      let n = 0;
      for (let i = 0; i < count; i++) if (ring[i] > newest - 1000) n++;
      return n;
    },

    dispose(): void {
      disposed = true;
      detach();
      sink = null;
      lostCallbacks.clear();
    },
  };
}
