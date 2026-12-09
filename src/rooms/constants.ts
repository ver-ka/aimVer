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
