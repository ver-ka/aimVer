# Sens Finder Clarity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The sens finder's screens say in plain words what it concluded, what to do, and how much more playing would sharpen it; the turn check explains itself and has no `skip`.

**Architecture:** `src/finder/view.ts` is the text model shared by the screens and tests: it gains the headline, value word, reason phrase and progress line, derived from the stored result and the pooled session count. `src/app/finder/views.tsx` and `Dashboard.tsx` print what the model gives. The turn check's flow (`src/app/finder/FinderClient.tsx`, `src/finder/flow.ts` or wherever its outcomes live, `src/store/finderCheck.ts`) loses its skip path.

**Tech Stack:** Next.js 16, React 19, TypeScript, vitest, Playwright.

**Spec:** docs/superpowers/specs/2026-12-07-finder-clarity-design.md. Its two tables give the exact wording; copy it verbatim.

## Global Constraints

**Git:** never push; commit locally on `overhaul`; stage by path, never `git add -A`; no Co-Authored-By, Generated-with or other attribution lines; never commit `AGENTS.md`.

**Secrets and the live project:** never read `.env.local`; never run `npm run live`; never deploy; no migration.

**Test runs:** browser tests headless, at most 2 workers, port 3100, one Playwright run at a time; never touch port 3000; vitest, a build and Playwright never run together (8 GB machine). Before each commit: `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, and the finder browser specs (`e2e/finder.spec.ts`, `e2e/finder-setup.spec.ts`, `e2e/finder-screens.spec.ts`). A browser test that fails on a 5 s wait for a page's first load while the machine is loaded is rerun once alone; report both runs. Test first: each test is written and seen failing before the code.

**What must not change:** the measurement, the fit, the estimate's states and numbers, pooling, `FINDER_RULES`, `RULES_VERSION`, and the stored shape of finder sessions (`git diff 095df94 -- src/finder/estimate.ts src/finder/fit.ts src/finder/block.ts src/finder/plan.ts src/sim` shows nothing). `/check` (the standalone page) is unchanged.

**Copy:** short plain phrases, lowercase except proper nouns, with no ending punctuation and none of `. ! ? ;` (a middle dot `·` is allowed); `noSentences` and `labelCaseOk` (`e2e/helpers.ts`, `src/app/copy.ts`) must hold on every finder screen, and every `aria-label` stays within their 32-character rule. No `title` attributes.

**Code:** do not read or use the code on `main`; no synchronous `setState` inside an effect; three.js stays out of non-arena modules.

## Review Focus

1. **One pooled session, or zero:** `1 session`, `scored best in 1 session`, `session 1 of about 4`; a result with no fit still shows the dash screen. Task 1.
2. **More than four pooled sessions with a flat result:** the headline is `no clear difference` and there is no progress line; exactly four is on that side. Task 1.
3. **No game set, or a game with a percent sens:** the link `set your game for in-game sens` shows only without a game; the in-game range is labelled once. Task 1.
4. **A turn check interrupted (lock lost) and resumed, then answered from the paused screen:** both answers work from there, and no path reaches the warm-up without an answer. Task 2.
5. **A stored `skip` outcome from before this change** (a returning player): it is read as "not checked", so the check is asked again; nothing throws. Task 2.

---

### Task 1: The result and dashboard wording

**Files:**
- Modify: `src/finder/view.ts`, `src/finder/view.test.ts`, `src/app/finder/views.tsx` (`FinderResult`, the score table), `src/app/finder/Dashboard.tsx`, `src/app/ui.css` (only what the new lines need), `e2e/finder.spec.ts`, `e2e/finder-setup.spec.ts`, `e2e/finder-screens.spec.ts`, any other test that pins the old words (`found`, `flat`, `edge`, `nearest`, `80%`, `pooled`, `estimate`, `use`, `new session`): find them with a search and update each.

**Interfaces:**
- Produces, in `src/finder/view.ts`:
  - `export const ENOUGH_SESSIONS = 4`
  - `export interface ResultWords { headline: string; valueWord: 'keep' | 'try' | 'slower than' | 'faster than' | null; reason: string; progress: string | null }`
  - `export function resultWords(state: FinderState, edge: EdgeSide | null, pick: 'keep' | 'nearest' | null, sessions: number): ResultWords`
  - `export function sessionsLabel(n: number): string` (`1 session`, `3 sessions`)
  - `FinderResultView` and the dashboard's view gain `words: ResultWords`; the history row's state text becomes one of `best found`, `no clear best`, `slower`, `faster`.
  - `export const SCORE_HELP: readonly { key: string; text: string }[]` (the four lines of "what these mean").
- Consumes: the existing `resultView`, `dashboardView`, `FinderEstimate`.

- [ ] **Step 1: Write the failing unit tests** in `view.test.ts`: one test per row of the spec's result table, asserting `resultWords` returns exactly the headline, value word, reason and progress line given there, for `sessions` 1, 3, 4 and 6 where the row depends on it (Review Focus 1 and 2: `scored best in 1 session`; flat at exactly 4 is `no clear difference` with `progress: null`). `sessionsLabel(1)` and `(3)`. The history row's state text for each state. Every string in `resultWords`' outputs, `SCORE_HELP` and the dashboard's three how-it-works lines passes the same character rule `noSentences` applies (no `.`, `!`, `?`, `;`; `labelCaseOk`).
- [ ] **Step 2: See them fail; implement the model.**
- [ ] **Step 3: Write the failing browser tests** by updating the three finder specs: the result screen for a scripted first-session flat result shows `no clear best yet`, `keep` with the player's cm/360, the reason phrase, `session 1 of about 4`, `likely range`, `1 session`, and the buttons `next session` and `back`; a scripted found result shows `best sens found` and `use this sens`; `what these mean` toggles the four lines and is a real button; without a game the link `set your game for in-game sens` goes to the sens settings tab, and with a game it is absent and the in-game range has one `likely range` label (Review Focus 3); the dashboard with no sessions shows the three numbered lines and `start session`; with sessions it shows the headline as the label, the progress line, `sessions`, and the history words. `noSentences` still passes on `finder-start` and `finder-result`. Keep every existing `data-testid`.
- [ ] **Step 4: See them fail; change the components.** They print the model's words; no wording lives in a component except button labels and table captions. Regenerate the finder screenshot baselines this changes and list them in the report.
- [ ] **Step 5: Run `npx tsc --noEmit`, lint, `npx vitest run`, then the three finder specs.**
- [ ] **Step 6: Commit** (`feat: the sens finder says what it found in plain words`).

---

### Task 2: The turn check explains itself and is required

**Files:**
- Modify: `src/app/finder/views.tsx` (`TurnHud`, `FinderCheckPaused`, `FinderNoMatch`), `src/app/finder/FinderClient.tsx`, the flow or store module that holds the check's outcomes (`src/store/finderCheck.ts`, `src/finder/setup.ts` or `flow.ts`: find where `skip` is handled) and its tests, `e2e/finder-setup.spec.ts`, `e2e/finder-screens.spec.ts`, `docs/superpowers/specs/2026-12-07-finder-clarity-design.md` (As built)

**Interfaces:**
- Consumes: the player's cm/360 from settings (as the dashboard reads it); Task 1's wording conventions.
- Produces: `TurnHud` takes the cm/360 to print in its instruction line; `FinderCheckPaused` loses `onSkip`. No new exports otherwise.

- [ ] **Step 1: Write the failing tests.**
  - Browser, the check: the instruction line reads `move the mouse 34.0 cm · you should turn once` with the settings' cm/360; the keys line reads `enter it matches` and `N it does not` and has no `S`; pressing `S` does nothing (the check is still showing); the paused screen's heading is `turn check` and its buttons are `it matches`, `it does not`, `quit`, with no skip button; both answers work from the paused screen after a lost lock, and the warm-up never starts without an answer (Review Focus 4).
  - Browser, after "it does not": heading `fix your setup`, the line `the turn did not match so your dpi or cm/360 is off`, links `sens settings` and `mouse settings` to the right tabs, `back`; `noSentences` passes.
  - Unit, the stored outcome (Review Focus 5): a stored record that says the check was skipped, written by the old code, is read as not checked (the check is due again), and reading it does not throw.
- [ ] **Step 2: See them fail; implement.** Remove the skip path end to end: the key, the button, the handler, the flow branch and, if nothing else reads it, the stored value (a stored old value is still tolerated on read).
- [ ] **Step 3: Run tsc, lint, vitest, the three finder specs, `e2e/check.spec.ts` (guard: `/check` unchanged), then `npm run build`.**
- [ ] **Step 4: Screenshots for the owner,** saved under `.superpowers/look/finder-clarity/` as PNG: the dashboard with no sessions; the dashboard after a first-session flat result; the result screen for flat-keep at one session, found, and edge; the turn check with its instruction; the `fix your setup` screen. Take them with a browser test or script that uses the finder's existing scripted sessions (`e2e/finder-script.ts`), under the default theme. Read each PNG and check the words are the spec's and nothing overlaps or wraps badly at 1440 and at 390 wide; fix what does.
- [ ] **Step 5: Write As built** in the spec (what was built against each section, any wording that had to change and why, tests updated, known gaps) and commit code and spec (`feat: the finder's turn check explains itself and is required`, `docs: finder clarity as built`).
