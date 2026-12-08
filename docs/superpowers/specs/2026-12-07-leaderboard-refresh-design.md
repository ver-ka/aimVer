# Leaderboards that update on their own: design

Date: 2026-12-07. Status: built (branch `send-queue`, 2026-12-08), not yet live; the live timeline is still to be measured by the owner. See "As built".

## Why

The owner, 2026-12-07: "make the leader board update faster, sometimes it won't update."

A code trace the same day (`.superpowers/backlog/2026-12-07-leaderboard-update-trace.md`, git-ignored) found that the server is not the slow part. A checked run is readable on the board the moment it is written, with no cache between the database and the page; the best case from the last click to a rank is about 1 to 3 seconds (an estimate from the code, not a measurement). The page and the send queue are what make it look stuck:

1. The leaderboard page reads its rows and the player's own row once, when it opens, and never again (`src/app/leaderboards/BoardsClient.tsx`, the two effects). Open it before the run is checked and it stays stale until a reload. The home page already re-reads when a run is verified (`src/app/components/useRanks.ts`), so the two disagree.
2. A read that fails once stays failed until the player presses retry.
3. A finished run is not sent while another run is live, and the check for "a run is live" is made twice before the request leaves (`src/sync/send.ts`, the two `isRunActive()` returns). Press play again within a moment of finishing and the finished run goes up only after the next run ends, 15 to 60 seconds later.
4. While a run is queued the result line shows a dash, with nothing to say whether it is being sent, waiting, or stuck (`boardText` in `src/app/play/result/stats.ts`).
5. Some reports will not be faults: a run that does not beat the player's own best leaves their one row unchanged.

None of these is confirmed against the live site yet. The first step of the work is to reproduce 1 and 3 in tests and to measure the real timeline.

## Goals

- A board the player is looking at shows a newly verified run of theirs without a reload.
- A board left open, or returned to, is never more than about a minute old.
- A finished run's submission is not held back by starting the next run.
- The result line says what is happening to a queued run.
- Real numbers for how long a submission takes on the live site, so "faster" can be judged.

## Non-goals

- Live push from the database (Supabase Realtime). A re-read on a signal and a slow timer cover the need without a standing connection per visitor.
- Changing what the server checks, the rules for held runs, tickets, or the board's SQL.
- Changing the profile page's one-minute memo for other players.

## Anti-goals

- Any work added to a live run's frames. The framerate pass (2026-12-06) holds: nothing new runs on the main thread while a run is live except what already does.
- A board that flickers or jumps while being read: a re-read replaces rows in place and keeps the page, the scroll position and the selected board.
- Hammering Supabase: no re-read while the tab is hidden, and no faster than the limits below.

## Approaches

**A. Re-read on signals, plus a slow timer (picked).** The board page listens to the sync engine's existing run-status signal (`onAnyRunStatus`) and re-reads when one of the player's runs on the shown board turns `verified`; it re-reads when the tab becomes visible again if its data is older than 15 seconds, and every 60 seconds while visible. A failed read retries itself after 2, 5 and 15 seconds and then leaves the retry button. Small, uses what exists, no new service.

**B. Supabase Realtime on the runs table.** Truly live for every visitor, but adds a standing connection, row-level exposure to think through, and a new failure mode, for a board that changes a few times an hour. Not now.

**C. Optimistic row.** Show the player's new score on the board before the server has checked it. It would show ranks the server may then refuse (held, unverified). Rejected.

For the send queue:

**S1. Let a prepared submission leave (picked).** Keep the rule that the heavy work (reading the log, encoding, compressing) never starts while a run is live. Change two things: start that work the instant the run ends, as now, and once the body is ready send it even if the next run has begun, since the request itself costs the page nothing; and never cancel a request already in flight when a run starts. If the next run starts before the body is ready, the submission waits as today.

**S2. Prepare in a worker.** Encoding and compressing off the main thread would let a submission go at any time. More moving parts; worth it only if the measurements show S1 leaves a real gap. Deferred.

## The design

