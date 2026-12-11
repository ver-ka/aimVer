// The local sounds are other games' files: they are made on the owner's machine and never committed.

import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('the local sounds stay out of git', () => {
  it('no file under public/sfx/local is tracked by git', () => {
    const out = execFileSync('git', ['ls-files', 'public/sfx/local'], { cwd: resolve(__dirname, '..', '..'), encoding: 'utf8' });
    expect(out.trim()).toBe('');
  });
});
