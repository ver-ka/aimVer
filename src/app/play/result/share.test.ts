import { describe, expect, it, vi } from 'vitest';
import type { RunStatus } from '../../../sync/hooks';
import { canSystemShare, copyText, runShareUrl, shareLine, shareMessage, shareRun, shareShown, systemShare, xIntentUrl, type ShareRun } from './share';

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

  it('shareRun: shared, copied, or none when the sheet or the clipboard refuses', async () => {
    // The system sheet: shared, with the URL alone; the clipboard untouched.
    const share = vi.fn(async () => {});
    const writeText = vi.fn(async () => {});
    expect(await shareRun(URL_, { share, clipboard: { writeText } })).toBe('shared');
    expect(share).toHaveBeenCalledWith({ url: URL_ });
    expect(writeText).not.toHaveBeenCalled();

    // The sheet dismissed: nothing happened.
    const cancelled = vi.fn(() => Promise.reject(new DOMException('cancelled', 'AbortError')));
    expect(await shareRun(URL_, { share: cancelled, clipboard: { writeText } })).toBe('none');
    expect(writeText).not.toHaveBeenCalled();

    // No sheet: the link copied.
    expect(await shareRun(URL_, { clipboard: { writeText } })).toBe('copied');
    expect(writeText).toHaveBeenCalledWith(URL_);

    // The clipboard refused, or neither there.
    const refused = vi.fn(() => Promise.reject(new DOMException('denied', 'NotAllowedError')));
    expect(await shareRun(URL_, { clipboard: { writeText: refused } })).toBe('none');
    expect(await shareRun(URL_, {})).toBe('none');
    // A share that throws before it answers is refused too, never a rejection.
    const throws = () => {
      throw new TypeError('no');
    };
    expect(await shareRun(URL_, { share: throws })).toBe('none');
  });
});
