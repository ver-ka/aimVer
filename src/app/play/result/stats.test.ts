import { describe, expect, it } from 'vitest';
import { formatScore } from '../../../game/setup';
import { DRILL_IDS, LogWriter, Run, anglesTo, type DrillId } from '../../../sim';
import { analyzeRun, type RunAnalysis } from '../../../stats';
import { bestDiff, boardText, clockLabel, formatDiff, formatSignedDiff, lengthLabel, runLabel, scoreParts, secondaryStats } from './stats';

function analysis(drill: DrillId, over: Partial<RunAnalysis>): RunAnalysis {
  return {
    result: { drill, durationMs: 30000, score: 0, hits: 0, shots: 0, accuracy: 0, endedAtMs: 30000 },
    drill,
    durationMs: 30000,
    endedAtMs: 30000,
    seconds: [],
    kills: [],
    clicks: [],
    killsPerSec: 0,
    meanKillMs: null,
    consistency: null,
    meanErrDeg: null,
    bias: null,
    longestStreakS: null,
    bestSecond: null,
    bestSecondIndex: null,
    ...over,
  };
}

const shown = (cells: ReturnType<typeof secondaryStats>) => cells.map((c) => [c.key, c.label, c.value, c.unit]);

describe('secondaryStats', () => {
  it('gridshot and precision: hits, misses, kills/s, kill, consistency', () => {
    for (const drill of ['gridshot', 'precision'] as const) {
      const a = analysis(drill, {
        result: { drill, durationMs: 30000, score: 1520, hits: 182, shots: 193, accuracy: 182 / 193, endedAtMs: 30000 },
        killsPerSec: 6.0667,
        meanKillMs: 164.4,
        consistency: 78.49,
      });
      expect(shown(secondaryStats(a))).toEqual([
        ['hits', 'hits', '182', ''],
        ['misses', 'misses', '11', ''],
        ['kps', 'kills/s', '6.1', ''],
        ['kill', 'kill time', '164', 'ms'],
        ['consistency', 'consistency', '78', '%'],
      ]);
    }
  });
  it('flicks: hits, misses, throughput, flick, error, consistency', () => {
    const a = analysis('flicks', {
      result: { drill: 'flicks', durationMs: 30000, score: 3.9, hits: 40, shots: 44, accuracy: 40 / 44, throughput: 4.2913, endedAtMs: 30000 },
      meanKillMs: 600.2,
      meanErrDeg: 0.4567,
      consistency: 81.4,
    });
    expect(shown(secondaryStats(a))).toEqual([
      ['hits', 'hits', '40', ''],
      ['misses', 'misses', '4', ''],
      ['throughput', 'throughput', '4.29', 'bits/s'],
      ['flick', 'flick time', '600', 'ms'],
      ['error', 'error', '0.46', '°'],
      ['consistency', 'consistency', '81', '%'],
    ]);
  });
  it('clusters: time to the end, hits, misses, kill, consistency', () => {
    const a = analysis('clusters', {
      result: { drill: 'clusters', durationMs: 120000, score: 175, hits: 150, shots: 158, accuracy: 150 / 158, endedAtMs: 48768 },
      endedAtMs: 48768,
      durationMs: 120000,
      killsPerSec: 3.076,
      meanKillMs: 325.09,
      consistency: 61.2,
    });
    expect(shown(secondaryStats(a))).toEqual([
      // To the hundredth, cut as the HUD's last frame is: 48.768 s shows 48.76.
      ['time', 'time', '48.76', 's'],
      ['hits', 'hits', '150', ''],
      ['misses', 'misses', '8', ''],
      ['kill', 'kill time', '325', 'ms'],
      ['consistency', 'consistency', '61', '%'],
    ]);
    // Not cleared: the time is the cap.
    expect(secondaryStats(analysis('clusters', { endedAtMs: 120000 }))[0].value).toBe('120.00');
  });
  it('switch tracking and switch flicking: accuracy (held on a target / held), kills/s, kill time, consistency; no hits or misses (their hits are their kills)', () => {
    for (const drill of ['switchtrack', 'switchflick'] as const) {
    const a = analysis(drill, {
      result: { drill, durationMs: 30000, score: 41, hits: 41, shots: 41, accuracy: 0.7346, endedAtMs: 30000 },
      killsPerSec: 1.3667,
      meanKillMs: 731.7,
      consistency: 70.2,
    });
    expect(shown(secondaryStats(a))).toEqual([
      ['accuracy', 'accuracy', '73.5', '%'],
      ['kps', 'kills/s', '1.4', ''],
      ['kill', 'kill time', '732', 'ms'],
      ['consistency', 'consistency', '70', '%'],
    ]);
    expect(shown(secondaryStats(analysis(drill, {})))).toEqual([
      ['accuracy', 'accuracy', '0.0', '%'],
      ['kps', 'kills/s', '0.0', ''],
      ['kill', 'kill time', '-', ''],
      ['consistency', 'consistency', '-', ''],
    ]);
    }
  });
  it('tracking: best second, streak, consistency', () => {
    const a = analysis('tracking', { bestSecond: 96.4, longestStreakS: 3.416, consistency: 88.2 });
    expect(shown(secondaryStats(a))).toEqual([
      ['best-second', 'best second', '96', '%'],
      ['streak', 'streak', '3.4', 's'],
      ['consistency', 'consistency', '88', '%'],
    ]);
  });
  it('missing numbers show - without a unit', () => {
    expect(shown(secondaryStats(analysis('gridshot', {})))).toEqual([
      ['hits', 'hits', '0', ''],
      ['misses', 'misses', '0', ''],
      ['kps', 'kills/s', '0.0', ''],
      ['kill', 'kill time', '-', ''],
      ['consistency', 'consistency', '-', ''],
    ]);
    expect(shown(secondaryStats(analysis('flicks', {})))).toEqual([
      ['hits', 'hits', '0', ''],
      ['misses', 'misses', '0', ''],
      ['throughput', 'throughput', '-', ''],
      ['flick', 'flick time', '-', ''],
      ['error', 'error', '-', ''],
      ['consistency', 'consistency', '-', ''],
    ]);
    expect(shown(secondaryStats(analysis('tracking', {})))).toEqual([
      ['best-second', 'best second', '-', ''],
      ['streak', 'streak', '-', ''],
      ['consistency', 'consistency', '-', ''],
    ]);
  });
  it('labels are lowercase words, values numbers or -', () => {
    for (const drill of DRILL_IDS) {
      for (const c of secondaryStats(analysis(drill, { consistency: 50, meanKillMs: 300, meanErrDeg: 1, bestSecond: 80, longestStreakS: 2 }))) {
        expect(c.label).toMatch(/^[a-z][a-z/ ]+$/);
        expect(c.value).toMatch(/^(-|\d+(\.\d+)?)$/);
      }
    }
  });
  it('works on a real analysis of every drill', () => {
    for (const drill of DRILL_IDS) {
      const cfg = { drill, seed: 7, durationMs: 3000, degPerCount: 0.01 };
      if (drill === 'switchtrack' || drill === 'switchflick') {
        // Held from 100 ms to 2900 ms, the aim put on the first target every 10 ms: kills on the hold.
        const run = new Run(cfg);
        const w = new LogWriter(cfg);
        run.down(100);
        w.down(100);
        for (let t = 110; t < 2900; t += 10) {
          run.advance(t);
          const tg = run.targets()[0];
          const want = anglesTo(tg.x, tg.y, tg.z);
          const dx = Math.round(-(want.yaw - run.aim.yaw) / 0.01);
          const dy = Math.round(-(want.pitch - run.aim.pitch) / 0.01);
          run.move(t, dx, dy);
          w.move(t, dx, dy);
        }
        run.up(2900);
        w.up(2900);
        const a = analyzeRun(w.finish());
        const cells = secondaryStats(a);
        expect(cells.map((c) => c.key)).toEqual(['accuracy', 'kps', 'kill', 'consistency']);
        expect(a.result.score).toBeGreaterThanOrEqual(3);
        expect(cells[0].value).toBe((a.result.accuracy * 100).toFixed(1));
        expect(Number(cells[0].value)).toBeGreaterThan(80);
        expect(Number(cells[1].value)).toBeGreaterThan(0);
        continue;
      }
      const run = new Run(cfg);
      const w = new LogWriter(cfg);
      for (let i = 0; i < 6; i++) {
        const t = 200 + i * 400;
        // brought to t first, as the move is: the switch drills' targets move
        run.advance(t);
        const tg = run.targets()[0];
        const want = anglesTo(tg.x, tg.y, tg.z);
        const dx = Math.round(-(want.yaw - run.aim.yaw) / 0.01);
        const dy = Math.round(-(want.pitch - run.aim.pitch) / 0.01);
        run.move(t, dx, dy);
        w.move(t, dx, dy);
        run.down(t + 1);
        w.down(t + 1);
      }
      const cells = secondaryStats(analyzeRun(w.finish()));
      expect(cells.length).toBe(drill === 'tracking' ? 3 : drill === 'flicks' ? 6 : 5);
      if (drill !== 'tracking') expect(cells.find((c) => c.key === 'hits')!.value).toBe('6');
    }
  });
});

