'use client';

import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { Backend } from '../../account/backend';
import { BANNERS, CUSTOM_BANNER, bannerAllowed, type ArtBannerId, type BannerId, type Placement } from '../../account/banners';
import { BANNER_TYPES, type BannerFile } from '../../account/bannerUpload';
import { loadBackend } from '../../account/client';
import { Banner } from '../u/parts/Banner';
import { Failed } from '../u/parts/Failed';
import { CheckIcon } from '../components/icons';
import { Button } from '../components/Button';
import { ERROR_TEXT, bannerName } from './logic';

// The account's banner choice: none, the built-ins, the unlockables (a locked one is shown, labelled
// `locked`, and cannot be picked), then custom: the player's own image, with `upload` and `remove`.
// One radio group, so the arrow keys move between the choices that can be picked. Which unlockables
// are open comes from the player's bests: until that read answers none can be picked, and when it
// fails the unlockables say `failed` once, with a `retry`. Custom can be picked once an image is
// stored. The player's file is checked here for a quick answer, then re-encoded (a WebP that fits
// 1500 × 500, without its metadata) and sent through the server (POST /api/banner), which checks it
// again and allows one upload every 30 s, 20 a day (`too fast`). One the owner has hidden says `hidden`, and no new one goes up while
// it is. An upload or a removal happens at once; the choice itself is saved with the form. Styles:
// `.ac-bn*` in ui.css; each tile is an `.opt`, the chosen one filled, outlined and checked.

type Read = { state: 'loading' } | { state: 'failed' } | { state: 'ok'; placements: Placement[] };
type UploadError = 'invalid' | 'too_large' | 'too_fast' | 'offline' | 'failed';

/** What the file input offers; any other file is still checked by its bytes. */
const ACCEPT = Object.values(BANNER_TYPES).join(',');

/** The player's all-time placements, and a retry for a read that failed. */
function usePlacements(userId: string): [Read, () => void] {
  const [read, setRead] = useState<Read>({ state: 'loading' });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const b = await loadBackend().catch(() => null);
      const r = b === null ? null : await b.bests(userId).catch(() => null);
      if (alive) setRead(r?.ok ? { state: 'ok', placements: r.data } : { state: 'failed' });
    })();
    return () => {
      alive = false;
    };
  }, [userId, tries]);
  const retry = useCallback(() => {
    setRead({ state: 'loading' });
    setTries((n) => n + 1);
  }, []);
  return [read, retry];
}

/** The player's own image: its URL (null for none), and upload and remove, each answered at once. */
function useCustom(userId: string, stored: BannerFile | null) {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UploadError | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const b = stored === null ? null : await loadBackend().catch(() => null);
      if (alive) setUrl(b === null || stored === null ? null : b.bannerUrl(userId, stored));
    })();
    return () => {
      alive = false;
    };
  }, [userId, stored]);

  async function run(fn: (b: Backend) => Promise<{ ok: true; url: string | null } | { ok: false; error: UploadError }>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const b = await loadBackend();
      const res = b === null ? ({ ok: false, error: 'offline' } as const) : await fn(b);
      if (!res.ok) setError(res.error);
      else setUrl(res.url);
      return res.ok;
    } catch {
      setError('failed');
      return false;
    } finally {
      setBusy(false);
    }
  }

  const upload = (file: File) => run(async (b) => {
    const r = await b.uploadBanner(file);
    return r.ok ? { ok: true, url: r.data.url } : r;
  });
  const remove = () => run(async (b) => {
    const r = await b.removeBanner();
    return r.ok ? { ok: true, url: null } : r;
  });
  return { url, busy, error, upload, remove };
}

