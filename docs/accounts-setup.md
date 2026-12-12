# aimver accounts: owner setup checklist

Moving the site to Vercel: follow `docs/vercel-setup.md`. The Netlify sections below stay until the cutover.

What has to be set up by hand, outside the code, for accounts, leaderboards and replay verification to work. Do the steps in order. Each step says where to click and what you should see when it is done.

`<project ref>` means the id in your Supabase project URL: `https://<project ref>.supabase.co`. The test site is https://aimver-test-pd99wr.netlify.app.

Never paste a key into a file that is committed, a chat or an issue. `.env.local` is git-ignored.

---

## 1. Supabase project and keys

1. Open https://supabase.com/dashboard and choose the aimver project.
2. Copy the project URL: click **Connect** at the top of the project, or go to **Project Settings → Data API**. It looks like `https://<project ref>.supabase.co`.
3. Go to **Project Settings → API Keys**:
   - **Publishable key**: starts with `sb_publishable_`. This one is safe in the browser.
   - **Secret keys**: starts with `sb_secret_`. Click **Reveal** to copy it. It bypasses every database rule, so it lives only on the server.
4. The database password is the one you set when you created the project. If you lost it, go to **Project Settings → Database → Reset database password**.
5. Put all four in `.env.local` at the repo root:

   ```
   NEXT_PUBLIC_SUPABASE_URL=https://<project ref>.supabase.co
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
   SUPABASE_SECRET_KEY=sb_secret_...
   SUPABASE_DB_PASSWORD=...
   ```

   `SUPABASE_DB_PASSWORD` is used only to apply migrations from your machine. It never goes to Netlify.
6. Apply the database migrations (needed again only when a new file appears in `supabase/migrations/`):

   ```
   npx -y supabase@3.5.0 db push --dry-run --db-url "postgresql://postgres:<url-encoded password>@db.<project ref>.supabase.co:5432/postgres"
   npx -y supabase@3.5.0 db push --db-url "postgresql://postgres:<url-encoded password>@db.<project ref>.supabase.co:5432/postgres"
   ```

   If the host cannot be reached (it is IPv6 only on some networks), use the **Session pooler** connection string from the **Connect** panel instead.
7. Check it all works: `npm run live`. It creates two throwaway test users (`live-test-…@example.invalid`), runs the whole account suite against the project, and deletes everything it made.

**Done when:** `.env.local` has the four lines, `db push --dry-run` says the remote database is up to date, and `npm run live` passes.

**Keep in mind:** a free Supabase project pauses after 7 days with no traffic. The daily cleanup (step 5) counts as traffic, so a published site keeps it awake. A paused project is restored from the dashboard with **Restore project**.

---

## 2. Auth → URL configuration

1. In Supabase, go to **Authentication → URL Configuration**.
2. **Site URL**: `https://aimver-test-pd99wr.netlify.app`. Click **Save**.
3. Under **Redirect URLs**, click **Add URL** and add each of these:
   - `https://aimver-test-pd99wr.netlify.app/auth/callback`
   - `http://localhost:3000/auth/callback`
   - `http://localhost:3100/auth/callback`
4. Later, when aimver.gg goes live, change **Site URL** to `https://aimver.gg` and add `https://aimver.gg/auth/callback`.

**Done when:** the Site URL is the test site and the redirect list shows the three callback URLs.

---

## 3. Sign-in providers: Discord, Google, X

Each provider needs an OAuth app. Every app gets the same single callback URL:

```
https://<project ref>.supabase.co/auth/v1/callback
```

Supabase also shows this URL on each provider's settings page (**Callback URL (for OAuth)**), with a copy button.

### Discord

1. Go to https://discord.com/developers/applications → **New Application**. Name it `aimver`.
2. Open **OAuth2**. Under **Redirects**, click **Add Redirect**, paste the callback URL and click **Save Changes**.
3. On the same page, copy the **Client ID**. Click **Reset Secret** and copy the **Client Secret**.
4. In Supabase: **Authentication → Sign In / Providers → Discord**. Turn it on, paste the Client ID and Client Secret, and click **Save**.

### Google

1. Go to https://console.cloud.google.com, then create or choose a project for aimver.
2. Open **Google Auth Platform** (or **APIs & Services → OAuth consent screen**). Fill in the app name `aimver`, a support email and the test site as the home page.
3. Go to **Clients** (or **Credentials**) → **Create client** → application type **Web application**.
4. Under **Authorized redirect URIs**, add the callback URL. Click **Create**, then copy the **Client ID** and **Client secret**.
5. Under **Audience**, click **Publish app** so it leaves **Testing**. While in Testing, only the test users you list can sign in.
6. In Supabase: **Authentication → Sign In / Providers → Google**. Turn it on, paste the Client ID and Client Secret, and click **Save**.

### X

1. Go to https://developer.x.com → **Projects & Apps**, open your app (or create a project and app), then **User authentication settings** → **Set up**.
2. **App permissions**: **Read**. **Type of App**: **Web App, Automated App or Bot**.
3. **Callback URI / Redirect URL**: the callback URL. **Website URL**: the test site. Click **Save**.
4. Copy the **Client ID**, and click **Generate** for the **Client Secret**; copy it.
5. In Supabase: **Authentication → Sign In / Providers → X / Twitter (OAuth 2.0)** (not the OAuth 1.0a one). Turn it on, paste the Client ID and Client Secret, turn on **Allow users without an email** (X OAuth 2.0 usually returns none; aimver never reads it) and click **Save**.
6. If X rejects sign-in with a 400 about the email scope, turn on **Request email from users** in the X app's user authentication settings. It needs a **Privacy policy URL**: `<site>/privacy`.

