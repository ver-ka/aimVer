// The server's dependencies over the fake's state, so the fake backend answers with the server's own
// cores (src/server). The session token is the user id; the ticket key is ticketKey('fake'), and the
// daily's key is dailyKey(FAKE_DAILY_SECRET), a test secret that is not the server's.

import type { DailyRow, RoomResultRow, RoomRoundRow, ServerDeps, ServerStore } from '../../server/store';
import type { StoredRoomSettings } from '../../rooms/settings';
import { dailyKey } from '../../daily/seed';
import type { RunRow, SubmitResult } from '../backend';
import type { Board } from '../boards';
import { avatarOfPath, avatarPaths, storageAvatarPath, storageAvatarUrl } from '../avatarUpload';
import { ticketKey } from '../ticket';
import { AVATAR_DAY_MAX, AVATAR_GAP_MS } from '../../server/avatar';
import { BANNER_DAY_MAX, BANNER_GAP_MS } from '../../server/banner';
import { bannerPath, bannerPaths, isBannerExt, type BannerExt } from '../bannerUpload';
import { MINTS_BOARD_HOUR_MAX, MINTS_DAY_MAX, SUBMITS_DAY_MAX, SUBMIT_GAP_MS, SUBMIT_LEASE_MS } from './limits';
import { awardFor, awardRanksAt, revoked } from './badges';
import { dailyBestFor, dailyRanked } from './daily';
import { fakeNudge } from './nudge';
import { fakeRoomCreate, fakeRoomJoin, fakeRoomRound, fakeRoomSettings, fakeRoomStart, fakeRoomSubmit, fakeRoomArcadeOf, fakeRoomsCleanup, fakeRoomsUserDeleted } from './rooms';
import { counted, FAKE_STORAGE_ORIGIN, FIXTURE_DAILY_EPOCH, identityOf, onBoard, ranked, shown, supporterActive, switchCounts, type FakeRun, type FakeState } from './state';

/** The fake's daily secret: for tests and the dev fake only, never the server's. */
export const FAKE_DAILY_SECRET = 'aimver-fake-daily-secret-tests-only';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** The trigger's provider hosts (20261204000015_avatars_own.sql): a URL on one of them is stored as none. */
const PROVIDER_PICTURE = /^https:\/\/(cdn\.discordapp\.com|lh3\.googleusercontent\.com|pbs\.twimg\.com)\//;

export class FakeServerStore implements ServerStore {
  constructor(
    private readonly read: () => FakeState,
    /** Writes the whole state back. */
    private readonly write: (s: FakeState) => void,
  ) {}

  async userOf(token: string): Promise<string | null> {
    return this.read().users.some((u) => u.id === token) ? token : null;
  }

  async profileOf(userId: string): Promise<{ handle: string; banned: boolean; avatarHidden: boolean; bannerHidden: boolean; supporterUntil: string | null } | null> {
    const p = this.read().profiles.find((x) => x.id === userId);
    return p ? { handle: p.handle, banned: p.banned, avatarHidden: p.avatarHidden === true, bannerHidden: p.bannerHidden === true, supporterUntil: p.supporterUntil ?? null } : null;
  }

  /** As mint_guard: rows past 24 hours pruned, then the hour's board limit and the day's limit. */
  async mintAllowed(userId: string, board: Board, count: number): Promise<'ok' | 'too_fast'> {
    const s = this.read();
    const now = Date.now() + s.skewMs;
    const mints = s.mints.filter((m) => m.userId !== userId || m.at > now - DAY_MS);
    const mine = mints.filter((m) => m.userId === userId);
    const sum = (rows: typeof mints) => rows.reduce((t, m) => t + m.count, 0);
    const hour = mine.filter((m) => m.drill === board.drill && m.durationMs === board.durationMs && m.at > now - HOUR_MS);
    const allowed = sum(hour) + count <= MINTS_BOARD_HOUR_MAX && sum(mine) + count <= MINTS_DAY_MAX;
    if (allowed) mints.push({ userId, drill: board.drill, durationMs: board.durationMs, count, at: now });
    this.write({ ...s, mints });
    return allowed ? 'ok' : 'too_fast';
  }

