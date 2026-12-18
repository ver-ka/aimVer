import { describe, expect, it } from 'vitest';
import { K } from '../../e2e/scripts';
import { BOARD_LENGTHS } from './boards';
import { DAILY_TWISTS, twistsFor } from '../daily/twists';
import { dailyConfig, type DailyToday } from '../daily/def';
import { CLASSIC_DRILLS, CLUSTERS_CAP_MS, replay, TICK_MS } from '../sim';
import { humanRun, summaryFor } from './testing';
import { verifyDailyRun } from './verify';

// Every daily the calendar can pick (src/daily/def.ts: each classic drill, its lengths, each twist it takes),
// as playDaily in contract.ts plays it: humanRun of seeds 1 and 2 on dailyConfig, through verifyDailyRun.
const DAYS: DailyToday[] = CLASSIC_DRILLS.flatMap((drill) =>
  (drill === 'clusters' ? [CLUSTERS_CAP_MS] : [...BOARD_LENGTHS]).flatMap((durationMs) =>
    DAILY_TWISTS.filter((t) => twistsFor(drill).includes(t)).map((twist) => ({ number: 2, date: '2026-12-10', drill, durationMs, twist, seed: 2_654_435_761 })),
  ),
);

describe('humanRun on every daily', { timeout: 120000 }, () => {
  it.each(DAYS)('$drill $durationMs $twist: seeds 1 and 2 verify, and a run that ends early logs nothing after its end', (d) => {
    for (const seed of [1, 2]) {
      const run = humanRun(dailyConfig(d, K), seed);
      expect(replay(run.log)).toEqual(run.result);
      const { endedAtMs } = run.result;
      if (endedAtMs < d.durationMs && run.log.n > 0) expect(run.log.t[run.log.n - 1]).toBeLessThan(endedAtMs + TICK_MS);
      const r = verifyDailyRun(summaryFor(run, { daily: d.number, twist: d.twist }), run.log, d);
      expect(r.ok ? null : r.failure).toBeNull();
    }
  });
});
