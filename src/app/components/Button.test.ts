import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Button, ButtonLink, IconButton, IconLink } from './Button';
import { BackIcon, DeleteIcon, EditIcon, PlayIcon } from './icons';

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe('Button', () => {
  it('is a secondary button of type button by default', () => {
    const out = html(createElement(Button, null, 'Save'));
    expect(out).toContain('type="button"');
    expect(out).toContain('class="btn"');
    expect(out).not.toContain('primary');
  });

  it('takes the primary kind, a given type and an icon before the text', () => {
    const out = html(createElement(Button, { kind: 'primary', type: 'submit', icon: createElement(PlayIcon) }, 'Start'));
    expect(out).toContain('type="submit"');
    expect(out).toContain('class="btn primary"');
    expect(out.indexOf('<svg')).toBeLessThan(out.indexOf('Start'));
  });

  it('keeps a caller class and passes the disabled state on', () => {
    const out = html(createElement(Button, { className: 'x', disabled: true }, 'Go'));
    expect(out).toContain('class="btn x"');
    expect(out).toContain('disabled');
  });
});

describe('ButtonLink', () => {
  it('is an anchor with the button classes', () => {
    const out = html(createElement(ButtonLink, { href: '/custom', kind: 'primary' }, 'New'));
    expect(out).toContain('<a ');
    expect(out).toContain('href="/custom"');
    expect(out).toContain('class="btn primary"');
  });
});

describe('IconButton and IconLink', () => {
  it('carry the label as aria-label and data-tip, with no visible text and no title', () => {
    const out = html(createElement(IconButton, { label: 'Delete', icon: createElement(DeleteIcon) }));
    expect(out).toContain('aria-label="Delete"');
    expect(out).toContain('data-tip="Delete"');
    expect(out).toContain('type="button"');
    expect(out).toContain('class="btn-icon"');
    expect(out).not.toContain('title=');
    expect(out.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, '')).toBe('');
  });

  it('a link form is an anchor with the same attributes', () => {
    const out = html(createElement(IconLink, { href: '/', label: 'Back', icon: createElement(BackIcon) }));
    expect(out).toContain('<a ');
    expect(out).toContain('aria-label="Back"');
    expect(out).toContain('data-tip="Back"');
    expect(out).not.toContain('title=');
  });
});

describe('the action icons', () => {
  it('draw on the 16 grid with one stroke width, hidden from the accessibility tree', () => {
    for (const Icon of [PlayIcon, EditIcon, DeleteIcon, BackIcon]) {
      const out = html(createElement(Icon, {}));
      expect(out).toContain('viewBox="0 0 16 16"');
      expect(out).toContain('stroke-width="1.5"');
      expect(out).toContain('aria-hidden="true"');
    }
  });
});