describe('best difference', () => {
  it('is null without a previous best', () => {
    expect(bestDiff(null, 400)).toBeNull();
    expect(bestDiff(380, 400)).toBe(20);
    expect(bestDiff(450, 400)).toBe(-50);
  });
  it('is signed at the score precision', () => {
    expect(formatDiff('gridshot', 40)).toEqual({ text: '+40', sign: 1 });
    expect(formatDiff('gridshot', -150)).toEqual({ text: '-150', sign: -1 });
    expect(formatDiff('flicks', -0.123)).toEqual({ text: '-0.12', sign: -1 });
    expect(formatDiff('tracking', 2.26)).toEqual({ text: '+2.3', sign: 1 });
  });
  it('a difference that rounds to zero has no sign', () => {
    expect(formatDiff('gridshot', 0)).toEqual({ text: '0', sign: 0 });
    expect(formatDiff('flicks', -0.001)).toEqual({ text: '0.00', sign: 0 });
    expect(formatDiff('tracking', 0.04)).toEqual({ text: '0.0', sign: 0 });
  });
});

describe('scoreParts', () => {
  it('splits the formatted score into number and unit', () => {
    expect(scoreParts('gridshot', 1520)).toEqual({ figure: '1520', unit: '' });
    expect(scoreParts('flicks', 4.256)).toEqual({ figure: '4.26', unit: ' bits/s' });
    expect(scoreParts('tracking', 87.34)).toEqual({ figure: '87.3', unit: '%' });
    // the big number of switch tracking: its kills, with their unit
    expect(scoreParts('switchtrack', 41)).toEqual({ figure: '41', unit: ' kills' });
    expect(scoreParts('switchflick', 41)).toEqual({ figure: '41', unit: ' kills' });
    for (const drill of DRILL_IDS) {
      const p = scoreParts(drill, 12.345);
      expect(p.figure + p.unit).toBe(formatScore(drill, 12.345));
    }
  });
});

