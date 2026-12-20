# Home "A": one bar, one stage — design

Date: 2026-12-20. Branch `home-a` (worktree ~/Desktop/aimVer/home-a), off main de55b4f.

## Intent

The owner feels aimVer is starting to clutter "like Aim Lab" and wants it "clean like Monkeytype" and
"most dopamine". Every feature so far added a card or a section to the home page: it now shows 14 cards in
5 groups, the routines line, the 15/30/60 switch, the week strip, four menu links and the sens chip.

The owner saw four clickable prototypes (A top bar, B zen, C list + preview, D trimmed cards), asked which
I would choose, took my pick (A, plus B's fading menu and C's last-runs chart) and handed the rest over:
"I'm leaving it up to you." Every decision below not quoted from the owner is mine.

What success looks like: you land, you see one row of choices and one big moving picture of the drill,
one key starts it, and nothing else asks for attention. All features stay reachable.

## Goals

1. The home page is: the navbar, one **drill bar**, one **stage** (the chosen drill's live preview), the
   chosen drill's **best** (big) with its **last runs**, and one quiet **bottom area** (daily line,
   routine line, week strip).
2. The five tools (finder, custom, funbox, rooms, convert) leave the home page and live in a **tools**
   menu in the navbar, on every page that shows the navbar.
3. On the home page, the navbar and the bottom area **fade** when the player is idle, and come back at
   once on any movement.
4. Start a drill from home with one key (space or enter) or one click (the stage or play).

## Non-goals (this round)

- The result screen after a run (the other half of the Monkeytype feel). Next round, its own design.
- Any other page's layout (history, routines, leaderboards, settings, the tools' own pages, play).
- New drills, new settings, new copy beyond labels.
- Changing what a best, a rank, a daily or a routine means; only where they are shown.

## Anti-goals (a failure even if it works)

- A feature that is no longer reachable, or reachable only by a hidden key. Every action stays a visible
  click away: drill choice and length on the bar, tools in the menu, daily and routine on their lines.
- Hijacking Tab. Tab keeps moving focus (keyboard and screen-reader players need it).
- The page jumping as data arrives: the best is a dash until read, the stage holds its size from first paint.
- A page that still reads as "a page of boxes": no cards on home.
- Copy that claims improvement. Copy stays labels and numbers, lowercase, brand `aimVer`.

## Approaches considered (owner picked A)

- **A, top bar** (picked): Monkeytype's config row (drills · 15 30 60), a big preview, the best big, one
  quiet line for daily and routine. Scales: a new drill is a word, not a card.
- **B, zen**: one drill name, huge, arrows to change; cleanest, but hides 6 of 7 drills from a new player.
- **C, list + big preview**: calm, but a side list reads as a dashboard and grows with features.
- **D, trimmed cards**: least change; still a page of boxes, which is how the clutter happened.
- Taken from B: the idle fade of the menu. Taken from C: the last-runs chart under the best.

## The design

### Drill bar

- One row, centred under the navbar: the 7 drills in `SKILLS` order (`src/app/home/skills.ts`), with a
  faint `·` between skill groups, then a thin divider, then the lengths `15 30 60`.
- Drill labels: `drillName(d)` except where the bar needs a short form: `switch track`, `switch flick`
  (full names stay everywhere else; the stage line under the picture uses the full name).
- The chosen drill and the chosen length wear the accent; others are dim and turn bright on hover.
- Lengths are the existing setting (`durationMs`, `updateSettings`), exactly as today's `.seg` switch.
- The chosen drill is remembered on the device (`localStorage`, key `aimver.home.drill.v1`, a `DrillId`;
  anything else read means `gridshot`). It is not a synced setting.
- Accessibility: the drills are a `role="group"` (`aria-label="drill"`) of buttons with `aria-pressed`;
  the lengths keep `aria-label="duration"`. On a narrow screen the row wraps, centred; it never scrolls
  sideways.

### Stage

- Below the bar, centred, at most 760 px wide, 16:9, rounded, the drill's colour treatment as a card has
  today (`cardStyle('var(--accent)', STILLS[d])`): the still as background, tinted.
- It plays the drill's looping clip (`CardClip` with `playing` always true for the chosen drill), so the
  tint, the reduced-motion and no-hover rules (`previewAllowed`) are the cards' own: with reduced motion or
  on a touch screen the still stays. Changing drill swaps the clip (one clip loaded at a time).
- The whole stage is a link to `/play/<drill>` (`aria-label`: `play <drill name> <length label>`).

### Under the stage

- One dim line: `<skill> · <drill name> · <length label>` (length label as `runLabel` gives it;
  clusters shows its kill count as it does today, since its length is fixed).
