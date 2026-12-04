// The backend that runs in the page, for tests and local play. Its whole state lives in one storage
// entry, read at the start of every call and written back at the end, so a reload or a second page
// sees the same account. It keeps the database's rules (Task 7) for what it stores.

import { handleChangeAllowedAt, handleError } from '../handle';
import { BIO_MAX, avatarOk, type OwnProfile, type ProfilePatch } from '../profile';
import { repairSocials } from '../socials';
import { parseRunSummary } from '../summary';
import { FAKE_STATE_KEY } from '../client';
import type {
  AccountExport,
  Backend,
  BestRow,
  BoardRow,
  Doc,
  DocKind,
  Page,
  ProfilePage,
  Provider,
  PublicRun,
  RecentRow,
  Res,
  RunRow,
  SessionUser,
  SubmitResult,
  Ticket,
} from '../backend';
import type { RunSummary } from '../../store';
import { emptyState, type FakeRun, type FakeState } from './state';

type Store = Pick<Storage, 'getItem' | 'setItem'>;
type StoredDoc = FakeState['docs'][number];
type StoredProfile = FakeState['profiles'][number];

/** Tests and e2e specs steer the fake through this; in a browser it is also `window.__aimverFake`. */
export interface FakeControl {
  get(): FakeState;
  set(patch: Partial<FakeState>): void;
  /** Moves the fake's clock on: skewMs += ms. */
  advance(ms: number): void;
}

declare global {
  interface Window {
    __aimverFake?: FakeControl;
  }
}

/** The user each provider signs in as. */
const PROVIDER_USERS: Record<Provider, string> = {
  discord: '00000000-0000-4000-8000-000000000001',
  google: '00000000-0000-4000-8000-000000000002',
  github: '00000000-0000-4000-8000-000000000003',
};

const DOC_KINDS: readonly DocKind[] = ['settings', 'finder', 'preset', 'playlist'];
/** In code points, as the database's char_length counts. */
const DOC_ID_MAX = 64;
const DOC_BYTES_MAX = 524_288;
const COUNTRY = /^[a-z]{2}$/;

const OFFLINE = { ok: false, error: 'offline' } as const;
const FAILED = { ok: false, error: 'failed' } as const;
const ok = <T>(data: T) => ({ ok: true, data }) as const;
const fail = <E extends string>(error: E) => ({ ok: false, error }) as const;

const iso = (ms: number) => new Date(ms).toISOString();
const isIso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v)) && iso(Date.parse(v)) === v;

function load(store: Store): FakeState {
  try {
    const v: unknown = JSON.parse(store.getItem(FAKE_STATE_KEY) ?? 'null');
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) return { ...emptyState(), ...(v as Partial<FakeState>) };
  } catch {
    // Unreadable state starts over.
  }
  return emptyState();
}

function save(store: Store, s: FakeState): void {
  store.setItem(FAKE_STATE_KEY, JSON.stringify(s));
}

async function wait(store: Store): Promise<void> {
  const delay = load(store).delayMs;
  if (delay > 0) await new Promise((r) => setTimeout(r, delay));
}

/** One call: wait delayMs, read the state, change it, write it back. Nothing awaits in between. */
async function step<T>(store: Store, fn: (s: FakeState, now: number) => T): Promise<T> {
  await wait(store);
  const s = load(store);
  const out = fn(s, Date.now() + s.skewMs);
  save(store, s);
  return out;
}

/**
 * A call that returns a result, as `step`: `offline` while the fake is offline, and `failed`, with
 * nothing saved, when the change or the write throws (data that is no JSON, a full storage).
 */
async function result<T, E extends string = never>(store: Store, fn: (s: FakeState, now: number) => Res<T, E>): Promise<Res<T, E>> {
  await wait(store);
  try {
    const s = load(store);
    if (s.offline) return OFFLINE;
    const out = fn(s, Date.now() + s.skewMs);
    save(store, s);
    return out;
  } catch {
    return FAILED;
  }
}

/** A call on the player's own data: `failed` while signed out. */
function own<T, E extends string = never>(store: Store, fn: (s: FakeState, uid: string, now: number) => Res<T, E>): Promise<Res<T, E>> {
  return result(store, (s, now) => {
    const uid = signedIn(s);
    return uid === null ? FAILED : fn(s, uid, now);
  });
}

function signedIn(s: FakeState): string | null {
  return s.users.some((u) => u.id === s.session) ? s.session : null;
}

