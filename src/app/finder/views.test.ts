import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FinderCheckPaused, FinderPaused, FinderResult, Reset } from './views';

const noop = () => {};

/** Each `<button>` in the markup: its class and its text. */
function buttons(html: string): { cls: string; text: string }[] {
  return [...html.matchAll(/<button[^>]*class="([^"]*)"[^>]*>(.*?)<\/button>/g)].map((m) => ({ cls: m[1], text: m[2].replace(/<[^>]*>/g, '') }));
}

describe('finder views', () => {
  it('a result with no fit keeps one primary: Next session', () => {
    const out = buttons(renderToStaticMarkup(createElement(FinderResult, { view: null, computing: false, used: false, onUse: noop, onNext: noop, onBack: noop, onReset: noop })));
    expect(out.find((b) => b.text === 'Next session')?.cls).toBe('btn primary');
    expect(out.filter((b) => b.cls.includes('primary'))).toHaveLength(1);
  });

  it('every action is a shared button: reset, the pause and the turn check pause', () => {
    const all = [
      ...buttons(renderToStaticMarkup(createElement(Reset, { onReset: noop }))),
      ...buttons(renderToStaticMarkup(createElement(FinderPaused, { place: 'Block 3 / 10', ready: true, onResume: noop, onQuit: noop }))),
      ...buttons(renderToStaticMarkup(createElement(FinderCheckPaused, { ready: true, onResume: noop, onMatch: noop, onNoMatch: noop, onQuit: noop }))),
    ];
    expect(all.map((b) => b.text)).toEqual(['Reset', 'Quit', 'It matches', 'It does not', 'Quit']);
    for (const b of all) expect(b.cls.split(' '), b.text).toContain('btn');
  });
});
