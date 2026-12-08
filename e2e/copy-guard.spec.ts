import { expect, test, type Page } from '@playwright/test';
import { noSentences } from './helpers';

// The guard's own tests: `noSentences` on small pages, so a rule that stopped checking would fail here.

const view = (page: Page, html: string): Promise<void> => page.setContent(`<div data-testid="v">${html}</div>`);
const passes = async (page: Page, html: string, opts: { hints?: boolean } = {}, extra: string[] = []) => {
  await view(page, html);
  await noSentences(page, 'v', extra, opts);
};
const fails = async (page: Page, html: string, opts: { hints?: boolean } = {}, extra: string[] = []) => {
  await view(page, html);
  await expect(noSentences(page, 'v', extra, opts)).rejects.toThrow();
};

test('plain labels and numbers pass', async ({ page }) => {
  await passes(page, '<h2>best in gridshot</h2><p>average of 10</p><span>30 s</span><span>4.48</span><span>cm/360</span>');
  await passes(page, '<button aria-label="share" placeholder="name">start method</button>');
  await passes(page, '<h1>history</h1><button>15</button><label>cm/360</label><th>aimVer dark</th><legend>#3</legend>');
  await passes(page, '<button><svg></svg></button><button class="btn"></button><p>sign in with Discord</p>');
  // the wordmark, its V in its own span, reads whole
  await passes(page, '<a><span class="logo-word">aim<span class="logo-v">V</span>er</span></a>');
  // a key cap is one capital letter alone; its label stays lowercase
  await passes(page, '<div><b>R</b> restart <b>F</b> fullscreen <b>esc</b> home</div>');
  await fails(page, '<div><b>R</b> Restart</div>');
  await fails(page, '<div><b>RR</b> restart</div>');
});

test('player text is exempt', async ({ page }) => {
  await passes(page, '<span data-player>Warmup B</span><span data-player><b>GG EZ!</b></span>');
  await passes(page, '<h3 data-player>vexAim</h3>');
});

test('capitals, punctuation, titles and hidden labels fail', async ({ page }) => {
  await fails(page, '<p>Start method</p>');
  await fails(page, '<h2>History</h2>');
  await fails(page, '<button>Restart</button>');
  await fails(page, '<div class="btn">Restart</div>');
  await fails(page, '<div role="tab">Best</div>');
  await fails(page, '<p>shoot to start!</p>');
  await fails(page, '<p>why?</p>');
  await fails(page, '<p>one; two</p>');
  await fails(page, '<p>done.</p>');
  await fails(page, '<p title="tip">start</p>');
  await fails(page, '<button aria-label="Sign in">x</button>');
  await fails(page, '<input placeholder="Name">');
  await fails(page, '<button aria-label="share it now, please, right away, thanks">x</button>');
});

test('hints need the option and a short lowercase text with no full stop', async ({ page }) => {
  await fails(page, '<span data-hint="short tip">start</span>');
  await passes(page, `<span data-hint="${'a'.repeat(64)}">start</span>`, { hints: true });
  await fails(page, `<span data-hint="${'a'.repeat(65)}">start</span>`, { hints: true });
  await fails(page, '<span data-hint="ends here.">start</span>', { hints: true });
  await fails(page, '<span data-hint="Short tip">start</span>', { hints: true });
  await fails(page, '<label>Sens</label>', { hints: true });
});

test('an extra name is allowed', async ({ page }) => {
  await fails(page, '<p>visit St Lucia</p>');
  await passes(page, '<p>visit St Lucia</p>', {}, ['St Lucia']);
});