- The **best**, large (about 52 px, the page's heaviest number): `formatScoreFigure`, a dash until read or
  when none. Beside it the rank tag when signed in and ranked (as `DrillCard` does today, same test ids
  `best-<drill>` and `rank-<drill>`). Under it: `best <scoreUnit(d)>`.
- **Last runs**: up to the 8 most recent runs of this drill at this length that count toward the best
  (the same runs `bestOf` reads), oldest to newest, as small bars scaled between their min and max; the
  newest bar in the accent. Hidden with fewer than 2 such runs. Decorative: `aria-hidden` (the best above
  it carries the number).
- A **play** button (`/play/<drill>`) and the key hints: `space` to start · `←` `→` drill.

### Keys (home only)

- `←` / `→` change the chosen drill, wrapping. `space` or `enter` start it.
- Only when focus is on the page itself (the body) or on the stage, no modifier is held, and no menu is
  open. A focused button or link keeps its own space/enter. Inputs are never affected (home has none).
- No Tab handling.

### Bottom area

Below the drill section, quiet (dim text, no boxes), in this order:

1. **Daily line**: `daily #12 · gridshot · 15 s · one miss ends the run`, then the player's best today,
   rank and streak when they exist (same values and test ids as `DailyCard`'s), or the sign-in / claim
   prompt link, then `play` (`/play/daily`) and `leaderboard` (`/daily`). While today's is read: `daily`.
   No clip, no still on this line.
2. **Routine line**: today's `RoutinesLine` content as it is (link to `/routines`, suggestion or
   `done today`, its play).
3. **Week strip**: `WeekStrip` as it is today, moved here from the top.

### Tools menu (navbar, all pages)

- A `tools` disclosure button after `leaderboard` (before `settings`), opening a small menu with links:
  `finder`, `custom`, `funbox`, `rooms`, `convert`, to their existing pages. Same open/close behaviour as
  the account menu (click toggles, outside pointerdown and Escape close, focus leaving closes, following a
  link closes). It shows `on` when the current page is one of the five.
- The home page's tools cards and their data reads (finder sessions, preset and playlist counts for the
  custom card) go. Components and view helpers left with no user are removed with their tests.

### Idle fade (home only)

- After 3 s with no pointer move, key press, scroll, touch or focus change, the navbar and the bottom area
  fade to 15% opacity over 400 ms; the drill bar, stage and best stay. Any of those events restores full
  opacity at once (150 ms). Focus inside the navbar or the bottom area, or an open menu, keeps them shown.
- Never on a device that cannot hover (`(hover: none)`), and with reduced motion the change is instant.
- Never on any page but `/`.

### What leaves the home page

The 7 drill cards, the 5 tools cards, the daily card (replaced by its line), the section headings
(`daily`, `clicking`, `tracking`, `switching`, `tools`). `DrillCard` is removed if nothing else uses it.

## Constraints

- Next.js 16 app router; read `node_modules/next/dist/docs/` before Next-specific code (AGENTS.md).
- Copy: labels and numbers only, lowercase, brand `aimVer`, never a claim of improvement.
- Themes: every colour from theme tokens (`--accent`, `--dim`, `--hi`, `--line`, …); light and dark
  themes both pass the existing clarity/contrast e2e checks.
- No new dependency. No change to stored data, sync, the backend or migrations.
- Stage clip file sizes unchanged (the existing `public/previews/*.mp4`).
- Tests: vitest `--maxWorkers=1` one directory at a time; Playwright `--workers=1` (its config starts
  `next dev` on 3100). Stage by path, never `git add -A`; never commit AGENTS.md; no Co-Authored-By lines;
  don't run Prettier; never read `.env*`.
- Going live needs the owner's explicit go (push to main).

## Left to the builder

- Exact spacing, font sizes other than the best, and the divider styling, within the look of the
  prototype (`.superpowers/brainstorm/26179-1797791764/content/home-prototypes-v3.html` in
  ~/Desktop/aimVer/app, variant A).
- Where the key handling and idle timer live (a hook is expected), and the module boundaries.
- Which existing e2e cases move, merge or go with the cards; every behaviour above needs a case.

## Builder check: answers (my calls, 2026-12-20)

1. **Last runs.** A new pure helper next to `bestOf` in `src/store/history.ts`:
   `recentScores(runs, drill, durationMs, n = 8): number[]` — the same filter as `bestOf` (`isPlainRun`,
   `isCurrentRun`, drill, exact `durationMs`), ordered by `at` (ISO string, ascending), the last `n`
   scores. The caller passes `runLengthMs(d, durationMs)` exactly as the best does (clusters' fixed length).
   Bar height = 20% + 80% × (v − min)/(max − min) over the shown scores; when min = max every bar is 60%.
2. **Open menus.** "A menu is open" means any element on the page has `aria-expanded="true"` (the account
   menu, the tools menu, the footer's theme panel all set it). While one is open the home keys do nothing
   and nothing fades. The footer fades with the bottom area (it holds the theme button).
3. **No daily.** When `dailyCardView` gives null (no daily, or the read failed), the daily line is not
   shown, as the card is not today. While read: the line shows `daily` alone. The no-jump rule covers the
   bar, the stage and the best; the bottom area may settle as it reads.
4. **Daily line content.** The tags come from `view.tags` as given (drill, length, the day's twist), joined
   with ` · `. Then best, rank and streak as present in the view (streak as `streak <current>`, best streak
   left off the line), or the prompt link. `leaderboard` stays a separate link after `play`.
5. **Keys and focus.** Focus on the body: space or enter start the chosen drill. Focus on the stage link:
   enter follows it (native) and space also starts it (prevented and navigated). Focus on a bar button:
   its own space/enter choose that drill or length (native); arrows still change the drill only when focus
   is on the body or the stage.
6. **Fade in tests.** The fade is opacity only (no `visibility`, no `pointer-events` change), so clicks and
   visibility checks still work. The idle state is marked on `<html>` as `data-idle="1"` for tests; fade
   cases use Playwright's clock to pass 3 s. Clarity/contrast checks that read colours on home move the
   pointer (or wait for `data-idle` absent) before measuring.
7. **Skill label.** The line under the stage starts with the lowercase `SkillLabel` (`clicking`, …).

Corrections: `cardStyle` stays (the stage and other pages use it; it may move to its own file); only the
`DrillCard` component goes. `RoutinesSection` stays (the routines page uses it). The tools menu needs its
own `navActive` rule for the five pages (`chrome.ts` is `src/app/components/chrome.ts`). `convert` keeps
its footer link too. The bar's short names (`switch track`, `switch flick`) are a bar-only map. On touch
screens the stage shows the still: accepted.
