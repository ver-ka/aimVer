'use client';

import { preconnect, prefetchDNS } from 'react-dom';

/** The origin of the Supabase URL; null for none, or one that does not parse. */
export function supabaseOrigin(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * Connection hints in the head of the pages that read Supabase as they open (leaderboards, profiles,
 * runs): its DNS, TCP and TLS are set up while the page's scripts load. The reads are CORS requests
 * without credentials, so that is the connection opened. Nothing without Supabase keys.
 */
export function SupabaseHints(): null {
  const origin = supabaseOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
  if (origin !== null) {
    preconnect(origin, { crossOrigin: 'anonymous' });
    prefetchDNS(origin);
  }
  return null;
}
