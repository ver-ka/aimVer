// 20261204000018_ban_identities.sql: deleting a banned player keeps a one-way hash of each of their
// sign-in identities (keep_ban, which the server calls before it deletes the user), and a new profile
// whose user signs in with a kept identity starts banned (the trigger profiles_ban_returning).

import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from './harness';

type Who = Parameters<Db['as']>[0];
type Identity = readonly [provider: string, providerId: string];
const user = (uid: string): Who => ({ role: 'authenticated', uid });
const ANON: Who = { role: 'anon' };
const SERVICE: Who = { role: 'service_role' };
const DENIED = { code: '42501' };

const DISCORD: Identity = ['discord', '412345678901234567'];
const GOOGLE: Identity = ['google', '109876543210987654321'];
const X: Identity = ['x', '1234567890123456789'];
/** The hash keep_ban keeps of an identity, worked out here: sha256 of `provider:provider_id` in UTF-8, as hex. */
const hashOf = ([provider, id]: Identity) => createHash('sha256').update(`${provider}:${id}`, 'utf8').digest('hex');

describe('bans', () => {
  let db: Db;

  beforeAll(async () => {
    db = await openDb();
  }, 30_000);
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.reset();
  });

  /** Links a sign-in identity to the user, as the auth server does on a sign-in or a link. */
  const link = (uid: string, [provider, id]: Identity) =>
    db.sql(`insert into auth.identities (user_id, provider, provider_id) values ($1, $2, $3)`, [uid, provider, id]);
  /** A new auth user signed in with these identities. */
  const signUp = async (...identities: Identity[]) => {
    const uid = await db.addUser();
    for (const i of identities) await link(uid, i);
    return uid;
  };
  /** The claim as the app makes it: the player's own insert of their id and handle. */
  const claim = (uid: string, handle: string) =>
    db.as(user(uid), (q) => q(`insert into public.profiles (id, handle) values ($1, $2)`, [uid, handle]));
  const ban = (uid: string) => db.sql(`update public.profiles set banned = true where id = $1`, [uid]);
  /** The deletion as the server makes it: the auth user, whose identities and rows go by cascade. */
  const deleteUser = (uid: string) => db.sql(`delete from auth.users where id = $1`, [uid]);
  const keepBan = async (uid: string) => (await db.as(SERVICE, (q) => q<{ n: number }>(`select public.keep_ban($1) as n`, [uid])))[0].n;
  const kept = async () => (await db.sql<{ h: string }>(`select encode(hash, 'hex') as h from public.banned_identities order by h`)).map((r) => r.h);
  const bannedOf = async (uid: string) => (await db.sql<{ banned: boolean }>(`select banned from public.profiles where id = $1`, [uid]))[0].banned;
  const page = async (handle: string) => (await db.as(ANON, (q) => q<{ v: unknown }>(`select public.profile_page($1) as v`, [handle])))[0].v;
  /** A player with the handle `banned_one` and these identities, banned. */
  const bannedPlayer = async (...identities: Identity[]) => {
    const uid = await signUp(...identities);
    await claim(uid, 'banned_one');
    await ban(uid);
    return uid;
  };

  it('keep_ban keeps sha256 of provider:provider_id for each identity of a banned player', async () => {
    const a = await bannedPlayer(DISCORD, GOOGLE);
    expect(await keepBan(a)).toBe(2);
    expect(await kept()).toEqual([hashOf(DISCORD), hashOf(GOOGLE)].sort());
    expect(await db.sql(`select count(*)::int as n from public.banned_identities where hash = sha256('discord:412345678901234567'::bytea)`)).toEqual([{ n: 1 }]);
    // Kept once: a second call adds nothing.
    expect(await keepBan(a)).toBe(0);
    expect(await kept()).toHaveLength(2);
  });

  it('keep_ban keeps nothing for a player not banned', async () => {
    const a = await signUp(DISCORD);
    await claim(a, 'clean_one');
    expect(await keepBan(a)).toBe(0);
    // Nor for a user with no profile, nor for no user at all.
    expect(await keepBan(await signUp(GOOGLE))).toBe(0);
    expect(await keepBan(crypto.randomUUID())).toBe(0);
    expect(await kept()).toEqual([]);
  });

  it('a re-signup with a banned identity starts banned', async () => {
    const a = await bannedPlayer(DISCORD, GOOGLE);
    expect(await keepBan(a)).toBe(2);
    await deleteUser(a);
    expect(await db.sql(`select count(*)::int as n from auth.identities`)).toEqual([{ n: 0 }]);
    // The same Discord account signs up again and claims the old handle, which the deletion freed.
    const b = await signUp(DISCORD);
    await claim(b, 'banned_one');
    expect(await bannedOf(b)).toBe(true);
    expect(await page('banned_one')).toBeNull();
    // From any role: a profile the service role inserts as not banned starts banned too.
    const c = await signUp(GOOGLE);
    await db.as(SERVICE, (q) => q(`insert into public.profiles (id, handle, banned) values ($1, 'by_server', false)`, [c]));
    expect(await bannedOf(c)).toBe(true);
  });

  it('a new player with another identity starts unbanned', async () => {
    const a = await bannedPlayer(DISCORD);
    await keepBan(a);
    await deleteUser(a);
    const b = await signUp(['discord', '412345678901234568']);
    await claim(b, 'banned_one');
    expect(await bannedOf(b)).toBe(false);
    expect(await page('banned_one')).toMatchObject({ id: b, handle: 'banned_one' });
    // The same id at another provider is another identity.
    const c = await signUp(['google', DISCORD[1]]);
    await claim(c, 'another_one');
    expect(await bannedOf(c)).toBe(false);
  });

  it('a player with two identities: a new account with either one starts banned, whatever is linked beside it', async () => {
    const a = await bannedPlayer(DISCORD, GOOGLE);
    await keepBan(a);
    await deleteUser(a);
    const b = await signUp(GOOGLE);
    await claim(b, 'via_google');
    expect(await bannedOf(b)).toBe(true);
    const c = await signUp(X, DISCORD);
    await claim(c, 'via_discord');
    expect(await bannedOf(c)).toBe(true);
  });

  it('an identity linked after the ban is kept with the others at deletion, and so on down the line', async () => {
    const a = await bannedPlayer(DISCORD);
    await link(a, GOOGLE);
    expect(await keepBan(a)).toBe(2);
    await deleteUser(a);
    const b = await signUp(GOOGLE);
    await claim(b, 'banned_one');
    expect(await bannedOf(b)).toBe(true);
    // The re-signup is banned in turn: what it links and deletes is kept too.
    await link(b, X);
    expect(await keepBan(b)).toBe(1);
    await deleteUser(b);
    const c = await signUp(X);
    await claim(c, 'banned_one');
    expect(await bannedOf(c)).toBe(true);
  });

  it('a profile claimed before a kept identity is linked to its user starts unbanned: the ban reads the identities at the claim', async () => {
    // Outside the finding, as a sign-in with another provider is: the claim needs a session, and the
    // auth server writes a sign-in's identity with its user, so this takes a first sign-in that is not
    // the banned identity (an anonymous one, or another provider's) and a link of the banned one after.
    const a = await bannedPlayer(DISCORD);
    await keepBan(a);
    await deleteUser(a);
    const b = await signUp();
    await claim(b, 'early_one');
    await link(b, DISCORD);
    expect(await bannedOf(b)).toBe(false);
  });

  it('banned_identities and keep_ban are closed to clients', async () => {
    const a = await bannedPlayer(DISCORD);
    await keepBan(a);
    await deleteUser(a);
    const b = await signUp(DISCORD);
    await claim(b, 'banned_one');
    for (const who of [ANON, user(b)]) {
      for (const text of [
        `select * from public.banned_identities`,
        `delete from public.banned_identities`,
        `update public.banned_identities set at = now()`,
        `insert into public.banned_identities (hash) values (sha256('x'::bytea))`,
        `truncate public.banned_identities`,
      ]) {
        await expect(db.as(who, (q) => q(text)), `${who.role}: ${text}`).rejects.toMatchObject(DENIED);
      }
      await expect(db.as(who, (q) => q(`select public.keep_ban($1)`, [b])), who.role).rejects.toMatchObject(DENIED);
    }
    expect(await kept()).toEqual([hashOf(DISCORD)]);
  });

  it('a client cannot clear the banned flag, nor name it in a claim', async () => {
    const a = await bannedPlayer(DISCORD, GOOGLE);
    await keepBan(a);
    await deleteUser(a);
    const b = await signUp(DISCORD);
    await claim(b, 'banned_one');
    await expect(db.as(user(b), (q) => q(`update public.profiles set banned = false where id = $1`, [b]))).rejects.toMatchObject(DENIED);
    await expect(
      db.as(user(b), (q) => q(`insert into public.profiles (id, handle) values ($1, 'banned_one') on conflict (id) do update set banned = false`, [b])),
    ).rejects.toMatchObject(DENIED);
    const c = await signUp(GOOGLE);
    await expect(db.as(user(c), (q) => q(`insert into public.profiles (id, handle, banned) values ($1, 'named_flag', false)`, [c]))).rejects.toMatchObject(DENIED);
    await claim(c, 'named_flag');
    expect([await bannedOf(b), await bannedOf(c)]).toEqual([true, true]);
  });

  it("the running app's claim passes the trigger, and its deletion keeps no hash, as today", async () => {
    // The app deployed before this migration claims with the provider's picture, and deletes the user
    // without calling keep_ban.
    const a = await signUp(DISCORD);
    await db.as(user(a), (q) =>
      q(`insert into public.profiles (id, handle, avatar_url) values ($1, 'old_app', $2)`, [a, 'https://cdn.discordapp.com/avatars/412345678901234567/ab12.png']),
    );
    expect(await db.sql(`select banned, avatar_url from public.profiles where id = $1`, [a])).toEqual([{ banned: false, avatar_url: null }]);
    await ban(a);
    await deleteUser(a);
    expect(await kept()).toEqual([]);
    const b = await signUp(DISCORD);
    await claim(b, 'old_app');
    expect(await bannedOf(b)).toBe(false);
  });

  it("the owner's lift: the flag cleared and the player's hashes deleted, a new account with their identity starts unbanned", async () => {
    const a = await bannedPlayer(DISCORD, GOOGLE);
    await keepBan(a);
    // Another banned player, whose hash stays.
    const other = await signUp(X);
    await claim(other, 'banned_two');
    await ban(other);
    await keepBan(other);
    await db.sql(`update public.profiles set banned = false where id = $1`, [a]);
    await db.sql(
      `delete from public.banned_identities
       where hash in (select sha256(convert_to(provider || ':' || provider_id, 'UTF8')) from auth.identities where user_id = $1)`,
      [a],
    );
    expect(await kept()).toEqual([hashOf(X)]);
    await deleteUser(a);
    const b = await signUp(GOOGLE);
    await claim(b, 'lifted_one');
    expect(await bannedOf(b)).toBe(false);
  });
});
