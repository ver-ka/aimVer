// @vitest-environment jsdom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BADGES } from '../../../account/badges';
import type { SupporterTier } from '../../../account/supporter';
import { BadgeIcon } from './BadgeIcon';
import { Badges } from './Badges';

function draw(props: Parameters<typeof BadgeIcon>[0]): Element {
  const el = document.createElement('div');
  el.innerHTML = renderToStaticMarkup(createElement(BadgeIcon, props));
  return el.querySelector('.bdg')!;
}

describe('BadgeIcon tiers', () => {
  it('the supporter badge draws one ring more per tier, at both sizes, in its family colour', () => {
    for (const size of ['tile', 'small'] as const) {
      for (const tier of [1, 2, 3] as const) {
        const b = draw({ id: 'supporter', size, tier });
        expect(b.getAttribute('data-tier'), `${size} ${tier}`).toBe(String(tier));
        expect(b.querySelectorAll('.bdg-ring').length, `${size} ${tier}`).toBe(tier);
        expect(b.getAttribute('style')).toBe('--bdg-c:var(--red)');
        // the rings nest: each one smaller than the last, all about the centre
        const rings = [...b.querySelectorAll('.bdg-ring')].map((c) => [c.getAttribute('cx'), c.getAttribute('cy'), Number(c.getAttribute('r'))] as const);
        for (const [cx, cy] of rings) expect([cx, cy]).toEqual(['16', '16']);
        expect(rings.map((r) => r[2])).toEqual(rings.map((r) => r[2]).sort((x, y) => y - x));
        expect(new Set(rings.map((r) => r[2])).size).toBe(tier);
      }
    }
  });

  it('a supporter badge with no tier, or 0, is drawn as the first; other badges take no tier', () => {
    for (const tier of [undefined, 0] as (SupporterTier | undefined)[]) {
      const b = draw({ id: 'supporter', tier });
      expect(b.getAttribute('data-tier')).toBe('1');
      expect(b.querySelectorAll('.bdg-ring')).toHaveLength(1);
    }
    for (const { id } of BADGES.filter((x) => x.id !== 'supporter')) {
      const b = draw({ id, tier: 3 });
      expect(b.hasAttribute('data-tier'), id).toBe(false);
      expect(b.querySelectorAll('.bdg-ring'), id).toHaveLength(1);
    }
  });

  it('the profile strip draws the supporter tier and names it in the tip', () => {
    const el = document.createElement('div');
    el.innerHTML = renderToStaticMarkup(
      createElement(Badges, {
        badges: [
          { id: 'supporter', at: '2026-12-09T00:00:00.000Z', boards: [], backfill: false, tier: 3 },
          { id: 'beta', at: '2026-12-09T00:00:00.000Z', boards: [], backfill: false },
        ],
      }),
    );
    const items = [...el.querySelectorAll('[data-testid=profile-badge]')];
    expect(items.map((i) => i.querySelectorAll('.bdg-ring').length)).toEqual([3, 1]);
    expect(items[0].getAttribute('data-badge-tip')).toBe('supporter · 24+ months · helped keep aimVer running · earned 2026-12-09');
    expect(items[0].querySelector('.pf-tip-name')!.textContent).toBe('supporter · 24+ months');
  });
});
