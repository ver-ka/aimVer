import { describe, expect, it } from 'vitest';
import { showLastColumn } from './PlaylistResult';

const row = (over: { warmup?: boolean; last?: object | null }) => ({ warmup: false, last: null, ...over });

describe('showLastColumn', () => {
  it('only when some row has a last time', () => {
    expect(showLastColumn([row({}), row({})])).toBe(false);
    expect(showLastColumn([row({ warmup: true }), row({})])).toBe(false);
    expect(showLastColumn([row({ warmup: true }), row({ last: { score: 1, scoreText: '1', accuracy: 1 } })])).toBe(true);
  });
});
