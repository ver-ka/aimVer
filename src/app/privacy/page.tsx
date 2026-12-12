import type { Metadata } from 'next';
import Link from 'next/link';
import { hostName } from '../../server/site';
import { hostingSentence } from './hosting';

// The privacy page: the one page with full sentences (owner's ruling, 2026-12-05). A server page with
// no data reads, so it renders statically and with no Supabase configuration. Every claim here is
// checked against supabase/migrations/, src/server/ and src/account/; change them together.

export const metadata: Metadata = { title: 'privacy · aimVer' };

export default function PrivacyPage() {
  return (
    <main className="page pv" data-testid="privacy">
      <h1 className="pv-title">privacy</h1>
      <p className="pv-date">last updated 2026-12-11</p>

      <section>
        <h2>signed out</h2>
        <p>
          aimVer works without an account. Your runs, history, settings, custom presets and finder results stay in this browser (in
          IndexedDB and localStorage). None of your runs, settings or results are sent to aimVer while you are signed out.
        </p>
      </section>

      <section>
        <h2>signed in</h2>
        <p>
          You can sign in with Discord, Google or X, through Supabase Auth. Once you have a handle, aimVer stores this for your
          account:
        </p>
        <ul>
          <li>
            your handle, and your avatar: a copy of your sign-in provider&apos;s picture, which your browser makes when you claim your
            handle, or a picture you upload. aimVer keeps either in its own file storage at Supabase, not a link to your provider;
          </li>
          <li>
            the profile details you choose to add: country, a short bio, social handles and one website, and a setup card (mouse name,
            dpi, cm/360, game and in-game sens) and finder result;
          </li>
          <li>your runs: date, drill, length, score, accuracy, consistency (worked out by the server when it ranks a run), cm/360 and the settings the run used;</li>
          <li>
            if you are a supporter, a profile banner you upload, kept in aimVer&apos;s own file storage at Supabase. Banners are stored
            while you&apos;re a supporter, deleted 60 days after your supporter time ends, or at once when you delete your account;
          </li>
          <li>your settings, custom presets, playlists and finder sessions, so they follow you to another device;</li>
          <li>
            for ranked runs, the input log of the run (a recording of your mouse and clicks, compressed). It is kept only while the run
            is your best on its board for all time or this week; a daily cleanup deletes the rest.
          </li>
        </ul>
        <p>Your runs, history and settings are saved in this browser first. Syncing never holds up play.</p>
      </section>

      <section>
        <h2>what is public</h2>
        <p>Public, to anyone with the link:</p>
        <ul>
          <li>
            your profile: handle, avatar, country, bio, socials, joined date, your banner while you&apos;re a supporter, and your
            setup card and finder result unless you hide them;
          </li>
          <li>how many runs you have, your time played, your drills played, and how many runs you played on each day;</li>
          <li>
            your ranked runs that count, with their scores, and the input logs of those that are stored, which anyone can replay. A
            run&apos;s mouse and game show only while your setup card is shown. The replay of a ranked run is public and carries its
            sensitivity (cm/360 and degrees per count), from which your dpi can be worked out;
          </li>
          <li>the boards your ranked runs appear on;</li>
          <li>
            if you have been a supporter: the supporter badge, whose tier shows whether you have supported for 1, 6 or 24 months or
            more, and your name colour while your supporter time lasts;
          </li>
          <li>your dailies: your best counted score on each day&apos;s daily board and your rank there.</li>
        </ul>
        <p>
          Private to you: your settings, presets, playlists and finder sessions; the scores of runs that are not ranked; your daily streak
          and calendar (the days you played the daily, and your longest run of them); and a run held for review (its log is closed to
          everyone while it is held). Other people cannot read these.
        </p>
      </section>

      <section>
        <h2>email</h2>
        <p>
          Your sign-in provider passes an email address to Supabase Auth, which keeps it with your login. aimVer never reads, shows or
          uses it. It appears on no page and in no response aimVer sends.
        </p>
      </section>

      <section>
        <h2>ranked-run checks</h2>
        <p>
          To rank a run, aimVer&apos;s server replays its input log and checks the score. For each ranked submission it keeps a short
          record (the run, the time and the outcome), deleted after 7 days. If the replay does not match the submitted score, the
          record also keeps both sets of numbers and the first 256 characters of your browser&apos;s user-agent, deleted after 30 days.
          If the check itself fails, the record keeps the error message for 30 days. To limit abuse, the server also keeps a record
          of each ranked-run ticket issued to you (the drill, the length and the time) and of each reused ticket (the time). Those
          records older than 24 hours are cleared the next time you request a ticket or submit a ranked run, or when you delete your
          account.
        </p>
      </section>

      <section>
        <h2>supporter</h2>
        <p>
          <Link href="/supporter">Supporter</Link> is optional paid time that unlocks cosmetic perks. Supporter time can&apos;t be
          bought yet. When it can, you will pay on Stripe&apos;s checkout page, and Stripe processes the payment under its own privacy
          policy. aimVer never sees or stores your card details.
        </p>
        <p>
          For each grant of supporter time, aimVer keeps a record: who received it, the pack, the days and months it gave, when it was
          given, and, if it was taken back (for example for a refund or a chargeback), when and why. A purchase&apos;s record will also keep who
          bought it, whether a gift was sent anonymously, and Stripe&apos;s ids for the payment. Supporter time the owner gives by hand
          can carry a short note. Your profile keeps the date your supporter time ends and the total months you have supported, and
          your account export includes both. If you delete your account, the records stay, with your account removed from them, as a
          record of what was sold. What you get and the refund policy are in the{' '}
          <Link href="/supporter#terms">terms of sale</Link>.
        </p>
      </section>

      <section>
        <h2>hosting</h2>
        <p>
          {hostingSentence(hostName())} They process your requests and may keep
          standard request logs, such as IP addresses, under their own policies. When a profile shows an avatar, your browser loads it
          from aimVer&apos;s storage at Supabase. To make the copy, your browser downloads your provider&apos;s picture once from your
          provider&apos;s image host.
        </p>
        <p>
          aimVer has no ads, no analytics and no tracking cookies, and your data is not sold. Your sign-in session is kept in this
          browser&apos;s local storage.
        </p>
      </section>

      <section>
        <h2>your controls</h2>
        <p>
          On the <Link href="/account">account</Link> page you can edit your profile, hide your setup card and finder result, export everything aimVer holds
          for you as a JSON file, and delete your account. Deleting removes your profile, runs, settings, presets, playlists, finder
          sessions, ranked-run records, stored logs, avatar, banner, and your login with Supabase Auth. If a banned account
          is deleted, aimVer keeps a one-way hash of its sign-in identity (the provider and your account id there), so that a new
          account with the same sign-in starts banned. A copy of your
          avatar that a browser or Supabase&apos;s network has cached can still be served for up to 5 minutes, and one that
          was still uploading as you deleted is removed by the daily cleanup within 17 days. Data in this browser is not touched;
          sign out and clear it from your browser if you want that gone too.
        </p>
      </section>
    </main>
  );
}
