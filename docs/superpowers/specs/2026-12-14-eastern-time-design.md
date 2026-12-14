# Eastern time: every day on aimVer turns at midnight in New York

## Why

Every day on aimVer turns at 00:00 UTC, which is 7 pm Eastern in winter and 8 pm in summer. US players see the daily, the calendar and their dates jump to tomorrow in the evening. The owner, 2026-12-14: "sometime it would just go to the next day when its only like 9pm". The owner chose to move **everything day-based** to Eastern time. The alternatives were the daily alone, or the daily plus profile dates.

## Goals

- Every day boundary a player can see turns at **midnight America/New_York**. That is EST in winter and EDT in summer, following daylight saving.
- It is the same instant for every viewer, wherever they are.
- Every date a player sees is the Eastern date of the instant it shows.

## Non-goals and anti-goals

- No per-viewer time zones. One shared day keeps one daily board, one weekly board and one streak rule for everyone.
- Stored data is not rewritten. Timestamps are instants; only how they are grouped into days changes.
- **Anti-goal:** a daily number skipped or played twice at the switch, or a streak broken by the switch.

## Approaches

- **A. A fixed Eastern day for everyone.** Chosen: it matches the owner's ask and keeps shared boards fair.
- **B. Each viewer's own time zone.** Rejected: the daily board, weekly boards and seasons need one boundary, or players would compete over different windows.
- **C. Display-only shift.** Rejected: the daily would still turn at 7 pm, and the bug would stay.

## What changes

1. **One time-zone module** (TS), the single source for days. It provides:
   - the Eastern `yyyy-mm-dd` of an instant;
   - the instant of Eastern midnight starting a date;
   - Monday-of-week and first-of-month in Eastern.

   It uses `Intl.DateTimeFormat` with `timeZone: 'America/New_York'` (Node and every browser), with no new dependency. Every UTC day helper (`utcDate`, `utcDay`, `periodStart`, `seasonWindow`, the week strip's Monday, the profile heatmap's weeks) moves onto it. Names that say "utc" are renamed.
2. **Daily.**
   - Today is the Eastern date, so the daily number is the Eastern date's index from DAILY_EPOCH (2026-12-09, day 1, unchanged).
   - These all follow it: the server's today, the signed ticket's day, the seed reveal, the CDN cache "until midnight", the open page's rollover and countdown, the calendar and the streak.
3. **Boards.** `today`, `week` (Monday) and `month` start at Eastern midnight. They are computed in TS and passed to SQL as `since`.
4. **Seasons.**
   - Each season is an Eastern calendar month, in TS and in SQL. The season functions of 000014 and the season podium part of 000020 are replaced in a new migration, 000026.
   - No season has finished yet (the first is 2026-12), so no podium or badge already given changes.
5. **Profile and home.**
   - The heatmap's days (`profile_activity` in SQL) and every shown date are Eastern. The shown dates are joined, earned, recent runs, bests, board rows, the handle lock and the history graph ticks.
   - The home "this week" strip starts Monday 00:00 Eastern, matching the weekly boards.
6. **Copy.** Any player-facing "utc" becomes "eastern" or "et", in lowercase. This includes the daily page and the privacy page if they name the reset.

## Left as they are (my calls)

- **Upload caps stay on UTC days.** Banner, avatar and supporter-perk caps per account per day are invisible to players, and changing them would only move a quota.
- **Server logs and ops timestamps stay UTC.**

## Switch-over

The day, week and month in progress when this ships run 5 hours longer, ending at midnight Eastern instead of 7 pm Eastern. No daily number is skipped or repeated as long as the deploy happens while the Eastern and UTC dates agree. In winter that is 05:00–24:00 UTC (midnight to 7 pm Eastern).

Migration 000026 changes only season and heatmap functions, so applying it a little before or after the deploy is harmless. No season ends before 2027-01-01.

## Tests that pin it

- Daylight-saving edges: 2027-03-14 (a 23-hour day) and 2027-11-07 (a 25-hour day).
- Midnight Eastern versus 00:00 UTC.
- Daily number continuity across the switch instant.
- A Monday-week and a month window in SQL and TS that agree.
- The e2e fake clocks updated to Eastern expectations.

## Left to the builder

Exact helper names, and the order of file moves.
