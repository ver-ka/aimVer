'use client';

import Link from 'next/link';
import { useRef, useState, type ReactElement } from 'react';
import type { BannerError } from '../../account/bannerUpload';
import { loadBackend } from '../../account/client';
import { Banner } from '../u/parts/Banner';
import { refreshAccount } from '../components/useAccount';
import { Button } from '../components/Button';
import { ERROR_TEXT } from './logic';

// The supporter's custom banner (perk 4): the stored image at the profile's shape (an empty strip with
// none), `upload` for a new one (scaled to fit 1500 × 500 and re-encoded as a WebP here, so it loses
// its metadata; the server checks it again, a supporter's alone, and allows one upload every 30 s, 20 a
// day: `too fast`), and while one is stored, `remove`. While the player is no supporter `upload` is
// locked (disabled), with `supporter perk`, a link to /supporter, under it; a banner stored while they
// were one stays (it shows again with new time), noted `shows while you're a supporter`, and `remove`
// stays open, since taking one down is never a perk. One the owner has hidden says `hidden`, and no new
// one goes up while it is. An upload or a removal happens at once, then the account is read again.
// Styles: `.ac-bn*` in ui.css.

type UploadError = BannerError | 'offline' | 'failed';
/** What the file input offers; any other file is still checked by its bytes. */
const ACCEPT = 'image/png,image/jpeg,image/webp';
const ERROR: Readonly<Record<UploadError, string>> = { ...ERROR_TEXT, not_supporter: 'supporters only' };

export function BannerPicker({
  url,
  set,
  hidden,
  active,
}: {
  /** The stored banner's URL (OwnProfile.bannerUrl); null with none. */
  url: string | null;
  /** A banner is stored (OwnProfile.bannerSet). */
  set: boolean;
  /** The owner has hidden it (OwnProfile.bannerHidden). */
  hidden: boolean;
  /** The player is a supporter now. */
  active: boolean;
}): ReactElement {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UploadError | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const locked = !active || hidden;

  async function run(call: (b: NonNullable<Awaited<ReturnType<typeof loadBackend>>>) => Promise<{ ok: true } | { ok: false; error: UploadError }>): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const b = await loadBackend();
      const res = b === null ? ({ ok: false, error: 'offline' } as const) : await call(b);
      if (!res.ok) setError(res.error);
      else await refreshAccount();
    } catch {
      setError('failed');
    } finally {
      setBusy(false);
    }
  }

  function chosen(file: File | undefined): void {
    // Cleared, so the same file can be chosen again after an error.
    if (fileRef.current) fileRef.current.value = '';
    if (file === undefined) return;
    void run(async (b) => {
      const r = await b.uploadBanner(file);
      return r.ok ? { ok: true } : r;
    });
  }

  return (
    <fieldset className={active ? 'ac-pick ac-bn' : 'ac-pick ac-bn ac-bn-locked'} data-testid="banner-picker">
      <legend className="dhead">banner</legend>
      <div className="ac-bn-row">
        {url !== null ? <Banner url={url} className="ac-bn-art" testId="banner-preview" /> : <span className="ac-bn-art ac-bn-empty" aria-hidden="true" data-testid="banner-empty" />}
        <div className="ac-pick-acts ac-bn-acts">
          {/* The file input is the label's: its text is the control's name. */}
          <label className={busy || locked ? 'btn ac-file off' : 'btn ac-file'} aria-busy={busy}>
            upload
            <input
              ref={fileRef}
              type="file"
              className="ac-file-in"
              accept={ACCEPT}
              disabled={busy || locked}
              data-testid="banner-file"
              onChange={(e) => chosen(e.target.files?.[0])}
            />
          </label>
          {set && (
            <Button
              disabled={busy}
              data-testid="banner-remove"
              onClick={() =>
                void run(async (b) => {
                  const r = await b.removeBanner();
                  return r.ok ? { ok: true } : r;
                })
              }
            >
              remove
            </Button>
          )}
          {/* `hidden` is a state the page loads in: shown, not announced on every load; an action's error is announced. */}
          {hidden ? (
            <span className="ac-err" data-testid="banner-error">
              hidden
            </span>
          ) : (
            error !== null && (
              <span className="ac-err" role="alert" data-testid="banner-error">
                {ERROR[error]}
              </span>
            )
          )}
        </div>
      </div>
      {!active && (
        <div className="ac-nc-aux">
          <Link href="/supporter" data-testid="banner-perk">
            supporter perk
          </Link>
          {set && (
            <span className="ac-dim" data-testid="banner-note">
              shows while you&apos;re a supporter
            </span>
          )}
        </div>
      )}
    </fieldset>
  );
}