### GitHub (turn off)

aimver no longer signs in with GitHub. In Supabase: **Authentication → Sign In / Providers → GitHub**, turn it off. The GitHub OAuth app, if you made one, can be deleted.

### Email

Leave the **Email** provider turned on, with **Confirm email** on. `npm run live` signs its two test users in with email and password. The app itself never offers email sign-in.

Leave the project-wide **Allow new users to sign up** switch on: it also controls new players signing up through Discord, Google and X.

**Done when:** Discord, Google and X show as enabled in **Sign In / Providers**, the Google app is published, and signing in with each on the test site lands back on aimver signed in.

---

## 4. Netlify environment variables

1. In Netlify, open the site, then go to **Site configuration → Environment variables → Add a variable**.
2. Add these:

   | Key | Value | Scopes |
   |---|---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<project ref>.supabase.co` | All (Builds and Functions): it is built into the page |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | the `sb_publishable_` key | All (Builds and Functions) |
   | `SUPABASE_SECRET_KEY` | the `sb_secret_` key | **Functions only**. Tick **Contains secret values** |
   | `NEXT_PUBLIC_SITE_URL` | `https://aimver-test-pd99wr.netlify.app` (later `https://aimver.gg`) | All |
   | `NODE_VERSION` | `24` | All |

   Do **not** add the database password. Never give the secret key a `NEXT_PUBLIC_` name: that would put it in the page.
3. A change to a `NEXT_PUBLIC_` value only takes effect after a rebuild: go to **Deploys → Trigger deploy → Deploy site**.

**Done when:** the five variables are listed, the secret is marked secret and scoped to Functions, and a fresh deploy has finished. Signing in on the test site works, and a ranked run shows `verified`.

---

## 5. The daily cleanup

`netlify/functions/cleanup-logs.mts` runs every day at 00:00 UTC. It removes replay logs that are no longer a best, removes avatars of banned or hidden players, removes the custom banners of banned or hidden players and of players whose supporter time ended more than 60 days ago, and forgets old submissions. It runs only on published deploys and has no public URL.

1. In Netlify, open the site and go to **Logs & metrics → Functions** (or the **Functions** tab).
2. Find **cleanup-logs**. It is marked **Scheduled** and shows its next run.
3. To run it once by hand, open it and click **Run now**.
4. The function log shows a line like `cleanup-logs {"removed":0,"failed":0,"submissions":0}`. `unconfigured` means `SUPABASE_SECRET_KEY` or the URL is missing from the Functions scope.

**Done when:** **cleanup-logs** is listed as scheduled and **Run now** finishes with the counts line in its log.

---

## 6. Moderation in the Supabase dashboard

Everything is in Supabase → **Table Editor**. Find a player's id in the `profiles` table: search the `handle` column.

1. **Hide a run:** table `runs` → filter `id` (or `user_id`) → set `hidden` to `true`. It leaves every board, the profile and the run page at once.
2. **Clear a hold:** table `runs` → filter `held` = `true` → look at the run (open its log from the run page as its owner, or check `submissions`) → set `held` to `false` if it is fine. A held run counts for nothing until cleared.
3. **Ban a player:** table `profiles` → their row → set `banned` to `true`. Their profile and runs disappear from every public page. They get no new tickets.
4. **Read mismatches:** table `submissions` → filter `outcome` containing `mismatch`, or sort by `at`. The `detail` column holds the submitted numbers, the replayed numbers and the browser's user agent.

5. **Supporter time:** from the repo folder (needs `.env.local`): `npm run supporter -- <handle>` shows a player's supporter time and grants (newest first); `npm run supporter:grant -- <handle> <days> [months] [note]` gives free time (months default to days / 30, rounded); `npm run supporter:revoke -- <grant id>` revokes one grant, and later grants are stacked again.

6. **Custom banner:** from the repo folder (needs `.env.local`): `npm run banner:hide -- <handle>` hides a supporter's banner and deletes its file at once (a CDN may serve a copy for up to 5 minutes); they cannot upload another while it is hidden. `npm run banner:unhide -- <handle>` lets them upload again.

**Done when:** you can find a player by handle and change these four flags.

---

## 7. Known limits

- Replay verification stops forged and edited scores: the server replays every input and compares the numbers. It does not stop a bot that plays through the real input path in real time.
- Replays were checked bit for bit against Node in Chromium and WebKit (Safari). Firefox was not checked: its test browser does not start on this Mac.
- Browser maths can differ from Node's in the last bit. A click right on a target's edge can, very rarely, replay differently. That run then stays unverified: it is kept in history but not ranked.
- Verification runs on the server's Node version (24). Rerun `npm run e2e:engines` whenever that version changes.
- Every start or restart of a ranked run spends a ticket: 30 per board per hour, 300 per day.
- Settings are saved per device and browser. On a shared PC, the next person sees the same settings.

### Usage alerts

In Supabase, go to **Organization → Usage** and keep an eye on database size, storage and egress. The free plan limits the project when it goes over. Move to Pro at about 350 MB of database. On Pro, set a spend cap under **Organization → Billing**.
