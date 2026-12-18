import { describe, expect, it } from 'vitest';
import { FakeInput } from './fake';

function recorder() {
  const log: string[] = [];
  return {
    log,
    sink: {
      move: (ts: number, dx: number, dy: number) => log.push(`m ${ts} ${dx} ${dy}`),
      down: (ts: number) => log.push(`d ${ts}`),
      up: (ts: number) => log.push(`u ${ts}`),
    },
  };
}

describe('FakeInput', () => {
  it('delivers moves, downs and ups to the sink in order with their timestamps', () => {
    const input = new FakeInput();
    const { log, sink } = recorder();
    input.setSink(sink);
    input.emitMove(1, 2, 3);
    input.emitDown(4);
    input.emitMove(5, -6, 7);
    input.emitUp(8);
    expect(log).toEqual(['m 1 2 3', 'd 4', 'm 5 -6 7', 'u 8']);
  });

  it('lock resolves locked and raw', async () => {
    expect(await new FakeInput().lock({} as HTMLElement)).toEqual({ locked: true, raw: true });
  });

  it('measuredHz defaults to 0 and is settable', () => {
    const input = new FakeInput();
    input.emitMove(1, 1, 1);
    expect(input.measuredHz()).toBe(0);
    input.setHz(1000);
    expect(input.measuredHz()).toBe(1000);
  });

  it('loseLock calls onLockLost callbacks until unsubscribed', () => {
    const input = new FakeInput();
    let n = 0;
    const off = input.onLockLost(() => n++);
    input.loseLock();
    off();
    input.loseLock();
    expect(n).toBe(1);
  });

  it('delivers nothing after setSink(null)', () => {
    const input = new FakeInput();
    const { log, sink } = recorder();
    input.setSink(sink);
    input.setSink(null);
    input.emitMove(1, 1, 1);
    input.emitDown(2);
    input.emitUp(3);
    expect(log).toEqual([]);
  });
});