  /** As submit_guard (20261204000005_run_once.sql): its 60 s lease on a pending claim, and one ticket per run. */
  async guard(userId: string, ticketId: string, runId: string): Promise<'ok' | 'done' | 'pending' | 'ticket_used' | 'too_fast' | 'daily_cap'> {
    const s = this.read();
    const now = Date.now() + s.skewMs;
    const sub = s.submissions.find((x) => x.ticketId === ticketId);
    if (sub && sub.userId === userId && sub.runId === runId) {
      if (sub.outcome !== null) return 'done';
      if (sub.claimedAt > now - SUBMIT_LEASE_MS) return 'pending';
      this.write({ ...s, submissions: s.submissions.map((x) => (x === sub ? { ...x, claimedAt: now } : x)) });
      return 'ok';
    }
    const reuses = s.reuses.filter((x) => x.userId !== userId || x.at > now - DAY_MS);
    const subs = s.submissions.filter((x) => x.userId === userId);
    const mine = reuses.filter((x) => x.userId === userId);
    let answer: 'ok' | 'ticket_used' | 'too_fast' | 'daily_cap';
    if ([...subs, ...mine].some((x) => x.at > now - SUBMIT_GAP_MS)) answer = 'too_fast';
    else if (subs.filter((x) => x.at > now - DAY_MS).length + mine.length >= SUBMITS_DAY_MAX) answer = 'daily_cap';
    else if (sub || s.submissions.some((x) => x.userId === userId && x.runId === runId && x.ticketId !== ticketId)) answer = 'ticket_used';
    else answer = 'ok';
    const submissions = [...s.submissions];
    if (answer === 'ticket_used') reuses.push({ userId, at: now });
    if (answer === 'ok') submissions.push({ ticketId, userId, runId, at: now, claimedAt: now, outcome: null, detail: null });
    this.write({ ...s, reuses, submissions });
    return answer;
  }

  async outcome(ticketId: string): Promise<SubmitResult | null> {
    return this.read().submissions.find((x) => x.ticketId === ticketId)?.outcome ?? null;
  }

  async finish(ticketId: string, result: SubmitResult, detail: unknown): Promise<void> {
    const s = this.read();
    const submissions = s.submissions.map((x) => (x.ticketId === ticketId && x.outcome === null ? { ...x, outcome: result, detail } : x));
    this.write({ ...s, submissions });
  }

  async boardTop(board: Board): Promise<{ top: number | null; total: number }> {
    const all = ranked(counted(this.read()), board, null);
    return { top: all[0]?.score ?? null, total: all.length };
  }

  async bestOf(userId: string, board: Board, since: string | null): Promise<number | null> {
    const sinceMs = since === null ? -Infinity : Date.parse(since);
    const scores = this.read()
      .runs.filter((r) => r.userId === userId && onBoard(r, board) && r.verified && !r.hidden && !r.held && switchCounts(r) && Date.parse(r.summary.at) >= sinceMs)
      .map((r) => r.summary.score);
    return scores.length ? Math.max(...scores) : null;
  }

  /** As server_write_run: every column over a row that is not verified; `updatedAt` moves on, so pulls see it. */
  async writeRun(userId: string, row: RunRow): Promise<boolean> {
    const s = this.read();
    const i = s.runs.findIndex((r) => r.userId === userId && r.summary.id === row.summary.id);
    if (i >= 0 && s.runs[i].verified) return false;
    const { summary, verified, held, logPath, consistency } = row;
    const next = { userId, summary, verified, held, hidden: i >= 0 ? s.runs[i].hidden : false, logPath, consistency: consistency ?? null, updatedAt: new Date(Date.now() + s.skewMs).toISOString() };
    const runs = [...s.runs];
    if (i >= 0) runs[i] = next;
    else runs.push(next);
    this.write({ ...s, runs });
    return true;
  }

  async putLog(path: string, gz: Uint8Array): Promise<boolean> {
    const s = this.read();
    let bin = '';
    for (const b of gz) bin += String.fromCharCode(b);
    this.write({ ...s, logs: { ...s.logs, [path]: btoa(bin) }, logsAt: { ...s.logsAt, [path]: Date.now() + s.skewMs } });
    return true;
  }

  async clearLog(userId: string, runId: string): Promise<void> {
    await this.clearLogPaths([{ userId, runId }]);
  }

