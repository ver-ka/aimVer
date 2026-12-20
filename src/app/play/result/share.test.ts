import { describe, expect, it, vi } from 'vitest';
import type { RunStatus } from '../../../sync/hooks';
import {
  canSystemShare,
  copyText,
  dailyScoreText,
  dailyShareMessage,
  dailyShareUrl,
  runShareUrl,
  shareLine,
  shareLineOf,
  shareMessage,
  shareShown,
  systemShare,
  xIntentUrl,
  type ShareRun,
} from './share';

const UID = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const URL_ = `http://localhost:3100/run/${UID}/${ID}`;

describe('share', () => {
  it('shareShown for any verified run, new best or not', () => {
    expect(shareShown({ state: 'verified', rank: 1, total: 1, newBest: true })).toBe(true);
    expect(shareShown({ state: 'verified', rank: 3, total: 9, newBest: false })).toBe(true);
    expect(shareShown({ state: 'verified', rank: 1, total: 1 })).toBe(true);
    const without: RunStatus[] = [{ state: 'queued' }, { state: 'held' }, { state: 'unverified' }];
    for (const s of without) expect(shareShown(s), JSON.stringify(s)).toBe(false);
    expect(shareShown(undefined)).toBe(false);
  });

  it('shareMessage: own run, another handle, and no length for clusters', () => {
    const run = (r: Partial<ShareRun>): ShareRun => ({ drill: 'gridshot', durationMs: 30000, score: 1234, handle: null, ...r });
    expect(shareMessage(run({}))).toBe('i got 1234 in gridshot 30 s on aimVer');
    expect(shareMessage(run({ drill: 'flicks', durationMs: 60000, score: 4.48 }))).toBe('i got 4.48 bits/s in flicks 60 s on aimVer');
    expect(shareMessage(run({ drill: 'tracking', score: 81.9 }))).toBe('i got 81.9% in tracking 30 s on aimVer');
    expect(shareMessage(run({ drill: 'clusters', durationMs: 60000, score: 912, handle: 'vex' }))).toBe('vex got 912 in clusters on aimVer');
    expect(shareMessage(run({ drill: 'switchtrack', score: 41 }))).toBe('i got 41 kills in switch tracking 30 s on aimVer');
    expect(shareMessage(run({ drill: 'switchflick', durationMs: 15000, score: 3650 }))).toBe('i got 3650 kills in switch flicking 15 s on aimVer');
  });

  it('shareLine: the message, a colon, a space and the link', () => {
    const r: ShareRun = { drill: 'gridshot', durationMs: 30000, score: 1234, handle: null };
    expect(shareLine(r, URL_)).toBe(`i got 1234 in gridshot 30 s on aimVer: ${URL_}`);
  });

  it('xIntentUrl: X post intent; text and url decode back exactly', () => {
    const message = 'a_b-c.d got 4.48 bits/s in flicks 30 s & 81.9% on aimVer';
    const out = new URL(xIntentUrl(message, URL_));
    expect(out.origin + out.pathname).toBe('https://x.com/intent/tweet');
    expect(out.searchParams.get('text')).toBe(message);
    expect(out.searchParams.get('url')).toBe(URL_);
  });

  it('copyText: failed without a clipboard or when it refuses, done with the exact text', async () => {
    expect(await copyText('hi', {})).toBe('failed');
    const refused = vi.fn(() => Promise.reject(new DOMException('denied', 'NotAllowedError')));
    expect(await copyText('hi', { clipboard: { writeText: refused } })).toBe('failed');
    const throws = () => {
      throw new TypeError('no');
    };
    expect(await copyText('hi', { clipboard: { writeText: throws } })).toBe('failed');
    const writeText = vi.fn(async () => {});
    expect(await copyText('a: b', { clipboard: { writeText } })).toBe('done');
    expect(writeText).toHaveBeenCalledWith('a: b');
  });

  it('systemShare: message and link; a cancelled sheet is done, a refusal failed', async () => {
    const share = vi.fn(async () => {});
    expect(await systemShare('msg', URL_, { share })).toBe('done');
    expect(share).toHaveBeenCalledWith({ text: 'msg', url: URL_ });
    const cancelled = vi.fn(() => Promise.reject(new DOMException('cancelled', 'AbortError')));
    expect(await systemShare('msg', URL_, { share: cancelled })).toBe('done');
    const refused = vi.fn(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
    expect(await systemShare('msg', URL_, { share: refused })).toBe('failed');
    const throws = () => {
      throw new TypeError('no');
    };
    expect(await systemShare('msg', URL_, { share: throws })).toBe('failed');
    expect(await systemShare('msg', URL_, {})).toBe('failed');
    expect(canSystemShare({ share })).toBe(true);
    expect(canSystemShare({})).toBe(false);
  });

  it('runShareUrl: the origin and the run page', () => {
    expect(runShareUrl('http://localhost:3100', UID, ID)).toBe(URL_);
  });

  it('dailyShareMessage: number, score and rank of total; without a rank, none', () => {
    expect(dailyShareMessage({ number: 12, drill: 'gridshot', score: 8450, rank: 3, total: 41 })).toBe('aimVer daily #12 · 8,450 · #3 of 41');
    expect(dailyShareMessage({ number: 12, drill: 'gridshot', score: 8450, rank: null, total: null })).toBe('aimVer daily #12 · 8,450');
    expect(dailyShareMessage({ number: 3, drill: 'flicks', score: 4.48, rank: 1, total: 2 })).toBe('aimVer daily #3 · 4.48 bits/s · #1 of 2');
    expect(dailyShareMessage({ number: 7, drill: 'tracking', score: 81.9, rank: null, total: null })).toBe('aimVer daily #7 · 81.9%');
    // a rank with no total reads as no rank
    expect(dailyShareMessage({ number: 12, drill: 'precision', score: 912, rank: 2, total: null })).toBe('aimVer daily #12 · 912');
  });

  it('dailyScoreText: thousands grouped for points drills only', () => {
    expect(dailyScoreText('gridshot', 8450)).toBe('8,450');
    expect(dailyScoreText('clusters', 12345.4)).toBe('12,345');
    expect(dailyScoreText('precision', 999)).toBe('999');
    expect(dailyScoreText('flicks', 4.48)).toBe('4.48 bits/s');
    expect(dailyScoreText('tracking', 81.9)).toBe('81.9%');
  });

  it('dailyShareUrl: the daily page of that day', () => {
    expect(dailyShareUrl('http://localhost:3100', 12)).toBe('http://localhost:3100/daily?day=12');
  });

  it('shareLineOf: any message, a colon, a space and the link; shareLine is it over shareMessage', () => {
    expect(shareLineOf('aimVer daily #12 · 8,450', URL_)).toBe(`aimVer daily #12 · 8,450: ${URL_}`);
    const r: ShareRun = { drill: 'gridshot', durationMs: 30000, score: 1234, handle: null };
    expect(shareLine(r, URL_)).toBe(shareLineOf(shareMessage(r), URL_));
  });
});