**Measure first.** `/api/runs` answers with a `Server-Timing` header (guard, replay, write, log upload, rank, total), and the client logs, in development and under the existing debug overlay only, the time from run end to request sent and to answer received. One ranked run on the live site by the owner gives the real timeline. The function region is compared with the Supabase region and moved if they differ (a dashboard setting; the owner's call).

**The board page.**
- One `refresh()` re-reads both the rows and the own row for the board, period and page shown. Rows are replaced only when the answer arrives; the table does not blank or show a loading state on a refresh, only on the first read or a change of board, period or page.
- Triggers: a run of this player on this board turning `verified`; the tab becoming visible with data older than 15 s; every 60 s while visible; the retry button.
- At most one read in flight; a trigger during a read is remembered and runs once after it.
- A failed first read retries after 2 s, 5 s and 15 s, then stops and shows the retry button as today. A failed refresh keeps the rows already shown.
- A small `updated 12 s ago` label is not added: labels and numbers only, and the board should simply be right.

**The send queue.** As S1. The second `isRunActive()` check (after the encoding, before compressing) stays; the request is sent once compressing is done whatever the state. The queue's stop on pause no longer drops a request that has left. An answer that arrives during a live run records the status and does nothing else until the run ends.

**The result line.** While queued: `checking`. Queued and not sent because a run was live or the device is offline: `waiting`. `held` and `unranked` stay. A verified run whose rank could not be read shows `ranked` instead of a dash, and the board page has the number.

**Home and profile.** No change; they already re-read on a verified run.

## Tests that pin it

- Board page: a verified status for the shown board triggers one re-read and the new row appears without a reload (fails today); a status for another board does not; hidden tab does not poll; visible again after 15 s re-reads; a failed first read retries on the schedule and then stops.
- Queue: a run that starts after the body is compressed does not stop the request (fails today); a run that starts before does; a request in flight survives a pause.
- Result line: each state's word.
- Browser test: finish a ranked run with the leaderboard open in a second page of the same context; the row updates.
- Guard: the framerate probe's numbers for a live run are unchanged.

## Left to the builder

The names, where `refresh()` lives, and how the visible-tab timer is shared with the home page's hook if that is the cleaner shape.

## Open, for the owner

- When it "won't update", does a reload fix it, or does the run never appear? (Decides whether the page or the queue is the main culprit.)
- The Supabase project's region, to set the Vercel function region beside it.

## As built (2026-12-08)

### What was built

- **The board page** (`src/app/leaderboards/BoardsClient.tsx`, a139230 and a5c04e1, before this branch): as designed.
- **The send queue (S1).** `SyncQueue` has `pause()` and `resume()`, and the engine's `setPaused` uses them instead of `stop()`. While paused no item is claimed and no drain is scheduled, but a send already in flight finishes and its outcome is written; a drain made while paused sends nothing. A pause that ends before the in-flight answer comes lets the same pass carry on after it (the engine's sync joins it), so its follow-up is scheduled at once. `sendSubmit` keeps both `isRunActive()` checks (before encoding, and between encoding and gzip); once the gzip is done the request goes whatever the state. An answer during a live run records the status (`setRunStatus`, the status row, `markSynced`) and the pass then ends; nothing more is sent until the run ends. `stop()` is unchanged and still used on sign-out.
- **The result line** (`boardText`): `checking` while queued; `waiting` when a live run held the submission back (either check), when the answer was `offline`, or when the run was queued while a run was live or its player was not `in`; back to `checking` when the request finally leaves; `ranked` for a verified run with no rank; `held` and `unranked` as before. `waiting` is a new `RunStatus` state (`{ state: 'waiting' }`), kept in the page's memory only, never stored.
- **Measure first.** `/api/runs` answers every request with `Server-Timing: guard;dur=…, replay;dur=…, write;dur=…, log;dur=…, rank;dur=…, total;dur=…` (`src/server/timing.ts`; only the phases reached appear, `total` always). In development, or while the play page's debug overlay is open, each ranked submission logs to the console the time from the run being queued to the request leaving, to the answer, and in flight (`[aimver sync] run …`).
- **Tests.** Queue: a request in flight survives a pause; a pause ended before the answer carries on and schedules its wait. Engine: a run that starts after the body is compressed does not stop the request; one that starts during encoding holds it, `waiting`, until the run ends; queued during a live run, `waiting`; offline, `waiting`; a short run during the request leaves the follow-up at the 2 s wait, not the 5 min lease; an answer during a live run is recorded and nothing else is sent. Result line: each state's word. Server-Timing on the route. Browser (`e2e/boards.spec.ts`): a verified status for the shown board re-reads once and the new row appears without a reload; a status for another board (or a run this device does not hold) does not; statuses during a read make one read after it. For these the fake gained `control.runStatus(id, status)` (the engine's signal, from a test), a `reads` counter, and `stalled: ['board']`.

### Changes from the design, and why