export function BannerPicker({
  userId,
  value,
  onPick,
  upload: stored,
  hidden,
}: {
  userId: string;
  value: BannerId | null;
  onPick: (v: BannerId | null) => void;
  /** The player's own image as the account read it (OwnProfile.bannerUpload). */
  upload: BannerFile | null;
  /** The owner has hidden it (OwnProfile.bannerHidden). */
  hidden: boolean;
}): ReactElement {
  const [read, retry] = usePlacements(userId);
  const custom = useCustom(userId, stored);
  const fileRef = useRef<HTMLInputElement>(null);
  const choice = (b: (typeof BANNERS)[number]) => {
    const open = b.kind === 'builtin' || (read.state === 'ok' && bannerAllowed(b.id, read.placements));
    // `locked` only once the placements are known to leave it shut.
    const locked = b.kind === 'unlock' && read.state === 'ok' && !open;
    return <Choice key={b.id} value={b.id} label={bannerName(b.id)} checked={value === b.id} pill={locked ? 'locked' : null} disabled={!open} onPick={onPick} />;
  };

  async function chosen(file: File | undefined): Promise<void> {
    // Cleared, so the same file can be chosen again after an error.
    if (fileRef.current) fileRef.current.value = '';
    if (file === undefined || custom.busy) return;
    if (await custom.upload(file)) onPick(CUSTOM_BANNER);
  }

  async function remove(): Promise<void> {
    if (await custom.remove()) {
      if (value === CUSTOM_BANNER) onPick(null);
    }
  }

  const has = custom.url !== null;
  return (
    <fieldset className="ac-bns" data-testid="banner-picker">
      <legend className="dhead">Banner</legend>
      <div className="ac-bn-grid">
        <Choice value={null} label="None" checked={value === null} onPick={onPick} />
        {BANNERS.filter((b) => b.kind === 'builtin').map(choice)}
      </div>
      {read.state === 'failed' && <Failed onRetry={retry} testId="banner-unlocks-failed" />}
      <div className="ac-bn-grid" data-testid="banner-unlocks">
        {BANNERS.filter((b) => b.kind === 'unlock').map(choice)}
      </div>
      <div className="ac-bn-own" data-testid="banner-own">
        <Choice
          value={CUSTOM_BANNER}
          label={bannerName(CUSTOM_BANNER)}
          checked={value === CUSTOM_BANNER}
          disabled={!has}
          pill={hidden ? 'hidden' : null}
          onPick={onPick}
          art={
            has ? (
              <span className="ac-bn-art ac-bn-img" aria-hidden="true">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={custom.url!} alt="" />
              </span>
            ) : undefined
          }
        />
        <div className="ac-bn-acts">
          {/* The file input is the label's: its text is the control's name. */}
          <label className={custom.busy || hidden ? 'btn ac-file off' : 'btn ac-file'} aria-busy={custom.busy}>
            Upload
            <input
              ref={fileRef}
              type="file"
              className="ac-file-in"
              accept={ACCEPT}
              disabled={custom.busy || hidden}
              data-testid="banner-file"
              onChange={(e) => void chosen(e.target.files?.[0])}
            />
          </label>
          {has && (
            <Button disabled={custom.busy} onClick={() => void remove()}>
              Remove
            </Button>
          )}
          {custom.error !== null && (
            <span className="ac-err" role="alert" data-testid="banner-error">
              {ERROR_TEXT[custom.error]}
            </span>
          )}
        </div>
      </div>
    </fieldset>
  );
}

function Choice({
  value,
  label,
  checked,
  pill = null,
  disabled = false,
  onPick,
  art,
}: {
  value: BannerId | null;
  label: string;
  checked: boolean;
  /** A word on the tile, said after the label: `locked`, `hidden`. */
  pill?: string | null;
  disabled?: boolean;
  onPick: (v: BannerId | null) => void;
  /** The tile's picture, when it is not a drawn banner's. */
  art?: ReactNode;
}): ReactElement {
  const drawn = value === null || value === CUSTOM_BANNER ? null : (value as ArtBannerId);
  const cls = ['opt ac-bn', checked && 'on', disabled && 'off', pill === 'locked' && 'locked'].filter(Boolean).join(' ');
  return (
    <label className={cls} data-testid={`banner-${value ?? 'none'}`}>
      <input type="radio" name="banner" className="ac-bn-in" checked={checked} disabled={disabled} onChange={() => onPick(value)} />
      {art ??
        (drawn === null ? (
          <span className={value === null ? 'ac-bn-art ac-bn-none' : 'ac-bn-art ac-bn-custom'} aria-hidden="true" />
        ) : (
          <Banner id={drawn} className="ac-bn-art" />
        ))}
      <span className="ac-bn-foot">
        <span className="ac-bn-label">
          {label}
          {pill !== null && (
            <>
              {/* Seen as a tag (`Locked`); said as the name's second word, after a space (`Podium locked`, `Custom hidden`). */}
              <span className="ac-bn-lock" aria-hidden="true">
                {pill.charAt(0).toUpperCase() + pill.slice(1)}
              </span>
              <span className="sr-only"> {pill}</span>
            </>
          )}
        </span>
        <span className="opt-check">
          <CheckIcon size={14} />
        </span>
      </span>
    </label>
  );
}
