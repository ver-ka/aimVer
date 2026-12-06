import { describe, expect, it, vi } from 'vitest';
import type { RunStatus } from '../../../sync/hooks';
import { runShareUrl, shareRun, shareShown } from './share';

const UID = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const URL_ = `http://localhost:3100/run/${UID}/${ID}`;

describe('share', () => {
  it('shareShown only for a verified new best', () => {
    expect(shareShown({ state: 'verified', rank: 1, total: 1, newBest: true })).toBe(true);
    // A status stored before newBest existed has none: no share.
    const without: RunStatus[] = [
      { state: 'verified', rank: 1, total: 1 },
      { state: 'verified', rank: 1, total: 1, newBest: false },
      { state: 'queued' },
      { state: 'held' },
      { state: 'unverified' },
    ];
    for (const s of without) expect(shareShown(s), JSON.stringify(s)).toBe(false);
    expect(shareShown(undefined)).toBe(false);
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
