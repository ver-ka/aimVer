// @vitest-environment jsdom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { BoardRow } from '../../account/backend';
import type { RowsRead } from './BoardTable';

// Every link the table draws, with its prefetch setting (Next prefetches a link in view unless told not to).
const links = vi.hoisted(() => [] as { href: string; prefetch: unknown }[]);
vi.mock('next/link', async () => {
  const { createElement: h } = await import('react');
  return {
    default: ({ href, prefetch, children, ...rest }: { href: string; prefetch?: unknown; children: unknown }) => {
      links.push({ href, prefetch });
      return h('a', { href, ...rest }, children as never);
    },
  };
});

const { BoardTable } = await import('./BoardTable');

function row(rank: number, badge: BoardRow['badge'] = null, badgeTier: BoardRow['badgeTier'] = null): BoardRow {
  return { rank, userId: `u${rank}`, handle: `p${rank}`, avatarUrl: null, country: null, runId: `r${rank}`, score: 1000 - rank, accuracy: 0.9, cm360: 34, at: '2026-12-01T10:00:00.000Z', hasLog: true, badge, nameColour: null, badgeTier };
}

function table(rs: BoardRow[], own: { row: BoardRow; total: number } | null = null): HTMLElement {
  const rows: RowsRead = { key: 'k', board: { drill: 'gridshot', durationMs: 30000 }, period: 'all', page: 1, res: { ok: true, data: { rows: rs, total: 200 } } };
  const html = renderToStaticMarkup(
    createElement(BoardTable, { rows, rowsKey: 'k', own: own === null ? null : { ok: true, data: own }, ownId: own?.row.userId ?? null, onRetry: () => {}, onRetryOwn: () => {} }),
  );
  const el = document.createElement('div');
  el.innerHTML = html;
  return el;
}

describe('the board table', () => {
  it('does not prefetch a row\'s profile or run: a full page would ask for two per row in view', () => {
    const rows: RowsRead = { key: 'k', board: { drill: 'gridshot', durationMs: 30000 }, period: 'all', page: 1, res: { ok: true, data: { rows: [row(1), row(2)], total: 2 } } };
    renderToStaticMarkup(createElement(BoardTable, { rows, rowsKey: 'k', own: null, ownId: null, onRetry: () => {}, onRetryOwn: () => {} }));
    const rowLinks = links.filter((l) => l.href.startsWith('/u/') || l.href.startsWith('/run/'));
    expect(rowLinks.map((l) => l.href)).toEqual(['/u/p1', '/run/u1/r1', '/u/p2', '/run/u2/r2']);
    for (const l of rowLinks) expect(l.prefetch).toBe(false);
  });

  it('a row with a badge has one lb-badge named for it; null has none', () => {
    const el = table([row(1, 'first'), row(2, null), row(3, 'podium')], { row: row(150, 'beta'), total: 200 });
    const trs = [...el.querySelectorAll('tr[data-testid=lb-row], tr[data-testid=lb-pinned]')];
    expect(trs.map((tr) => tr.querySelectorAll('[data-testid=lb-badge]').length)).toEqual([1, 0, 1, 1]);
    const badges = [...el.querySelectorAll('[data-testid=lb-badge]')];
    // out of the tab order (a page would hold 100 more stops), still focused by a tap or click; named as a badge (not read as the row's own rank); its tip, hidden from screen readers, the name and what it is for
    expect(badges.map((b) => [b.getAttribute('data-badge'), b.getAttribute('aria-label'), b.getAttribute('role'), b.getAttribute('tabindex')])).toEqual([
      ['first', '#1 badge', 'img', '-1'],
      ['podium', 'season podium badge', 'img', '-1'],
      ['beta', 'beta tester badge', 'img', '-1'],
    ]);
    expect(badges.map((b) => [b.querySelector('.lb-tip')!.getAttribute('aria-hidden'), b.querySelector('.lb-tip-name')!.textContent, b.querySelector('.lb-tip-about')!.textContent])).toEqual([
      ['true', '#1', 'on an all-time board'],
      ['true', 'season podium', 'top 3 in a monthly season'],
      ['true', 'beta tester', 'joined before 2027'],
    ]);
    // beside the handle, after it, in the handle's line; one small ring in the badge's colour
    for (const b of badges) {
      expect(b.parentElement!.className).toBe('lb-who');
      expect(b.previousElementSibling!.className).toBe('lb-handle');
      expect(b.querySelectorAll('.bdg.bdg-small')).toHaveLength(1);
      expect(b.querySelectorAll('svg')).toHaveLength(1);
    }
  });
});

describe('the board table, supporter badges', () => {
  it('a supporter row draws its tier: as many rings as the tier, its tip naming the months', () => {
    const el = table([row(1, 'supporter', 1), row(2, 'supporter', 2), row(3, 'supporter', 3), row(4, 'beta')]);
    const badges = [...el.querySelectorAll('[data-testid=lb-badge]')];
    expect(badges.map((b) => [b.getAttribute('data-badge'), b.getAttribute('aria-label'), b.querySelector('.bdg')!.getAttribute('data-tier'), b.querySelectorAll('.bdg-ring').length])).toEqual([
      ['supporter', 'supporter badge', '1', 1],
      ['supporter', 'supporter badge', '2', 2],
      ['supporter', 'supporter badge', '3', 3],
      ['beta', 'beta tester badge', null, 1],
    ]);
    expect(badges.map((b) => b.querySelector('.lb-tip-name')!.textContent)).toEqual(['supporter · 1+ months', 'supporter · 6+ months', 'supporter · 24+ months', 'beta tester']);
  });
});

describe('the board table, given its own links', () => {
  it('pages by pageHref, and with runLinks false no score opens a run page', () => {
    links.length = 0;
    const many = Array.from({ length: 100 }, (_, i) => row(i + 1));
    const rows: RowsRead = { key: 'k', board: { drill: 'gridshot', durationMs: 30000 }, period: 'today', page: 2, res: { ok: true, data: { rows: many, total: 250 } } };
    const html = renderToStaticMarkup(
      createElement(BoardTable, { rows, rowsKey: 'k', own: null, ownId: null, onRetry: () => {}, onRetryOwn: () => {}, pageHref: (n: number) => `/daily?day=4&page=${n}`, runLinks: false }),
    );
    expect(links.some((l) => l.href.startsWith('/run/'))).toBe(false);
    expect(html).toContain('href="/daily?day=4&amp;page=1"');
    expect(html).toContain('href="/daily?day=4&amp;page=3"');
  });
});
