'use client';

import { useState, type ReactElement } from 'react';
import { avatarTint } from '../../account/profile';

/**
 * The image to load for an avatar drawn `size` px wide: Discord's at the smallest size it serves (a
 * power of two, 16 to 4096) that is sharp at twice that, not the full picture; any other as it is.
 */
export function avatarSrc(url: string, size: number): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (u.hostname !== 'cdn.discordapp.com') return url;
  u.searchParams.set('size', String(Math.min(4096, Math.max(16, 2 ** Math.ceil(Math.log2(size * 2))))));
  return u.toString();
}

/**
 * A player's avatar: the provider's image, or (with none, or when it fails to load) the handle's
 * first character on a disc of the handle's tint. Decorative: the handle always sits beside it.
 * Loaded lazily: a board's rows out of view load none.
 */
export function Avatar({ handle, url, size }: { handle: string; url: string | null; size: number }): ReactElement {
  const [broken, setBroken] = useState<string | null>(null);
  if (url !== null && url !== broken) {
    return (
      // Remote hosts are not configured for next/image; the provider must not learn the page (no referrer).
      // eslint-disable-next-line @next/next/no-img-element
      <img className="av" src={avatarSrc(url, size)} alt="" width={size} height={size} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(url)} />
    );
  }
  return (
    <span className="av" aria-hidden="true" style={{ width: size, height: size, fontSize: Math.round(size * 0.5), background: avatarTint(handle) }}>
      {Array.from(handle)[0] ?? ''}
    </span>
  );
}
