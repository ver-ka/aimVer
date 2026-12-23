import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TurnCheck } from '../../game/turncheck';
import { FakeInput } from '../../input';
import { FrameStats, frameReadout } from '../../game/frames';
import type { Arena } from '../../render/arena';
import type { Engine } from '../play/engine';
import { startCheck } from './turn';

class CountingInput extends FakeInput {
  unlocks = 0;
  unlock(): void {
    this.unlocks++;
  }
}

function engine(input: FakeInput, frames = new FrameStats()): Engine {
  const arena = { render() {}, setTargets() {}, setMarker() {}, pop() {}, resize() {}, setRenderScale() {}, setVerticalFov() {}, setDisplay() {}, drawInfo: (out: unknown) => out, needsRender: () => true, gpuMs: () => null, desynchronized: () => false, dispose() {} } as unknown as Arena;
  return { arena, input, running: null, audio: null, sfx: null, supporter: false, starting: false, runId: 1, noteLock() {}, frames };
}

const el = () => ({ textContent: '' }) as HTMLElement;
/** Counts of one cm/360 at 34 cm/360 and 800 dpi. */
const DPC = 360 / ((34 / 2.54) * 800);

describe('startCheck', () => {
  let frames: ((ts: number) => void)[];
  beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (cb: (ts: number) => void) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('turns by counts after the dropped first sample and writes only the HUD elements given', () => {
    const input = new CountingInput();
    const turned = el();
    const check = new TurnCheck(DPC, 800);
    startCheck(engine(input), check, { turned }, () => {});
    expect(turned.textContent).toBe('0.0');
    input.emitMove(0, 500, 0); // dropped, as a run drops it
    input.emitMove(1, 1000, 0);
    frames.shift()!(16);
    expect(check.counts).toBe(1000);
    expect(turned.textContent).toBe((1000 * DPC).toFixed(1));
  });

  it('abort(true) keeps the lock; abort() releases it; neither calls onLost', () => {
    const lost = vi.fn();
    const input = new CountingInput();
    startCheck(engine(input), new TurnCheck(DPC, 800), { turned: el() }, lost).abort(true);
    expect(input.unlocks).toBe(0);
    input.emitMove(0, 0, 0);
    startCheck(engine(input), new TurnCheck(DPC, 800), { turned: el() }, lost).abort();
    expect(input.unlocks).toBe(1);
    input.loseLock();
    expect(lost).not.toHaveBeenCalled();
  });

  it('a lost lock stops it and calls onLost once; input after it turns nothing', () => {
    const lost = vi.fn();
    const input = new CountingInput();
    const check = new TurnCheck(DPC, 800);
    startCheck(engine(input), check, { turned: el() }, lost);
    input.loseLock();
    input.loseLock();
    expect(lost).toHaveBeenCalledTimes(1);
    input.emitMove(0, 0, 0);
    input.emitMove(1, 1000, 0);
    expect(check.counts).toBe(0);
  });

  it('the turn check records its frames into the engine\'s FrameStats', () => {
    const input = new CountingInput();
    const e = engine(input);
    e.frames.frame(999); // an earlier session's frame
    startCheck(e, new TurnCheck(DPC, 800), { turned: el() }, () => {});
    frames.shift()!(100);
    frames.shift()!(107);
    frames.shift()!(114);
    const out = frameReadout();
    expect(e.frames.read(out)).toBe(true);
    expect(out.frames).toBe(2);
    expect(out.worstMs).toBe(7);
  });

  it('the turn check shows no counter, and its stop gives the element back', () => {
    for (const how of ['abort', 'lost'] as const) {
      const counter = { textContent: 'fps 99' } as HTMLElement;
      const input = new CountingInput();
      const e = engine(input);
      e.frames.counter(counter);
      const run = startCheck(e, new TurnCheck(DPC, 800), { turned: el() }, () => {});
      expect(counter.textContent).toBe('');
      for (let ts = 0; ts <= 2000; ts += 7) frames.shift()?.(ts);
      expect(counter.textContent).toBe(''); // frames ran for over 500 ms and wrote nothing
      if (how === 'abort') run.abort(true);
      else input.loseLock();
      expect(counter.textContent).toBe('');
      expect(e.frames.counter(null)).toBe(counter); // back for the session that follows
    }
  });
});
