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

function row(rank: number): BoardRow {
  return { rank, userId: `u${rank}`, handle: `p${rank}`, avatarUrl: null, country: null, runId: `r${rank}`, score: 1000 - rank, accuracy: 0.9, cm360: 34, at: '2026-12-01T10:00:00.000Z', hasLog: true, badge: null };
}

describe('the board table', () => {
  it('does not prefetch a row\'s profile or run: a full page would ask for two per row in view', () => {
    const rows: RowsRead = { key: 'k', board: { drill: 'gridshot', durationMs: 30000 }, period: 'all', page: 1, res: { ok: true, data: { rows: [row(1), row(2)], total: 2 } } };
    renderToStaticMarkup(createElement(BoardTable, { rows, rowsKey: 'k', own: null, ownId: null, onRetry: () => {}, onRetryOwn: () => {} }));
    const rowLinks = links.filter((l) => l.href.startsWith('/u/') || l.href.startsWith('/run/'));
    expect(rowLinks.map((l) => l.href)).toEqual(['/u/p1', '/run/u1/r1', '/u/p2', '/run/u2/r2']);
    for (const l of rowLinks) expect(l.prefetch).toBe(false);
  });
});