function sessionUser(s: FakeState): SessionUser | null {
  const u = s.users.find((x) => x.id === s.session);
  return u ? { id: u.id, avatarUrl: u.avatarUrl } : null;
}

/** The profile as its owner sees it: without the `banned` flag. */
function ownOf(p: StoredProfile): OwnProfile {
  return {
    id: p.id,
    handle: p.handle,
    avatarUrl: p.avatarUrl,
    bio: p.bio,
    country: p.country,
    socials: repairSocials(p.socials),
    setup: p.setup,
    finder: p.finder,
    createdAt: p.createdAt,
    showSetup: p.showSetup,
    showFinder: p.showFinder,
    handleChangedAt: p.handleChangedAt,
  };
}

function handleTaken(s: FakeState, handle: string, uid: string): boolean {
  return s.profiles.some((p) => p.handle === handle && p.id !== uid);
}

const isObjectOrNull = (v: unknown) => v === null || (typeof v === 'object' && !Array.isArray(v));

/**
 * The profile after `patch`, or why not, in the database's order: the handle trigger (reserved,
 * cooldown), then the column checks (the handle's format among them), then the unique handle.
 */
function patched(s: FakeState, p: StoredProfile, patch: ProfilePatch, now: number): StoredProfile | 'taken' | 'invalid' | 'cooldown' {
  const next = { ...p };
  const { handle, bio, country, socials, setup, finder, showSetup, showFinder } = patch;
  if (handle !== undefined && handle !== p.handle) {
    const e = typeof handle === 'string' ? handleError(handle) : 'invalid';
    if (e === 'taken') return 'taken';
    if (now < handleChangeAllowedAt(p.handleChangedAt)) return 'cooldown';
    if (e === 'invalid') return 'invalid';
    next.handle = handle;
    next.handleChangedAt = iso(now);
  }
  if (bio !== undefined) {
    if (typeof bio !== 'string' || Array.from(bio).length > BIO_MAX) return 'invalid';
    next.bio = bio;
  }
  if (country !== undefined) {
    if (country !== null && !(typeof country === 'string' && COUNTRY.test(country))) return 'invalid';
    next.country = country;
  }
  if (socials !== undefined) next.socials = repairSocials(socials);
  if (setup !== undefined) {
    if (!isObjectOrNull(setup)) return 'invalid';
    next.setup = setup;
  }
  if (finder !== undefined) {
    if (!isObjectOrNull(finder)) return 'invalid';
    next.finder = finder;
  }
  if (showSetup !== undefined) {
    if (typeof showSetup !== 'boolean') return 'invalid';
    next.showSetup = showSetup;
  }
  if (showFinder !== undefined) {
    if (typeof showFinder !== 'boolean') return 'invalid';
    next.showFinder = showFinder;
  }
  if (next.handle !== p.handle && handleTaken(s, next.handle, p.id)) return 'taken';
  return next;
}

