import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./ui.css', import.meta.url), 'utf8');
const rule = /\.fps-counter\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';

describe('the fps counter box', () => {
  it('has a fixed size and isolates layout, so a new digit moves nothing', () => {
    expect(rule).toMatch(/width:\s*9ch/);
    expect(rule).toMatch(/height:\s*1\.3em/);
    const contain = /contain:\s*([^;]+);/.exec(rule)?.[1] ?? '';
    expect(contain.split(/\s+/)).toEqual(expect.arrayContaining(['layout', 'size']));
  });
  it('does not clip its text-shadow halo (no paint containment, no strict or content)', () => {
    const contain = /contain:\s*([^;]+);/.exec(rule)?.[1] ?? '';
    expect(contain).not.toMatch(/\b(paint|strict|content)\b/);
  });
});
