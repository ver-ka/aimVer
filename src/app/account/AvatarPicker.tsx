'use client';

import { useRef, useState, type ReactElement } from 'react';
import type { Provider } from '../../account/backend';
import { loadBackend } from '../../account/client';
import { Avatar } from '../components/Avatar';
import { refreshAccount } from '../components/useAccount';
import { PROVIDER_LABEL } from '../copy';

// The account's avatar: the picture, `upload` for the player's own (cropped to its centre square and
// re-encoded at 256 × 256 here, so a phone photo loses its metadata and location; the server checks it
// again and allows one upload every 30 s, 20 a day: `too fast`), and while it is the player's own,
// `use <Provider> picture` to go back to the sign-in provider's. One the owner has hidden says
// `hidden`, and no new one goes up while it is. An upload or a removal happens at once, then the
// account is read again so the navbar and the header show it. Styles: `.ac-av*` in ui.css.

type UploadError = 'invalid' | 'too_large' | 'too_fast' | 'offline' | 'failed';
const ERROR_LABEL: Readonly<Record<UploadError, string>> = { invalid: 'invalid', too_large: 'too large', too_fast: 'too fast', offline: 'offline', failed: 'failed' };
/** What the file input offers; any other file is still checked by its bytes. */
const ACCEPT = 'image/png,image/jpeg,image/webp';

export function AvatarPicker({
  handle,
  url,
  custom,
  hidden,
  provider,
}: {
  handle: string;
  url: string | null;
  /** The picture is the player's own upload (OwnProfile.avatarCustom). */
  custom: boolean;
  /** The owner has hidden it (OwnProfile.avatarHidden). */
  hidden: boolean;
  /** Which provider the player signed in with; null when it is none of ours. */
  provider: Provider | null;
}): ReactElement {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UploadError | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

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
      const r = await b.uploadAvatar(file);
      return r.ok ? { ok: true } : r;
    });
  }

  return (
    <fieldset className="ac-bns ac-av" data-testid="avatar-picker">
      <legend className="dhead">avatar</legend>
      <div className="ac-av-row">
        <Avatar handle={handle} url={url} size={64} />
        <div className="ac-bn-acts ac-av-acts">
          {/* The file input is the label's: its text is the control's name. */}
          <label className={busy || hidden ? 'btn ac-file off' : 'btn ac-file'} aria-busy={busy}>
            upload
            <input ref={fileRef} type="file" className="ac-file-in" accept={ACCEPT} disabled={busy || hidden} data-testid="avatar-file" onChange={(e) => chosen(e.target.files?.[0])} />
          </label>
          {custom && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              data-testid="avatar-reset"
              onClick={() =>
                void run(async (b) => {
                  const r = await b.removeAvatar();
                  return r.ok ? { ok: true } : r;
                })
              }
            >
              {provider === null ? 'remove' : `use ${PROVIDER_LABEL[provider]} picture`}
            </button>
          )}
          {/* `hidden` is a state the page loads in: shown, not announced on every load; an action's error is announced. */}
          {hidden ? (
            <span className="ac-err" data-testid="avatar-error">
              hidden
            </span>
          ) : (
            error !== null && (
              <span className="ac-err" role="alert" data-testid="avatar-error">
                {ERROR_LABEL[error]}
              </span>
            )
          )}
        </div>
      </div>
    </fieldset>
  );
}