  async runFlags(userId: string, runId: string): Promise<{ verified: boolean; held: boolean } | null> {
    const r = this.read().runs.find((x) => x.userId === userId && x.summary.id === runId);
    return r ? { verified: r.verified, held: r.held } : null;
  }

  /** As prune_submissions: past 7 days, or 30 with a detail; the oldest first, `limit` at most. */
  async pruneSubmissions(limit: number): Promise<number> {
    const s = this.read();
    const now = Date.now() + s.skewMs;
    const old = s.submissions
      .filter((x) => x.at < now - 7 * DAY_MS && (x.detail === null || x.detail === undefined || x.at < now - 30 * DAY_MS))
      .sort((a, b) => a.at - b.at)
      .slice(0, Math.max(limit, 0));
    const gone = new Set(old.map((x) => x.ticketId));
    this.write({ ...s, submissions: s.submissions.filter((x) => !gone.has(x.ticketId)) });
    return gone.size;
  }

  async rankOf(userId: string, board: Board): Promise<{ rank: number; total: number } | null> {
    const all = ranked(counted(this.read()), board, null);
    const own = all.find((r) => r.userId === userId);
    return own ? { rank: own.rank, total: all.length } : null;
  }

  /** As award_badges (20261204000020_badges.sql), on the fake's clock; the fake locks no run, so always true. */
  async awardBadges(userId: string, place: { runId: string; rank: number } | null): Promise<boolean> {
    const s = this.read();
    this.write(awardFor(s, userId, place, Date.now() + s.skewMs));
    return true;
  }

  /** As award_ranks: the number of new badges. */
  async awardRanks(now: number): Promise<number> {
    const s = this.read();
    const next = awardRanksAt(s, now);
    this.write(next);
    // New against what the triggers left: a revoked badge granted again counts, as in SQL.
    const before = new Set((revoked(s).badges ?? []).map((b) => `${b.userId} ${b.badge}`));
    return (next.badges ?? []).filter((b) => !before.has(`${b.userId} ${b.badge}`)).length;
  }

  /** As award_sweep: awardBadges with no place for the next `limit` shown players by id after `after`; the last id done, or null. */
  async sweepBadges(after: string | null, limit: number): Promise<string | null> {
    // As SQL's limit, which refuses a negative one.
    if (limit < 0) throw new Error('award_sweep: LIMIT must not be negative');
    let s = this.read();
    const now = Date.now() + s.skewMs;
    const ids = [...shown(s).keys()]
      .filter((id) => after === null || id > after)
      .sort(cmp)
      .slice(0, limit);
    for (const id of ids) s = awardFor(s, id, null, now);
    this.write(s);
    return ids.at(-1) ?? null;
  }

