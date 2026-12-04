'use client';

import { useState, type ReactElement } from 'react';
import { avatarTint } from '../../account/profile';

/**
 * A player's avatar: the provider's image, or (with none, or when it fails to load) the handle's
 * first character on a disc of the handle's tint. Decorative: the handle always sits beside it.
 */
export function Avatar({ handle, url, size }: { handle: string; url: string | null; size: number }): ReactElement {
  const [broken, setBroken] = useState<string | null>(null);
  if (url !== null && url !== broken) {
    return (
      // Remote hosts are not configured for next/image; the provider must not learn the page (no referrer).
      // eslint-disable-next-line @next/next/no-img-element
      <img className="av" src={url} alt="" width={size} height={size} referrerPolicy="no-referrer" onError={() => setBroken(url)} />
    );
  }
  return (
    <span className="av" aria-hidden="true" style={{ width: size, height: size, fontSize: Math.round(size * 0.5), background: avatarTint(handle) }}>
      {Array.from(handle)[0] ?? ''}
    </span>
  );
}
