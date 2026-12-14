// The rooms' limits and timings. Times are ms.

/** Members in a room. */
export const ROOM_MAX = 8;
/** Open rooms server-wide. */
export const ROOMS_OPEN_MAX = 40;
/** Rooms one player may make per hour. */
export const ROOMS_MADE_HOUR_MAX = 10;
/** Joins one player may make per hour (stops code guessing). */
export const ROOM_JOINS_HOUR_MAX = 60;
/** Room peeks one player may make per hour (stops code enumeration). */
export const ROOM_PEEKS_HOUR_MAX = 120;
/** Rounds one host may start per hour (room_start; past it `too_fast`). */
export const ROOM_STARTS_HOUR_MAX = 120;
/** Replays one player may cause for one round slot (room_round's claim; past it `too_fast`). */
export const ROOM_REPLAYS_SLOT_MAX = 6;
/** Replays one player may cause per hour in all (room_round's claim; past it `too_fast`). */
export const ROOM_REPLAYS_HOUR_MAX = 300;
/** A replay claim holds its slot this long (a call within it answers 503 `pending`), then lapses by itself. */
export const ROOM_REPLAY_CLAIM_MS = 10000;
/** Member writes one member may make per ROOM_ACTS_WINDOW_MS (past it `busy`). */
export const ROOM_ACTS_MAX = 60;
export const ROOM_ACTS_WINDOW_MS = 60000;
/** The most attacks one player may send in a round (room_attack's cap): an arcade log holds at most (roster − 1) × this many incoming. */
export const ARCADE_SENDS_MAX = 120;
/** room_attack's per-second limits: a sender's attacks, and a target's received. */
export const ARCADE_SENDS_PER_SEC = 3;
export const ARCADE_RECEIVED_PER_SEC = 2;
/** room_attack's bounds: seq in 1..ARCADE_SEQ_MAX, sent_ms in 0..ARCADE_SENT_MS_MAX and within ARCADE_SENT_SKEW_MS of the server's run time. */
export const ARCADE_SEQ_MAX = 1023;
export const ARCADE_SENT_MS_MAX = 2000000;
export const ARCADE_SENT_SKEW_MS = 3000;
/** From start to go. */
export const ROUND_LEAD_MS = 5000;
/** After a round's length, the time left to submit before its deadline. */
export const ROUND_GRACE_MS = 20000;
/** Round wins that end a first-to-3 match. */
export const ROUND_WINS = 3;
export const HOST_AWAY_MS = 60000;
export const MEMBER_STALE_MS = 600000;
/** On the roster and counted for ready: seen within two missed `room_seen` pings. */
export const PRESENT_MS = 45000;
export const SEEN_EVERY_MS = 20000;
export const START_ANYWAY_MS = 15000;
export const POLL_MS = 3000;
export const CHANNEL_DOWN_MS = 10000;
/** An open room untouched this long closes. */
export const ROOM_IDLE_MS = 21600000;
/** A closed room is deleted after this long. */
export const ROOM_KEEP_MS = 86400000;
/** The live sidebar is written at most this often. */
export const LIVE_DOM_MS = 250;
export const REACT_SHOW_MS = 3000;
export const REACT_GAP_MS = 2000;