  /** The player's logs, avatar and banner, then the user and every row of theirs, their room rows included (the database's cascade). */
  async deleteUser(userId: string): Promise<boolean> {
    const s = this.read();
    if (!s.users.some((u) => u.id === userId)) return false;
    const mine = (path: string) => path.startsWith(`${userId}/`);
    const keep = <T>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).filter(([path]) => !mine(path)));
    const others = <T extends { userId: string }>(rows: T[]) => rows.filter((x) => x.userId !== userId);
    const rooms: FakeState = { ...s, rooms: structuredClone(s.rooms ?? []), roomLimits: structuredClone(s.roomLimits ?? []) };
    fakeRoomsUserDeleted(rooms, userId);
    this.write({
      ...s,
      logs: keep(s.logs),
      logsAt: keep(s.logsAt),
      avatars: keep(s.avatars ?? {}),
      banners: keep(s.banners ?? {}),
      users: s.users.filter((u) => u.id !== userId),
      profiles: s.profiles.filter((p) => p.id !== userId),
      runs: others(s.runs),
      docs: others(s.docs),
      submissions: others(s.submissions),
      reuses: others(s.reuses),
      mints: others(s.mints),
      badges: others(s.badges ?? []),
      daily: others(s.daily ?? []),
      rooms: rooms.rooms,
      roomLimits: rooms.roomLimits,
    });
    return true;
  }

  /** As keep_ban (20261204000018_ban_identities.sql): a banned player's identity is kept, by its key, unhashed; nothing for anyone else. */
  async keepBan(userId: string): Promise<void> {
    const s = this.read();
    const key = identityOf(s, userId);
    const kept = s.bannedIdentities ?? [];
    if (key === null || kept.includes(key) || !s.profiles.some((p) => p.id === userId && p.banned)) return;
    this.write({ ...s, bannedIdentities: [...kept, key] });
  }

  /**
   * As stale_logs (20261204000006_held_bests.sql): the best of each player's board (score, then the
   * earliest, then the id) over verified runs that are not hidden or held, for all time and since
   * `weekStart`, keep their logs, and so does every held run. A switching run of older rules is no
   * best and on no board (20261204000028_switch_rules.sql), and its log is kept, not listed.
   */
  async staleLogs(weekStart: string, limit: number): Promise<{ userId: string; runId: string; path: string }[]> {
    const runs = this.read().runs;
    const since = Date.parse(weekStart);
    const bests = new Set<FakeRun>();
    for (const period of [-Infinity, since]) {
      const best = new Map<string, FakeRun>();
      for (const r of runs) {
        if (!r.verified || r.hidden || r.held || !switchCounts(r) || Date.parse(r.summary.at) < period) continue;
        const key = `${r.userId} ${r.summary.drill} ${r.summary.durationMs}`;
        const b = best.get(key);
        if (!b || beats(r, b)) best.set(key, r);
      }
      for (const r of best.values()) bests.add(r);
    }
    return runs
      .filter((r): r is FakeRun & { logPath: string } => r.logPath !== null && !r.held && switchCounts(r) && !bests.has(r))
      .sort((a, b) => cmp(a.userId, b.userId) || cmp(a.summary.id, b.summary.id))
      .slice(0, Math.max(limit, 0))
      .map((r) => ({ userId: r.userId, runId: r.summary.id, path: r.logPath }));
  }

  /** Every path given is gone afterwards. */
  async removeLogs(paths: readonly string[]): Promise<string[]> {
    const s = this.read();
    const logs = { ...s.logs };
    const logsAt = { ...s.logsAt };
    for (const path of paths) {
      delete logs[path];
      delete logsAt[path];
    }
    this.write({ ...s, logs, logsAt });
    return [...paths];
  }

  /** As clear_log_paths; every write stamps updatedAt. */
  async clearLogPaths(refs: readonly { userId: string; runId: string }[]): Promise<void> {
    const s = this.read();
    const updatedAt = new Date(Date.now() + s.skewMs).toISOString();
    const gone = new Set(refs.map((x) => `${x.userId}/${x.runId}`));
    const runs = s.runs.map((r) => (gone.has(`${r.userId}/${r.summary.id}`) && r.logPath !== null ? { ...r, logPath: null, updatedAt } : r));
    this.write({ ...s, runs });
  }

  /** The cursor is the last path of the page before; a log with no write time known is at NaN. */
  async listLogs(prefix: string, cursor: string | null, limit: number): Promise<{ logs: { path: string; at: number }[]; next: string | null }> {
    const s = this.read();
    const paths = Object.keys(s.logs)
      .filter((path) => path.startsWith(prefix) && (cursor === null || path > cursor))
      .sort(cmp);
    const page = paths.slice(0, Math.max(limit, 0));
    const next = paths.length > page.length && page.length > 0 ? page[page.length - 1] : null;
    return { logs: page.map((path) => ({ path, at: s.logsAt[path] ?? NaN })), next };
  }

  async logsInUse(paths: readonly string[]): Promise<string[]> {
    const named = new Set(this.read().runs.map((r) => r.logPath));
    return paths.filter((path) => named.has(path));
  }

  /** As avatar_claim (20261204000013_avatars.sql), on the fake's clock. */
  async claimAvatar(userId: string, upload: boolean): Promise<'ok' | 'too_fast' | 'no_profile'> {
    const s = this.read();
    const now = Date.now() + s.skewMs;
    const p = s.profiles.find((x) => x.id === userId);
    if (!p) return 'no_profile';
    const day = new Date(now).toISOString().slice(0, 10);
    const count = p.avatarDay === day ? (p.avatarDayCount ?? 0) : 0;
    if ((p.avatarBusyUntil ?? -Infinity) > now || (upload && count >= AVATAR_DAY_MAX)) return 'too_fast';
    const next = { ...p, avatarBusyUntil: now + AVATAR_GAP_MS, ...(upload ? { avatarDay: day, avatarDayCount: count + 1 } : {}) };
    this.write({ ...s, profiles: s.profiles.map((x) => (x === p ? next : x)) });
    return 'ok';
  }

  /** As the bucket takes it: the bytes as base64, written now. */
  async putAvatar(path: string, bytes: Uint8Array, type: string): Promise<boolean> {
    const s = this.read();
    this.write({ ...s, avatars: { ...s.avatars, [path]: { type, data: base64(bytes), at: Date.now() + s.skewMs } } });
    return true;
  }

  /** Every path given is gone afterwards. */
  async removeAvatars(paths: readonly string[]): Promise<string[]> {
    const s = this.read();
    const avatars = { ...s.avatars };
    for (const path of paths) delete avatars[path];
    this.write({ ...s, avatars });
    return [...paths];
  }

  /** Under FAKE_STORAGE_ORIGIN, as a project's own: the fake's reads give the file's `data:` URL for it. */
  avatarPublicUrl(path: string, v: number): string {
    const of = avatarOfPath(path);
    if (of === null) throw new Error(`avatarPublicUrl: no avatar's path: ${JSON.stringify(path)}`);
    return storageAvatarUrl(FAKE_STORAGE_ORIGIN, of.userId, of.ext, v);
  }

  /** As the service role's update under private.avatar_guard (20261204000015_avatars_own.sql): a provider's picture is stored as none. */
  async setAvatarUrl(userId: string, url: string | null): Promise<boolean> {
    const s = this.read();
    if (!s.profiles.some((p) => p.id === userId)) return false;
    const stored = url !== null && PROVIDER_PICTURE.test(url) ? null : url;
    this.write({ ...s, profiles: s.profiles.map((p) => (p.id === userId ? { ...p, avatarUrl: stored } : p)) });
    return true;
  }

  async listAvatars(prefix: string, cursor: string | null, limit: number): Promise<{ avatars: { path: string; at: number }[]; next: string | null }> {
    const avatars = this.read().avatars ?? {};
    const paths = Object.keys(avatars)
      .filter((path) => path.startsWith(prefix) && (cursor === null || path > cursor))
      .sort(cmp);
    const page = paths.slice(0, Math.max(limit, 0));
    const next = paths.length > page.length && page.length > 0 ? page[page.length - 1] : null;
    return { avatars: page.map((path) => ({ path, at: avatars[path].at })), next };
  }

  /** storageAvatarPath under FAKE_STORAGE_ORIGIN, for a player neither banned nor hidden. */
  async avatarPathsOf(userIds: readonly string[]): Promise<{ userId: string; path: string | null }[]> {
    const ids = new Set(userIds);
    return this.read().profiles.flatMap((p) =>
      ids.has(p.id) ? [{ userId: p.id, path: !p.banned && p.avatarHidden !== true ? storageAvatarPath(p.avatarUrl, FAKE_STORAGE_ORIGIN) : null }] : [],
    );
  }

  /** As hidden_avatar_owners (20261204000016_avatar_cleanup.sql): by the files in the bucket, whatever avatarUrl holds. */
  async hiddenAvatars(limit: number): Promise<string[]> {
    const s = this.read();
    const files = s.avatars ?? {};
    return s.profiles
      .filter((p) => (p.banned || p.avatarHidden === true) && avatarPaths(p.id).some((path) => Object.hasOwn(files, path)))
      .map((p) => p.id)
      .sort(cmp)
      .slice(0, Math.max(limit, 0));
  }

  async clearAvatarUrls(userIds: readonly string[]): Promise<void> {
    const s = this.read();
    const ids = new Set(userIds);
    this.write({ ...s, profiles: s.profiles.map((p) => (ids.has(p.id) ? { ...p, avatarUrl: null } : p)) });
  }

  /** As banner_claim (20261204000024_supporter.sql), on the fake's clock: an upload only while supporter_active. */
  async claimBanner(userId: string, upload: boolean): Promise<'ok' | 'too_fast' | 'no_profile' | 'not_supporter'> {
    const s = this.read();
    const now = Date.now() + s.skewMs;
    const p = s.profiles.find((x) => x.id === userId);
    if (!p) return 'no_profile';
    if (upload && !supporterActive(p, now)) return 'not_supporter';
    const day = new Date(now).toISOString().slice(0, 10);
    const count = p.bannerDay === day ? (p.bannerDayCount ?? 0) : 0;
    if ((p.bannerBusyUntil ?? -Infinity) > now || (upload && count >= BANNER_DAY_MAX)) return 'too_fast';
    const next = { ...p, bannerBusyUntil: now + BANNER_GAP_MS, ...(upload ? { bannerDay: day, bannerDayCount: count + 1 } : {}) };
    this.write({ ...s, profiles: s.profiles.map((x) => (x === p ? next : x)) });
    return 'ok';
  }

  /** As the bucket takes it: the bytes as base64 and the type given, written now. */
  async putBanner(path: string, bytes: Uint8Array, type: string): Promise<boolean> {
    const s = this.read();
    this.write({ ...s, banners: { ...s.banners, [path]: { type, data: base64(bytes), at: Date.now() + s.skewMs } } });
    return true;
  }

  /** Every path given is gone afterwards. */
  async removeBanners(paths: readonly string[]): Promise<string[]> {
    const s = this.read();
    const banners = { ...s.banners };
    for (const path of paths) delete banners[path];
    this.write({ ...s, banners });
    return [...paths];
  }

  /** The stamp and its format together, as profiles_banner_ext_set holds them. */
  async stampBanner(userId: string, stamp: { at: number; ext: BannerExt } | null): Promise<boolean> {
    const s = this.read();
    if (!s.profiles.some((p) => p.id === userId)) return false;
    const set = { bannerAt: stamp?.at ?? null, bannerExt: stamp?.ext ?? null };
    this.write({ ...s, profiles: s.profiles.map((p) => (p.id === userId ? { ...p, ...set } : p)) });
    return true;
  }

  async clearBannerStamps(userIds: readonly string[]): Promise<void> {
    const s = this.read();
    const ids = new Set(userIds);
    this.write({ ...s, profiles: s.profiles.map((p) => (ids.has(p.id) ? { ...p, bannerAt: null, bannerExt: null } : p)) });
  }

  async stampedBanners(userIds: readonly string[]): Promise<string[]> {
    const ids = new Set(userIds);
    return this.read().profiles.flatMap((p) => (ids.has(p.id) && typeof p.bannerAt === 'number' && isBannerExt(p.bannerExt) ? [bannerPath(p.id, p.bannerExt)] : []));
  }

  async listBanners(prefix: string, cursor: string | null, limit: number): Promise<{ banners: { path: string; at: number }[]; next: string | null }> {
    const banners = this.read().banners ?? {};
    const paths = Object.keys(banners)
      .filter((path) => path.startsWith(prefix) && (cursor === null || path > cursor))
      .sort(cmp);
    const page = paths.slice(0, Math.max(limit, 0));
    const next = paths.length > page.length && page.length > 0 ? page[page.length - 1] : null;
    return { banners: page.map((path) => ({ path, at: banners[path].at })), next };
  }

  /** As banner_lapsed_owners (20261204000024_supporter.sql): a file or a stamp, and banned, hidden, or no supporter time since `before`. */
  async lapsedBanners(before: number, limit: number): Promise<string[]> {
    const s = this.read();
    const files = s.banners ?? {};
    return s.profiles
      .filter((p) => {
        const until = p.supporterUntil == null ? null : Date.parse(p.supporterUntil);
        const goes = p.banned || p.bannerHidden === true || until === null || until < before;
        return goes && (typeof p.bannerAt === 'number' || bannerPaths(p.id).some((path) => Object.hasOwn(files, path)));
      })
      .map((p) => p.id)
      .sort(cmp)
      .slice(0, Math.max(limit, 0));
  }

  /** As daily_write: once per run; the run must be stored (the foreign key), else it throws as the database would. */
  async writeDaily(userId: string, row: DailyRow): Promise<boolean> {
    const s = this.read();
    if (!s.runs.some((r) => r.userId === userId && r.summary.id === row.runId)) throw new Error('daily_write: 23503 the run is not stored');
    const daily = s.daily ?? [];
    if (daily.some((d) => d.userId === userId && d.runId === row.runId)) return false;
    const { runId, day, at, score, accuracy, cm360, held } = row;
    this.write({ ...s, daily: [...daily, { userId, runId, day, at, score, accuracy, cm360, held }] });
    return true;
  }

  async dailyTop(day: number): Promise<{ top: number | null; total: number }> {
    const all = dailyRanked(this.read(), day);
    return { top: all[0]?.score ?? null, total: all.length };
  }

  async dailyBest(userId: string, day: number): Promise<number | null> {
    return dailyBestFor(this.read(), userId, day);
  }

  async dailyVerdict(userId: string, runId: string): Promise<{ day: number; held: boolean } | null> {
    const d = (this.read().daily ?? []).find((x) => x.userId === userId && x.runId === runId);
    return d ? { day: d.day, held: d.held } : null;
  }

  async dailyRankOf(userId: string, day: number): Promise<{ rank: number; total: number } | null> {
    const all = dailyRanked(this.read(), day);
    const own = all.find((r) => r.userId === userId);
    return own ? { rank: own.rank, total: all.length } : null;
  }

  /**
   * Runs one of the fake's room functions (fake/rooms.ts, which mutate the state they are given) on a
   * copy of the rooms and limits, on the fake's clock, writes the state back, then sends the nudges
   * it asked for (fakeNudge), so a tab woken by one reads the state written.
   */
  private room<T>(call: (s: FakeState, now: number, nudge: (roomId: string) => void) => T): T {
    const read = this.read();
    const s: FakeState = { ...read, rooms: structuredClone(read.rooms ?? []), roomLimits: structuredClone(read.roomLimits ?? []) };
    const nudges: string[] = [];
    const out = call(s, Date.now() + s.skewMs, (id) => void nudges.push(id));
    this.write(s);
    for (const id of nudges) fakeNudge(id);
    return out;
  }

  async roomCreate(userId: string, code: string, settings: StoredRoomSettings) {
    return this.room((s, now, nudge) => fakeRoomCreate(s, userId, code, settings, now, nudge));
  }

  async roomJoin(userId: string, code: string) {
    return this.room((s, now, nudge) => fakeRoomJoin(s, userId, code, now, nudge));
  }

  async roomSettings(userId: string, code: string, settings: StoredRoomSettings) {
    return this.room((s, now, nudge) => fakeRoomSettings(s, userId, code, settings, now, nudge));
  }

  async roomStart(userId: string, code: string, seed: number, force: boolean) {
    return this.room((s, now, nudge) => fakeRoomStart(s, userId, code, seed, force, now, nudge));
  }

  async roomRound(userId: string, code: string, claim: number | null): Promise<RoomRoundRow | null> {
    return this.room((s, now, nudge) => fakeRoomRound(s, userId, code, now, nudge, claim));
  }

  async roomSubmit(userId: string, roomId: string, round: number, result: RoomResultRow) {
    return this.room((s, now, nudge) => fakeRoomSubmit(s, userId, roomId, round, result, now, nudge));
  }

  async roomArcade(roomId: string, round: number) {
    return this.room((s) => fakeRoomArcadeOf(s, roomId, round));
  }

  async roomsCleanup(): Promise<{ closed: number; deleted: number }> {
    return this.room((s, now) => fakeRoomsCleanup(s, now));
  }
}

/** Bytes as base64. */
function base64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Code-unit order: Postgres's for uuids written in lowercase, and storage's (collation C) for paths. */
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** stale_logs's order of a board's runs: the higher score, then the earlier, then the lower id. */
function beats(a: FakeRun, b: FakeRun): boolean {
  if (a.summary.score !== b.summary.score) return a.summary.score > b.summary.score;
  const t = Date.parse(a.summary.at) - Date.parse(b.summary.at);
  return t !== 0 ? t < 0 : a.summary.id < b.summary.id;
}

export async function fakeDeps(read: () => FakeState, write: (s: FakeState) => void): Promise<ServerDeps> {
  return {
    store: new FakeServerStore(read, write),
    key: await ticketKey('fake'),
    daily: { key: await dailyKey(FAKE_DAILY_SECRET), epoch: read().dailyEpoch ?? FIXTURE_DAILY_EPOCH },
    now: () => Date.now() + read().skewMs,
    seed: () => crypto.getRandomValues(new Uint32Array(1))[0],
    uuid: () => crypto.randomUUID(),
  };
}
