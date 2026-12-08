# aimVer on Vercel: owner setup guide

This moves the test site from Netlify to Vercel. The code already runs on both, so the Netlify site keeps working until you have checked the Vercel one. Do the parts in order. Each part says where to click and what you should see.

In this guide, `https://<your-project>.vercel.app` is the address of your Vercel site. You do not know it yet: Vercel shows the real one on the project's page (**Project → Overview → Domains**) once the first deploy has finished. Replace it wherever you see it.

Steps marked **You type this** are commands for your own terminal, in the repo folder. Nobody else should run them for you, and the deploy command in part 4 is yours to send. Never paste a secret value into a file, a chat or an issue.

---

## 1. Sign in and create the project

1. **You type this:** `npx vercel login` and follow what it asks (it opens a browser to sign in).
2. **You type this:** `npx vercel link`. Answer the questions: create a **new project**, name it `aimver`, accept the folder it offers.
3. When it asks to connect a Git repository, answer **no**. The site is deployed by hand, so a push to GitHub never publishes anything.

**Done when:** the project `aimver` is listed at https://vercel.com/dashboard, and a folder named `.vercel` exists in the repo (it is not committed).

---

## 2. Project settings to check

1. In Vercel, open the project and go to **Settings → General**.
2. **Node.js Version** must say `24.x`.
3. Go to **Settings → Environment Variables** and make sure **Automatically expose System Environment Variables** is ticked.
4. Go to **Settings → Functions** and set **Function Region** to the one nearest your Supabase project's region (Supabase shows it under **Project Settings → General**).
5. Go to **Settings → Deployment Protection**. Leave it on **Standard Protection** (previews are protected, the production site is public, like the test site today). To keep the whole site private while you check it, choose **All Deployments** instead, and switch back before you share the address.

**Done when:** those four settings read as above.

---

## 3. Environment variables (Production)

1. In **Settings → Environment Variables**, click **Add** for each of these, with only **Production** ticked:

   | Key | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<project ref>.supabase.co` (the same as on Netlify) |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | the `sb_publishable_` key (the same as on Netlify) |
   | `SUPABASE_SECRET_KEY` | the `sb_secret_` key; switch on **Sensitive** |
   | `NEXT_PUBLIC_SITE_URL` | `https://<your-project>.vercel.app` |

   Do not add the database password. Never give the secret key a `NEXT_PUBLIC_` name.
   If you do not know the address yet, add `NEXT_PUBLIC_SITE_URL` after the first deploy, then deploy again (part 4).
2. **You type this:** the daily cleanup's password. It makes a random value and hands it to Vercel without showing it:

   ```
   openssl rand -hex 16 | npx vercel env add CRON_SECRET --environment production --sensitive
   ```

   Nothing is printed except Vercel's confirmation. You never need to see or copy the value: Vercel sends it to the cleanup route by itself.

**Done when:** **Settings → Environment Variables** lists the four variables and `CRON_SECRET` for Production, and the two secrets show as Sensitive.

---

## 4. The first deploy

1. **You type this** (the deploy is yours to send; it makes the site public to whoever Deployment Protection allows):

   ```
   npx vercel --prod
   ```
2. Wait for it to print the address. Open **Project → Overview → Domains** to read the real one: that is `https://<your-project>.vercel.app`.
3. If `NEXT_PUBLIC_SITE_URL` was not set yet, add it now (part 3) and run the command again: a `NEXT_PUBLIC_` value only takes effect after a new build.

**Done when:** `https://<your-project>.vercel.app` opens aimVer's home page.

---

## 5. Supabase

1. In Supabase, go to **Authentication → URL Configuration** (the same place as part 2 of `docs/accounts-setup.md`).
2. Under **Redirect URLs**, click **Add URL** and add `https://<your-project>.vercel.app/auth/callback`.
3. Leave **Site URL** on the Netlify address until the cutover (part 7).

**Done when:** the redirect list shows the Netlify callback, the two localhost ones and the Vercel one.

---

## 6. The check

1. The pages load: home, a drill, the leaderboards, the privacy page (its hosting section says it runs on Vercel).
2. Static files answer: open any page, open the browser's developer tools, go to the **Network** tab, reload, and confirm the `.js` files whose address contains `/_next/static` show status 200.
3. Sign in with Discord, Google and X in turn: each lands back on aimVer signed in.
4. Play a ranked run: it shows `verified`.
5. Open a run's page and check its share image loads.
6. In Vercel, open the project's **Settings → Cron Jobs**: `/api/cron/cleanup` is listed, daily. Click **Run** there, then open **Logs** and find a line starting `cleanup-logs {`. A line saying `unconfigured` means `SUPABASE_SECRET_KEY` is missing.

**Done when:** every item above works.

---

## 7. Cutover (later, only when you are happy)

1. In Supabase, change **Authentication → URL Configuration → Site URL** to `https://<your-project>.vercel.app`.
2. Tell the controller. Netlify's code (`netlify/`, its sections in `docs/accounts-setup.md`) is removed in a separate step.
3. Then delete or pause the Netlify site.

**Done when:** sign-in still works on the Vercel address and the Netlify site is gone or paused.

---

## Things to know

- Vercel's free (Hobby) plan runs the cleanup once a day, at some point within the 00:00 UTC hour.
- Vercel's Hobby page does not say whether commercial use is allowed. Check before the site earns money.
