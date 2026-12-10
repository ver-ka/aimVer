import { describe, expect, it } from 'vitest';
import type { Res, RoomRun, RoomSubmitError } from '../../account/backend';
import { MAX_SUBMIT_BYTES } from '../../account/wire';
import type { RoomStatus } from '../../rooms/score';
import type { RunSummary } from '../../store';
import { SUBMIT_RETRY_MS, SUBMIT_SENDS_MAX, submitRoomRun } from './submit';

type Answer = Res<{ status: RoomStatus }, RoomSubmitError> | null;

function rig(answers: Answer[], deadlineAfter = Infinity) {
  const sent: RoomRun[] = [];
  const slept: number[] = [];
  let refreshed = 0;
  let t = 0;
  return {
    sent,
    slept,
    refreshed: () => refreshed,
    deps: {
      send: (run: RoomRun) => {
        sent.push(run);
        return Promise.resolve(answers.shift() ?? null);
      },
      beforeDeadline: () => t < deadlineAfter,
      sleep: (ms: number) => {
        slept.push(ms);
        t += ms;
        return Promise.resolve();
      },
      refresh: () => void refreshed++,
    },
  };
}

const run = (bytes = 10): RoomRun => ({ summary: {} as RunSummary, logGz: new Uint8Array(bytes) });
const ok = (status: RoomStatus): Answer => ({ ok: true, data: { status } });
const no = (error: 'failed' | 'offline' | RoomSubmitError): Answer => ({ ok: false, error });

describe('submitRoomRun', () => {
  it('the stored status, at once', async () => {
    const r = rig([ok('void')]);
    expect(await submitRoomRun(run(), r.deps)).toBe('void');
    expect(r.sent).toHaveLength(1);
    expect(r.refreshed()).toBe(0);
  });

  it('failed and offline are tried again after 1 s and 3 s', async () => {
    expect(SUBMIT_RETRY_MS).toEqual([1000, 3000]);
    const r = rig([no('failed'), no('offline'), ok('ok')]);
    expect(await submitRoomRun(run(), r.deps)).toBe('ok');
    expect(r.slept).toEqual([1000, 3000]);
    expect(r.sent).toHaveLength(3);
  });

  it('no try past the deadline; out of tries is dnf, with a read', async () => {
    const r = rig([no('failed'), no('failed')], 500);
    expect(await submitRoomRun(run(), r.deps)).toBe('dnf');
    expect(r.sent).toHaveLength(1);
    expect(r.refreshed()).toBe(1);
  });

  it('after 1 s and 3 s, every 5 s while the deadline allows; never more than 6 sends for one run', async () => {
    expect(SUBMIT_SENDS_MAX).toBe(6);
    const r = rig([no('failed'), no('offline'), no('failed'), no('failed'), no('failed'), ok('ok')]);
    expect(await submitRoomRun(run(), r.deps)).toBe('ok');
    expect(r.slept).toEqual([1000, 3000, 5000, 5000, 5000]);
    const s = rig(Array.from({ length: 10 }, () => no('failed')));
    expect(await submitRoomRun(run(), s.deps)).toBe('dnf');
    expect(s.sent).toHaveLength(6);
    expect(s.refreshed()).toBe(1);
    // the deadline 10 s on: sends at 0, 1, 4 and 9 s only
    const u = rig(Array.from({ length: 10 }, () => no('failed')), 10_000);
    expect(await submitRoomRun(run(), u.deps)).toBe('dnf');
    expect(u.sent).toHaveLength(4);
  });

  it('pending does not use up the sends: 12 pendings then ok stores the run; pending until the deadline is dnf', async () => {
    const r = rig([...Array.from({ length: 12 }, () => no('pending')), ok('ok')]);
    expect(await submitRoomRun(run(), r.deps)).toBe('ok');
    expect(r.sent).toHaveLength(13);
    expect(r.slept).toEqual(Array.from({ length: 12 }, () => 1000));
    // a claim left by a crashed call (10 s) then a failure still leaves room for the real sends
    const c = rig([no('failed'), ...Array.from({ length: 9 }, () => no('pending')), no('failed'), ok('ok')]);
    expect(await submitRoomRun(run(), c.deps)).toBe('ok');
    // bounded by the deadline only: pending every second until 20 s has passed
    const d = rig(Array.from({ length: 100 }, () => no('pending')), 20_000);
    expect(await submitRoomRun(run(), d.deps)).toBe('dnf');
    expect(d.sent).toHaveLength(20);
    expect(d.refreshed()).toBe(1);
  });

  it('pending is asked again after 1 s; too_fast is final', async () => {
    const r = rig([no('pending'), no('pending'), ok('ok')]);
    expect(await submitRoomRun(run(), r.deps)).toBe('ok');
    expect(r.slept).toEqual([1000, 1000]);
    const s = rig([no('pending'), no('failed'), ok('void')]);
    expect(await submitRoomRun(run(), s.deps)).toBe('void');
    expect(s.slept).toEqual([1000, 1000]);
    const t = rig([no('too_fast'), ok('ok')]);
    expect(await submitRoomRun(run(), t.deps)).toBe('dnf');
    expect(t.sent).toHaveLength(1);
    expect(t.refreshed()).toBe(1);
  });

  it('every other refusal is final: dnf and one read, never tried again', async () => {
    for (const e of ['closed', 'not_roster', 'no_round'] as const) {
      const r = rig([no(e), ok('ok')]);
      expect(await submitRoomRun(run(), r.deps)).toBe('dnf');
      expect(r.sent).toHaveLength(1);
      expect(r.refreshed()).toBe(1);
    }
  });

  it('a log over the submit limit (the route would answer too_large) goes as a forfeit, once', async () => {
    const r = rig([ok('dnf')]);
    expect(await submitRoomRun(run(MAX_SUBMIT_BYTES + 1), r.deps)).toBe('dnf');
    expect(r.sent).toEqual(['forfeit']);
    const s = rig([ok('ok')]);
    await submitRoomRun(run(MAX_SUBMIT_BYTES), s.deps);
    expect(s.sent[0]).not.toBe('forfeit');
  });
});
