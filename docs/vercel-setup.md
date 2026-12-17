# aimVer on Vercel: owner setup guide

This moves the test site from Netlify to Vercel. The code already runs on both, so the Netlify site keeps working until you have checked the Vercel one. Each part says where to click and what you should see.

Steps marked **You type this** are commands for your own terminal, in the repo folder. The deploy command in part 4 is yours to send. Never paste a secret value into a file, a chat or an issue.

---

## Where things stand (2026-12-07)

- Done: signed in to Vercel, the project exists, its settings are checked, and the five Production variables are stored.
  - Project: `aimver-test-356ebr`, team `nexus` (Hobby plan), GitHub not connected, framework Next.js, Node 24.x.
  - Address: `https://aimver-test-356ebr.vercel.app`.
  - Variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SITE_URL` (the address above), `SUPABASE_SECRET_KEY` (sensitive) and `CRON_SECRET` (sensitive).
  - Nothing is deployed yet.
- Left for you: part 5 (the Supabase redirect URL), part 4 (the deploy command), part 6 (the check), and later part 7 (the cutover). Do part 5 before you try signing in on the new site; do part 4 before part 6.

Parts 1 to 3 below say how this was set up, in case it ever has to be redone.

---

## 1. Sign in and create the project (done; to redo)

1. **You type this:** `npx vercel login` and follow what it asks (it opens a browser to sign in).
2. **You type this:** `npx vercel link`. Never add `--yes`: that skips the questions below and can connect GitHub without asking. Answer:
   - create a **new project**, name it, accept the folder it offers;
   - **Connect this Git repository to automatically deploy changes on every push?** answer **no**. The site is deployed by hand, so a push to GitHub never publishes anything;
   - **Pull development environment variables into .env.local?** answer **no**, and **no** to any question about overwriting `.env.local`. A pulled file would put a Vercel login token and `VERCEL=1` into `.env.local`, which makes builds on this Mac name the wrong host.
3. If a line starting `VERCEL` ever appears in `.env.local`, delete that line.

**Done when:** the project is listed at https://vercel.com/dashboard, a folder named `.vercel` exists in the repo (it is not committed), **Settings → Git** shows no connected repository, and `.env.local` has no line starting `VERCEL`.

---

## 2. Project settings to check (done; to redo)

1. In Vercel, open the project and go to **Settings → General**. **Node.js Version** must say `24.x`.
2. Go to **Settings → Environment Variables** and make sure **Automatically expose System Environment Variables** is ticked.
3. Go to **Settings → Functions** and set **Function Region** to the one nearest your Supabase project's region (Supabase shows it under **Project Settings → General**).
4. Go to **Settings → Deployment Protection**. **Standard Protection** means previews are protected and the production site is public, like the test site today. To keep the whole site private while you check it, choose **All Deployments** instead, and switch back before you share the address.

**Done when:** those settings read as above.

---

## 3. Environment variables (done; to redo)

1. In **Settings → Environment Variables**, click **Add** for each of these, with only **Production** ticked:

   | Key | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<project ref>.supabase.co` (the same as on Netlify) |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | the `sb_publishable_` key (the same as on Netlify) |
   | `SUPABASE_SECRET_KEY` | the `sb_secret_` key; switch on **Sensitive** |
   | `NEXT_PUBLIC_SITE_URL` | `https://aimver-test-356ebr.vercel.app` |

   Do not add the database password. Never give the secret key a `NEXT_PUBLIC_` name. Do not share your screen while the `sb_secret_` key is on it.
2. **You type this:** the daily cleanup's password. It makes a random value and hands it to Vercel without showing it:

   ```
   openssl rand -hex 16 | npx vercel env add CRON_SECRET --environment production --sensitive
   ```

   The CLI may print "Removed trailing newline from stdin input": that is harmless. You never need to see or copy the value: Vercel sends it to the cleanup route by itself.

**Done when:** **Settings → Environment Variables** lists `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SITE_URL`, `SUPABASE_SECRET_KEY` and `CRON_SECRET` for Production, and the last two show as Sensitive.

---

## 4. The first deploy (yours to send)

1. **You type this:**

   ```
   npx vercel --prod
   ```

   With Standard Protection, anyone who has the address `https://aimver-test-356ebr.vercel.app` can open the site as soon as the command finishes. If you do not want that yet, set **Settings → Deployment Protection** to **All Deployments** first (part 2.4).
2. Wait for it to print the address; it should be `https://aimver-test-356ebr.vercel.app`. **Project → Overview → Domains** shows the same.
3. A `NEXT_PUBLIC_` value only takes effect in a new build, so after changing one, run the command again.

**Done when:** `https://aimver-test-356ebr.vercel.app` opens aimVer's home page.

---

## 5. Supabase

1. In Supabase, go to **Authentication → URL Configuration** (the same place as part 2 of `docs/accounts-setup.md`).
2. Under **Redirect URLs**, click **Add URL** and add `https://aimver-test-356ebr.vercel.app/auth/callback`.
3. Leave **Site URL** on the Netlify address until the cutover (part 7).

**Done when:** the redirect list shows the Netlify callback, the two localhost ones and the Vercel one.

---

## 6. The check

1. The pages load: home, a drill, the leaderboards, the privacy page (its hosting section says it runs on Vercel).
2. Static files answer: open any page, open the browser's developer tools, go to the **Network** tab, reload, and confirm the `.js` files whose address contains `/_next/static` show status 200.
3. Sign in with Discord, Google and X in turn: each lands back on aimVer signed in.
4. Play a ranked run: it shows `verified`.
5. Open a run's page and check its share image loads.
6. In Vercel, open the project's **Settings → Cron Jobs**: `/api/cron/cleanup` is listed, daily. Click **Run**, then open **Logs** and find the request to `/api/cron/cleanup`.
   - Status 200 and a line starting `cleanup-logs {` : it works.
   - Status 503 and no `cleanup-logs` line: the Supabase secret key or URL is missing or wrong in the variables.
   - Status 401: `CRON_SECRET` is missing or wrong. Add it again (part 3.2) and deploy again.

**Done when:** every item above works.

---

## 7. Cutover (later, only when you are happy)

1. In Supabase, change **Authentication → URL Configuration → Site URL** to `https://aimver-test-356ebr.vercel.app`.
2. Tell the controller. Netlify's code (`netlify/`, its sections in `docs/accounts-setup.md`) is removed in a separate step.
3. Then delete or pause the Netlify site.

**Done when:** sign-in still works on the Vercel address and the Netlify site is gone or paused.

---

## Things to know

- A deploy uploads this folder, minus what `.vercelignore` lists (the CLI does not read `.gitignore`). Hobby refuses an upload over 100 MB; the folder as uploaded is about 7 MB.
- Vercel's free (Hobby) plan runs the cleanup once a day, at some point within the 05:00 UTC hour (just after midnight Eastern).
- Vercel's Hobby page does not say whether commercial use is allowed. Check before the site earns money.