/** Compares keys of strings in order; ISO times as toISOString writes them sort as instants. */
function cmp(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

/** `<updatedAt ISO>|<rest>` split on the first `|` (a run cursor's key), or null. */
function splitCursor(c: string): [string, string] | null {
  const bar = c.indexOf('|');
  if (bar < 0) return null;
  const at = c.slice(0, bar);
  const rest = c.slice(bar + 1);
  return isIso(at) && rest !== '' ? [at, rest] : null;
}

const runKey = (r: FakeRun) => [r.updatedAt, r.summary.id];
const docKey = (d: StoredDoc) => [d.updatedAt, d.kind, d.id];

/** A doc cursor's key: `<updatedAt>|<kind>:<id>`. */
function docCursorKey(c: string): string[] | null {
  const parts = splitCursor(c);
  if (parts === null) return null;
  const colon = parts[1].indexOf(':');
  const kind = parts[1].slice(0, colon);
  const id = parts[1].slice(colon + 1);
  return colon > 0 && DOC_KINDS.includes(kind as DocKind) && id !== '' ? [parts[0], kind, id] : null;
}

/** The page after `cursor` of rows ordered by key; `failed` for a cursor that does not parse. */
function pageOf<R, T>(
  rows: readonly R[],
  key: (r: R) => string[],
  cursor: string | null,
  cursorKey: (c: string) => string[] | null,
  cap: number,
  out: (r: R) => T,
): Res<Page<T>> {
  const after = cursor === null ? null : cursorKey(cursor);
  if (cursor !== null && after === null) return FAILED;
  const page = rows
    .filter((r) => after === null || cmp(key(r), after) > 0)
    .sort((a, b) => cmp(key(a), key(b)))
    .slice(0, cap);
  if (page.length === 0) return ok({ rows: [], cursor });
  const [updatedAt, ...rest] = key(page[page.length - 1]);
  return ok({ rows: page.map(out), cursor: `${updatedAt}|${rest.join(':')}` });
}

const runRowOf = (r: FakeRun): RunRow => ({ summary: r.summary, verified: r.verified, held: r.held, logPath: r.logPath });
const docOf = (d: Doc): Doc => ({ kind: d.kind, id: d.id, data: d.data, changedAt: d.changedAt, deleted: d.deleted });

function docOk(d: Doc): boolean {
  if (typeof d !== 'object' || d === null) return false;
  if (!DOC_KINDS.includes(d.kind) || typeof d.id !== 'string' || d.id === '' || Array.from(d.id).length > DOC_ID_MAX) return false;
  if (typeof d.changedAt !== 'string' || !Number.isFinite(Date.parse(d.changedAt)) || typeof d.deleted !== 'boolean') return false;
  const json = JSON.stringify(d.data);
  return json !== undefined && new TextEncoder().encode(json).length <= DOC_BYTES_MAX;
}

export class FakeBackend implements Backend {
  readonly kind = 'fake';
  readonly control: FakeControl;
  private readonly store: Store;
  private readonly listeners = new Set<(u: SessionUser | null) => void>();

  constructor(storage: Store) {
    this.store = storage;
    this.control = {
      get: () => load(storage),
      set: (patch) => save(storage, { ...load(storage), ...patch }),
      advance: (ms) => {
        const s = load(storage);
        save(storage, { ...s, skewMs: s.skewMs + ms });
      },
    };
    if (typeof window !== 'undefined') window.__aimverFake = this.control;
  }

  session(): Promise<SessionUser | null> {
    return step(this.store, sessionUser);
  }

  onSession(cb: (u: SessionUser | null) => void): () => void {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  }

  async signIn(provider: Provider): Promise<void> {
    const user = await step(this.store, (s) => {
      const id = PROVIDER_USERS[provider];
      if (!s.users.some((u) => u.id === id)) s.users.push({ id, avatarUrl: null });
      s.session = id;
      return sessionUser(s);
    });
    for (const cb of [...this.listeners]) cb(user);
  }

  async signOut(): Promise<void> {
    await step(this.store, (s) => {
      s.session = null;
    });
    for (const cb of [...this.listeners]) cb(null);
  }

  ownProfile(): Promise<Res<OwnProfile | null>> {
    return own(this.store, (s, uid) => {
      const p = s.profiles.find((x) => x.id === uid);
      return ok(p ? ownOf(p) : null);
    });
  }

  claimHandle(handle: string): Promise<Res<OwnProfile, 'taken' | 'invalid'>> {
    return own(this.store, (s, uid, now) => {
      const e = typeof handle === 'string' ? handleError(handle) : 'invalid';
      if (e !== null) return fail(e);
      // A second claim hits the primary key, which the database reports as a unique violation.
      if (s.profiles.some((p) => p.id === uid) || handleTaken(s, handle, uid)) return fail('taken');
      const avatarUrl = s.users.find((u) => u.id === uid)?.avatarUrl ?? null;
      const p: StoredProfile = {
        id: uid,
        handle,
        avatarUrl: avatarOk(avatarUrl) ? avatarUrl : null,
        bio: '',
        country: null,
        socials: {},
        setup: null,
        finder: null,
        createdAt: iso(now),
        showSetup: true,
        showFinder: true,
        handleChangedAt: null,
        banned: false,
      };
      s.profiles.push(p);
      return ok(ownOf(p));
    });
  }

  updateProfile(patch: ProfilePatch): Promise<Res<OwnProfile, 'taken' | 'invalid' | 'cooldown'>> {
    return own(this.store, (s, uid, now) => {
      const i = s.profiles.findIndex((x) => x.id === uid);
      if (i < 0) return FAILED;
      const next = patched(s, s.profiles[i], patch, now);
      if (typeof next === 'string') return fail(next);
      s.profiles[i] = next;
      return ok(ownOf(next));
    });
  }

  // The public reads, tickets and submission are filled in by Tasks 6, 9 and 10.
  profile(): Promise<Res<ProfilePage | null>> {
    return result(this.store, () => FAILED);
  }

  bests(): Promise<Res<BestRow[]>> {
    return result(this.store, () => FAILED);
  }

  activity(): Promise<Res<{ day: string; runs: number }[]>> {
    return result(this.store, () => FAILED);
  }

  recent(): Promise<Res<RecentRow[]>> {
    return result(this.store, () => FAILED);
  }

  series(): Promise<Res<number[]>> {
    return result(this.store, () => FAILED);
  }

  board(): Promise<Res<{ rows: BoardRow[]; total: number }>> {
    return result(this.store, () => FAILED);
  }

  boardRank(): Promise<Res<{ row: BoardRow; total: number } | null>> {
    return result(this.store, () => FAILED);
  }

  run(): Promise<Res<PublicRun | null>> {
    return result(this.store, () => FAILED);
  }

  log(): Promise<Res<Uint8Array | null>> {
    return result(this.store, () => FAILED);
  }

  pushRuns(runs: readonly RunSummary[]): Promise<Res<null>> {
    return own(this.store, (s, uid, now) => {
      const summaries = runs.map(parseRunSummary);
      if (summaries.some((x) => x === null)) return FAILED;
      const have = new Set(s.runs.filter((r) => r.userId === uid).map((r) => r.summary.id));
      const updatedAt = iso(now);
      for (const summary of summaries as RunSummary[]) {
        if (have.has(summary.id)) continue;
        have.add(summary.id);
        s.runs.push({ userId: uid, summary, verified: false, held: false, hidden: false, logPath: null, updatedAt });
      }
      return ok(null);
    });
  }

  pullRuns(cursor: string | null): Promise<Res<Page<RunRow>>> {
    return own(this.store, (s, uid) =>
      pageOf(s.runs.filter((r) => r.userId === uid), runKey, cursor, splitCursor, s.pageCap, runRowOf),
    );
  }

  pushDocs(docs: readonly Doc[]): Promise<Res<null>> {
    return own(this.store, (s, uid, now) => {
      // One upsert in the database: any bad row, or a key twice, fails the whole call.
      if (!docs.every(docOk)) return FAILED;
      if (new Set(docs.map((d) => `${d.kind}:${d.id}`)).size !== docs.length) return FAILED;
      const updatedAt = iso(now);
      for (const d of docs) {
        const row: StoredDoc = { ...docOf(d), changedAt: iso(Date.parse(d.changedAt)), userId: uid, updatedAt };
        const i = s.docs.findIndex((x) => x.userId === uid && x.kind === d.kind && x.id === d.id);
        if (i < 0) s.docs.push(row);
        else if (Date.parse(row.changedAt) > Date.parse(s.docs[i].changedAt)) s.docs[i] = row;
      }
      return ok(null);
    });
  }

  pullDocs(cursor: string | null): Promise<Res<Page<Doc>>> {
    return own(this.store, (s, uid) =>
      pageOf(s.docs.filter((d) => d.userId === uid), docKey, cursor, docCursorKey, s.pageCap, docOf),
    );
  }

  tickets(): Promise<Res<Ticket[]>> {
    return result(this.store, () => FAILED);
  }

  submit(): Promise<Res<SubmitResult, 'too_fast' | 'daily_cap'>> {
    return result(this.store, () => FAILED);
  }

  exportAll(): Promise<Res<AccountExport>> {
    return own(this.store, (s, uid) => {
      const p = s.profiles.find((x) => x.id === uid);
      return ok({
        profile: p ? ownOf(p) : null,
        runs: s.runs.filter((r) => r.userId === uid).sort((a, b) => cmp(runKey(a), runKey(b))).map(runRowOf),
        docs: s.docs.filter((d) => d.userId === uid).sort((a, b) => cmp(docKey(a), docKey(b))).map(docOf),
        submissions: s.submissions
          .filter((x) => x.userId === uid)
          .map((x) => ({ ticketId: x.ticketId, runId: x.runId, at: iso(x.at), outcome: x.outcome, detail: x.detail })),
      });
    });
  }

  // Task 12 replaces this with the server's handleDelete.
  async deleteAccount(): Promise<Res<null>> {
    const res = await own(this.store, (s, uid) => {
      s.users = s.users.filter((u) => u.id !== uid);
      s.profiles = s.profiles.filter((p) => p.id !== uid);
      s.runs = s.runs.filter((r) => r.userId !== uid);
      s.docs = s.docs.filter((d) => d.userId !== uid);
      s.submissions = s.submissions.filter((x) => x.userId !== uid);
      for (const path of Object.keys(s.logs)) if (path.startsWith(`${uid}/`)) delete s.logs[path];
      s.session = null;
      return ok(null);
    });
    if (res.ok) for (const cb of [...this.listeners]) cb(null);
    return res;
  }
}