describe('runLabel', () => {
  it('a run length in seconds; clusters, a race to its count, by the count', () => {
    expect(runLabel('gridshot', 30000)).toBe('30 s');
    expect(runLabel('tracking', 15000)).toBe('15 s');
    expect(runLabel('clusters', 120000)).toBe('150 kills');
    // A run's own count.
    expect(runLabel('clusters', 120000, 60)).toBe('60 kills');
    expect(runLabel('gridshot', 30000, 60)).toBe('30 s');
  });
});

describe('lengthLabel', () => {
  it('whole and fractional seconds', () => {
    expect(lengthLabel(30000)).toBe('30 s');
    expect(lengthLabel(1500)).toBe('1.5 s');
    expect(lengthLabel(8000)).toBe('8 s');
  });
});

describe('playlist labels', () => {
  it('a playlist length as m:ss', () => {
    expect(clockLabel(90000)).toBe('1:30');
    expect(clockLabel(9000)).toBe('0:09');
    expect(clockLabel(600000)).toBe('10:00');
  });
  it('a total difference at one decimal', () => {
    const one = (v: number) => v.toFixed(1);
    expect(formatSignedDiff(2.34, one)).toEqual({ text: '+2.3', sign: 1 });
    expect(formatSignedDiff(-0.96, one)).toEqual({ text: '-1.0', sign: -1 });
    expect(formatSignedDiff(0.04, one)).toEqual({ text: '0.0', sign: 0 });
  });
});

describe('boardText', () => {
  it('the rank and share when verified, held, unranked once it went up unranked, checking or waiting while queued', () => {
    expect(boardText({ state: 'verified', rank: 12, total: 400 })).toBe('#12 · top 3%');
    expect(boardText({ state: 'verified', rank: 1, total: 19 })).toBe('#1');
    expect(boardText({ state: 'verified', rank: 1, total: 1 })).toBe('#1');
    expect(boardText({ state: 'verified', rank: 12, total: null })).toBe('#12');
    expect(boardText({ state: 'verified', rank: 7, total: null })).toBe('#7');
    // Past the top half the share is left out, as on the profile and the boards.
    expect(boardText({ state: 'verified', rank: 50, total: 100 })).toBe('#50 · top 50%');
    expect(boardText({ state: 'verified', rank: 51, total: 100 })).toBe('#51');
    // Verified, but the rank could not be read: the board page has the number.
    expect(boardText({ state: 'verified', rank: null, total: null })).toBe('ranked');
    expect(boardText({ state: 'verified', rank: null, total: 40 })).toBe('ranked');
    // Counted, but not the player's best on its board (the run page): no place there.
    expect(boardText({ state: 'verified', rank: null, total: null, placed: false })).toBe('-');
    expect(boardText({ state: 'held' })).toBe('held');
    expect(boardText({ state: 'queued' })).toBe('checking');
    // Not sent: a run was live, or the device is offline.
    expect(boardText({ state: 'waiting' })).toBe('waiting');
    // Judged unverified, or played without the ticket it waited for: said plainly.
    expect(boardText({ state: 'unverified' })).toBe('unranked');
    // A daily run that went up after its day closed (the day's end plus the grace): says why.
    expect(boardText({ state: 'unverified', closed: true })).toBe('daily closed');
  });
});