- **"Fails today" was half right.** A run starting after the body is compressed did not stop the request before this branch either: there was no check after gzip, and `stop()` let the current send finish. The test is kept as a guard. What did fail was a short run (started and given up within the request's flight): `stop()` ended the pass, the run's end started a new pass that found the item under its lease and scheduled the next drain at the lease's end, 5 min on, and the old pass's `wait` or `retry` outcome was never followed up. `pause()`/`resume()` fix that.
- **`waiting` when the player is not `in`** (offline account state, say), not only when a run is live: the engine does not send then either, and `checking` would claim it was being sent.
- **`ranked` is not shown on the run page for a counted run that is not the player's best** (it holds no place on the board): it keeps `-` there, through `placed: false` on the verified status. With the bests unreadable the run page shows `ranked`.
- **Server-Timing `write` includes the reads the write depends on** (the board's top and the player's bests); `replay` is the gunzip, decode and replay; `guard` includes reading a recorded outcome on a retry.

### Run statuses across tabs (added after review, 2026-12-08)

Players keep the board in one tab and play in another, so a status set in the playing tab now reaches every tab of the site. `setRunStatus` records and tells its own page's listeners, then posts `{ runId, status }` on a `BroadcastChannel` named `aimver.run-status`. Each tab opens the channel lazily, with its first status or listener. A message received is recorded and told to that tab's `onRunStatus` / `onAnyRunStatus` listeners, and is never posted again, so there is no echo. A channel's own posts never reach it, so the sending tab hears a status once. Messages that are no status are ignored. Where `BroadcastChannel` is missing or throws, statuses stay in their tab as before. The board page's existing filter still applies: it re-reads only when the run is in this device's local store (shared by the tabs) and on the board shown. The home page's ranks also refresh from another tab's verified run now.

Tests: `src/sync/hooks.test.ts` (two module copies over a fake channel: reaches the other tab once, not echoed, one post per status, junk ignored, no channel or a throwing one is harmless), and the spec's browser test in `e2e/sync.spec.ts`: a ranked run finished with the leaderboard open in a second page of the same context; the row appears there without a reload, well inside the board's one-minute timer. It failed before the change.

### After the final review (2026-12-08)

- **Hidden board tabs wait for the player.** With statuses relayed across tabs, the board's verified-status listener ran in background tabs too, and re-read the board while hidden: against the anti-goal, and on a shared renderer possibly during the next live run. It now looks the run up with one `get` by id (`getRun`, src/store/history.ts) instead of reading every local run, re-reads only while visible, and when hidden marks the board stale (`readAt = 0`) so the existing on-visible handler reads it once on return. Pinned by `e2e/boards.spec.ts` (hidden: no read; back: one read, and the new row).
- **Server-Timing on the error path.** A server that throws (the database down or timing out) answers 500 `failed` with `total` in the header, instead of a bare 500 from Next.
- **A relayed status is rebuilt from known fields.** A `verified` status from another tab needs its rank and total as numbers or null (and `newBest` a boolean when present), so a tab on another deploy cannot make the result line read `#undefined`.
- **Deferred (review Minors):** a request timeout on `/api/runs` (after a pause a new submit can queue behind a hung request until the 5 min lease; the same as any serial pass before); `waiting` is shown for good when the sync database will not open; the per-page `statuses` map is never trimmed (one small object per run, now also other tabs' runs); an open `BroadcastChannel` may keep some browsers' pages out of the back/forward cache (from memory, not checked).

### Probe (framerate guard)

`npm run probe`, 3 runs a scenario, 1280 x 720: `sendq-before` (c72c71f, the branch before any code) and `sendq-after` (4453cd3; dirty only by docs). The pass's rule finds **worse: none**. Medians, before → after:

| scenario | frames | script p99 ms | longest task ms |
|---|---|---|---|
| gridshot | 275 → 360 | 0.35 → 0.20 | 31.25 → 12.88 |
| gridshot-hits | 263 → 360 | 0.38 → 0.22 | 31.07 → 21.07 |
| clusters-w3 | 200 → 359 | 0.38 → 0.20 | 42.98 → 18.72 |
| clusters-w3-outlines | 102 → 169 | 0.36 → 0.23 | 77.77 → 40.10 |
| playlist-pause | 360 → 360 | 0.18 → 0.16 | 1.26 → 1.36 |
| playlist-end | 225 → 267 | 0.26 → 0.20 | 23.90 → 12.23 |
| restarts | 306 → 526 | 0.34 → 0.22 | 57.79 → 28.47 |

Draws and triangles are identical. The "after" being faster is the machine, not this change: the probe plays signed out against no backend, so no sync work runs in either; the numbers show only that nothing new landed on a live run's frames. Full tables: `perf/results/sendq-before.json`, `perf/results/sendq-after.json` (git-ignored).

### Known gaps

- (Closed after review: see "Run statuses across tabs" above.) A board in another tab did not hear the status: statuses were per page.
- The tests "hidden tab does not poll", "visible again after 15 s re-reads" and "a failed first read retries" were already in `e2e/boards.spec.ts` from the board work; the retry test covers the first retry only, not the full 2/5/15 s schedule.
- The real timeline is not measured: that needs one ranked run on the live site by the owner with the debug overlay open (or the Network panel's Server-Timing). Region check: Supabase us-east-1 and Vercel iad1 already match.
- The client timing log measures from the job being queued (just after the run is saved), not from the run's last frame; the gap is the local save, a few ms.
