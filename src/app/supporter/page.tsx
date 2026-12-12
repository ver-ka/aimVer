import type { Metadata } from 'next';
import type { ReactElement, ReactNode } from 'react';
import { NAME_COLOURS } from '../../account/nameColours';
import { PACKS, TIER_MONTHS } from '../../account/supporter';
import { Button } from '../components/Button';
import { SUPPORTER_THEMES, themeLabel } from '../mode';
import { BadgeIcon } from '../u/parts/BadgeIcon';
import { packName, packPrice } from './logic';
import { SoundPreviews, SupporterStatus } from './SupporterClient';

// What supporter is, honestly and short: the five cosmetic perks with small previews, the three packs
// (shown, not sold: buying opens with payments, so each buy is a disabled `coming soon`), and the terms of
// sale, the one place they are written (the privacy page links here). A server page with no data reads;
// the viewer's own status and the sound previews are the client parts. Lowercase labels, no sentence
// punctuation (the copy guard), like every page but the privacy page. Linked from the account menu and
// from each locked perk, nowhere else: no banners, no popups.

export const metadata: Metadata = { title: 'supporter · aimVer' };

/** The tokens a theme's strip shows, as the theme picker's (settings/sections/ThemePicker.tsx). */
const SWATCHES = ['--bg', '--fg', '--blue', '--red', '--green', '--yellow'] as const;

function Perk({ title, art, children }: { title: string; art: ReactNode; children: ReactNode }): ReactElement {
  return (
    <li className="sp-perk">
      <div className="sp-art">{art}</div>
      <div>
        <h3>{title}</h3>
        <p>{children}</p>
      </div>
    </li>
  );
}

export default function SupporterPage() {
  return (
    <main className="page sp" data-testid="supporter">
      <h1 className="sp-title">supporter</h1>
      <p className="sp-lede">aimVer is made by one person — supporter keeps it running</p>
      <p>cosmetic only — supporters get no gameplay or ranking advantage</p>
      <SupporterStatus />

      <section>
        <h2>perks</h2>
        <ul className="sp-perks" data-testid="supporter-perks">
          <Perk
            title="supporter badge"
            art={
              <span className="sp-badges">
                {TIER_MONTHS.map((m, i) => (
                  <span key={m} className="sp-badge">
                    <BadgeIcon id="supporter" tier={(i + 1) as 1 | 2 | 3} />
                    <span className="sp-small">{m}+</span>
                  </span>
                ))}
              </span>
            }
          >
            three tiers by months supported — yours to keep after your time ends
          </Perk>
          <Perk
            title="name colour"
            art={
              <span className="sp-colours" data-testid="supporter-colours" aria-hidden="true">
                {NAME_COLOURS.map((c) => (
                  <i key={c.id} style={{ background: `var(--name-${c.id})` }} />
                ))}
              </span>
            }
          >
            your name in one of 12 colours on the leaderboards, your profile and in rooms
          </Perk>
          <Perk title="sounds" art={<SoundPreviews />}>
            three more sounds for hits, kills, misses or tracking: glass, arcade and soft
          </Perk>
          <Perk
            title="themes"
            art={
              <span className="sp-themes" data-testid="supporter-themes">
                {SUPPORTER_THEMES.map((t) => (
                  <span key={t} className="sp-theme">
                    <span className="theme-strip" data-theme={t} aria-hidden="true">
                      {SWATCHES.map((v) => (
                        <i key={v} style={{ background: `var(${v})` }} />
                      ))}
                    </span>
                    <span className="sp-small">{themeLabel(t)}</span>
                  </span>
                ))}
              </span>
            }
          >
            two more colour themes: nebula for dark mode, sand for light
          </Perk>
          <Perk
            title="profile banner"
            art={
              <span className="sp-banner" data-testid="supporter-banner" aria-hidden="true">
                <i className="sp-banner-av" />
                <i className="sp-banner-line" />
              </span>
            }
          >
            a still picture across the top of your profile
          </Perk>
        </ul>
      </section>

      <section>
        <h2>packs</h2>
        <ul className="sp-packs">
          {PACKS.map((p) => (
            <li key={p.id} className="sp-pack" data-testid="supporter-pack">
              <span className="sp-pack-name">{packName(p)}</span>
              <span className="sp-pack-price">{packPrice(p)}</span>
              <span className="sp-pack-days">{p.days} days</span>
              <Button className="sp-buy" disabled>
                coming soon
              </Button>
            </li>
          ))}
        </ul>
      </section>

      <section id="terms">
        <h2>terms of sale</h2>
        <ul className="sp-terms">
          <li>a pack is a set number of days — a month is 30 days</li>
          <li>your time starts when you buy, or when the time you already have runs out</li>
          <li>no subscription: you buy time, it never renews</li>
          <li>when your time ends the perks switch off and your choices are kept for when you come back — the badge stays</li>
          <li>refunds on request within 14 days if the time is mostly unused — chargebacks remove the time</li>
          <li>a banner that breaks the rules can be taken down — your time stays</li>
        </ul>
      </section>
    </main>
  );
}
