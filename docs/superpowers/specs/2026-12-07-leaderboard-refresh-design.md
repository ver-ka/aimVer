# Leaderboards that update on their own: design

Date: 2026-12-07. Status: proposed, not built. Queued after the share menu and themed result screen.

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
