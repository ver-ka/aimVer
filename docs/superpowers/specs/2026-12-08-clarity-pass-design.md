# Clarity pass: design

Date: 2026-12-08. Status: proposed, waiting on the owner's approval.

## Why

Testers (relayed by the owner, 2026-12-06; full list in `.superpowers/backlog/2026-12-06-next-update-feedback.md`) said parts of aimVer are hard to read: some settings and text don't make sense without context, everything lowercase hides what is a title and what can be clicked, buttons look like words, and some graphs are unclear. The owner's decision on 2026-12-08: "Normal capitalisation but keep it aesthetic." Success: a new player can tell at a glance what each screen is, what they can click and what each setting does, and the site still looks like aimVer (clean, Monkeytype-like, One Dark colours, the same type).

## Goals

1. **Normal capitalisation.** Sentence case everywhere the player reads: page titles, headings, buttons, tabs, labels, setting names and options, the start overlay, the result screen and the keys line (`R Restart`). Only the first word and proper nouns get a capital; never Title Case Every Word, never ALL CAPS. Drill names are names and get a capital (`Gridshot`, `Clusters`). The brand stays `aimVer`. Units stay lowercase (`ms`, `cm/360`, `s`). Numbers and player content (handles, bios) are unchanged.
2. **Buttons look like buttons.** One shared button style in three kinds: primary (filled, signature light blue `--blue`, dark text), secondary (outlined) and icon (square, icon only, with an accessible name and a tooltip). Plain text links stay for navigation only (footer, profile links).
3. **Icons for common actions** in the signature light blue: play, edit (pencil), copy, delete, share (already an icon), theme (palette), back. One small inline-SVG icon set drawn to one stroke width; Lucide (ISC licence) is allowed as the source.
4. **Settings make sense.**
   - `Start` becomes **Start method**, with **Shoot to start** and **3, 2, 1**.
   - The **length** setting leaves General: length is chosen where you pick a drill. The stored value stays in settings (the synced shape does not change); the menu's last choice keeps feeding it.
   - Each setting gets a one-line muted hint under its name, saying what it does in plain words (for example, under Start method: "How a run begins"). Short hint lines are allowed in settings and in the sens finder only.
5. **History:** the `playlists` tab is renamed **Custom**.
6. **Start overlay:** **Click a circle to start** under Shoot to start, and the countdown under 3, 2, 1. The separate `shoot` word at the top goes.
7. **Clearer graphs.** The progress chart gets a visible legend naming each line (for example **Run**, **Average of 10**, **Best**), so the yellow and blue lines explain themselves. The result graph gets the same treatment where it has more than one line.
8. **Theme button.** Bottom left of the footer: a palette icon plus the current theme's name. Clicking it opens the theme picker in place. Themes are renamed: ice → **aimVer dark**, frost → **aimVer light**; the other six keep their names, capitalised (**Dusk**, **Ember** …). Stored theme ids do not change.
9. **Firefox aiming safety.** Firefox 140–147 may fire `pointerrawupdate` with zero movement (unverified). Defensive fix: if raw updates arrive with no movement while the mouse is moving, fall back to `pointermove` (`src/input/pointerLock.ts:102`), and fix the stale comment at `:197`.
10. **Parked small fixes:** after closing the share menu, focus leaves the icon so R and Esc work at once (blur on a pointer close); remove the dead `data-share-open` attribute; the start overlay's dim text under light themes reaches 4.5:1 (review finding M1).

## Non-goals

- Routines, badges and in-game drills (the next projects).
- New themes or changes to theme colours, and themes changing the playing map (owner, 2026-12-07: they don't).
- Changing the sens finder's method; only its words follow the new casing.

## Anti-goals

- A busier look. No new fonts, no shadows or gradients on buttons, no emoji, no extra colours beyond the theme tokens. If a screen looks heavier after the pass, it's wrong.
- Long text. Hints are one short line; the rest stays labels and numbers.
- Any change to the arena, HUD layout or a live run's frames.

## Constraints

- The copy guards change with the rule: `labelCaseOk` (src/app/copy.ts) becomes a sentence-case check (first letter may be a capital; elsewhere only proper nouns and drill names), and `noSentences` allows the hint lines in settings and the finder. Every screen keeps one of the two checks in the browser tests.
- The share message still never appears in the DOM.
- Contrast: every text and button meets 4.5:1 (3:1 for large text and icons) in all 8 themes, both maps' skies where it sits over the arena.
- Stored and synced settings shapes unchanged; theme ids unchanged.

## Approaches

1. **One pass with shared pieces (picked).** Add the button and icon components and the new case rule first, then sweep every screen. Consistent result, and the copy tests enforce it everywhere at once. Costs one larger change.
2. **Screen by screen, shipping each.** Testers see progress sooner, but the site is half lowercase and half not for days, and the shared components get reworked as each screen asks for something new.
3. **Only the spots testers named.** Smallest, but leaves the rest lowercase, which is the actual complaint.

The owner handed over the how ("you pick, do it all for me"); approach 1 is Claude's call.

## Left to the builder

The exact hint wording per setting (short, plain, no ending full stop is fine), the icon drawings, button sizes and spacing that keep each screen's current rhythm, the order of the sweep, and how the legend sits on each graph.

## Answers to the builder check (2026-12-08)

- **Start method** is a label change only: stored `first shot` shows as **Shoot to start**, `countdown` as **3, 2, 1**. No migration.
- **Length** is already picked on the home page beside the drills (`src/app/page.tsx`, writes `settings.durationMs`). General's length row is a duplicate and simply goes; Restart, the result screen and custom playlists keep doing what they do today.
- **Case check** (Claude's call): a fixed allowlist, not a heuristic: `PROPER_NOUNS` plus drill names, theme names and a few fixed words (`aimVer`, `Firefox`). Player text (handles, bios, mouse names) sits in elements marked as player content and is skipped by the check, as today.
- **Firefox fallback** (Claude's call): gated and conservative. Switch to `pointermove` only after several consecutive `pointerrawupdate` events with zero movement while `pointermove` reports movement in the same window; Chromium never meets that condition. Covered by unit tests with synthetic events; a real Firefox check is noted as a gap if no Firefox is available.
- **Theme button** already exists (`src/app/components/ThemeButton.tsx`, the footer palette panel). This pass adds the theme's name beside the palette icon and the new names; the panel stays as it is.
- **Graph legend:** the progress graph plots the runs (dots), the average of 10 (blue line) and the running best (yellow step line): legend **Run**, **Average of 10**, **Best**. The result graph's lines get labels the same way, matching what it plots.
- **History tab:** the id stays `playlists` in state and URLs; only the label reads **Custom**.
