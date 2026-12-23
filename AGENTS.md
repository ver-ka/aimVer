<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# aimVer: facts for coding agents

A browser aim trainer: Next.js App Router, three.js arena, Supabase (accounts, boards, rooms). Desktop and mouse first.

## Rules
- A push to `main` is a public deploy, and a migration changes the live database. Do neither without the owner's yes for that release. Migrations go first. Work on a branch.
- Copy is labels and numbers: lowercase except proper nouns (`src/app/copy.ts`) and key caps, no sentences. `aimVer` has a capital V; storage keys and the `aimver1.` code prefix stay lowercase, since renaming them loses players' data.
- Raw mouse input and latency come first: nothing may allocate, fetch or re-render during a run.
- Sens maths (`src/sens`) and the run rules (`src/sim`) decide stored and ranked results. Change them only when asked; a rules change needs its own version.
- Days, streaks, boards and seasons are America/New_York (`src/time`).
- Never commit other games' sounds (`public/sfx/local/` is ignored).

## Where things are
| | |
|---|---|
| Pages and UI | `src/app` (`play/engine.ts` is every arena page's lifecycle, `ui.css` the styles) |
| Drills, scoring, replay | `src/sim`, `src/game` |
| Drawing, mouse, sound | `src/render`, `src/input`, `src/audio` |
| Accounts, boards, rooms | `src/account` (`fake/` mirrors the SQL), `src/server`, `supabase/migrations` |
| Local history and upload | `src/store`, `src/sync` |
| Design of each feature | `docs/superpowers/specs`: read the one for the area you change, not all of them |

## Checks
Run the narrowest one that covers the change while working, and the whole set once before handing over.
| Command | Covers | Note |
|---|---|---|
| `npx vitest run src/<area>` | one area | seconds |
| `npm test` | every unit and database test | about a minute |
| `npm run typecheck`, `npm run lint` | types, lint | no errors; keep it so |
| `npx playwright test e2e/<name>.spec.ts` | one screen, in a browser | port 3100, keyless, 2 workers |
| `npm run e2e` | every screen | long; run nothing beside it |
| `npm run test:scale` | database reads at full size | 5 to 8 minutes; when `supabase/` changes and before a migration, on an idle machine. Known failure: `daily_days` takes 1.6 to 1.9 s here against its 1.5 s limit |
| `npm run clips`, `npm run stills` | records home's previews | after a change to the arena's look; needs ffmpeg |

- The development Mac has 8 GB. Don't run unit tests, a build and Playwright together: timing tests then fail. Rerun a failed timing test alone before treating it as real.
- A new worktree needs its own `node_modules` (a symlink breaks Turbopack; on macOS `cp -cR` from another worktree is instant) and a `next-env.d.ts`.
