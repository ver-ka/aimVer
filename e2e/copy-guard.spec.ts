import { expect, test, type Page } from '@playwright/test';
import { noSentences } from './helpers';

// The guard's own tests: `noSentences` on small pages, so a rule that stopped checking would fail here.

const view = (page: Page, html: string): Promise<void> => page.setContent(`<div data-testid="v">${html}</div>`);
const passes = async (page: Page, html: string, opts: { strict?: boolean; hints?: boolean } = {}, extra: string[] = []) => {
  await view(page, html);
  await noSentences(page, 'v', extra, opts);
};
const fails = async (page: Page, html: string, opts: { strict?: boolean; hints?: boolean } = {}, extra: string[] = []) => {
  await view(page, html);
  await expect(noSentences(page, 'v', extra, opts)).rejects.toThrow();
};

test('plain labels and numbers pass', async ({ page }) => {
  await passes(page, '<h2>Best in Gridshot</h2><p>Average of 10</p><span>30 s</span><span>4.48</span><span>cm/360</span>');
  await passes(page, '<button aria-label="Share" placeholder="Name">Start method</button>');
});

test('player text is exempt', async ({ page }) => {
  await passes(page, '<span data-player>Warmup B</span><span data-player><b>GG EZ!</b></span>');
  await passes(page, '<h3 data-player>vexAim</h3>', { strict: true });
});

test('title case, punctuation, titles and hidden labels fail', async ({ page }) => {
  await fails(page, '<p>Start Method</p>');
  await fails(page, '<p>Shoot to start!</p>');
  await fails(page, '<p>Why?</p>');
  await fails(page, '<p>One; two</p>');
  await fails(page, '<p>Done.</p>');
  await fails(page, '<p title="Tip">Start</p>');
  await fails(page, '<button aria-label="Sign In">x</button>');
  await fails(page, '<button aria-label="Share it now, please, right away, thanks">x</button>');
});

test('hints need the option and a short text with no full stop', async ({ page }) => {
  await fails(page, '<span data-hint="Short tip">Start</span>');
  await passes(page, `<span data-hint="${'a'.repeat(64)}">Start</span>`, { hints: true });
  await fails(page, `<span data-hint="${'a'.repeat(65)}">Start</span>`, { hints: true });
  await fails(page, '<span data-hint="Ends here.">Start</span>', { hints: true });
});

test('strict: headings, buttons and labels start with a capital, number, name or unit', async ({ page }) => {
  await passes(page, '<h1>History</h1><button>15</button><label>cm/360</label><th>aimVer dark</th><legend>#3</legend>', { strict: true });
  await passes(page, '<button><svg></svg></button><button class="btn"></button>', { strict: true });
  await fails(page, '<h2>history</h2>', { strict: true });
  await fails(page, '<button>restart</button>', { strict: true });
  await fails(page, '<div class="btn">restart</div>', { strict: true });
  await fails(page, '<div role="tab">best</div>', { strict: true });
  await passes(page, '<h2>history</h2>');
});

test('an extra name is allowed', async ({ page }) => {
  await fails(page, '<p>Visit St Lucia</p>');
  await passes(page, '<p>Visit St Lucia</p>', {}, ['St Lucia']);
});
