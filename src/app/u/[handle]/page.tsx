import type { Metadata } from 'next';
import { permanentRedirect } from 'next/navigation';
import { HANDLE_RE, normaliseHandle } from '../../../account/handle';
import { cachedOgData } from '../../../server/og';
import { profileMetadata } from '../og';
import { SupabaseHints } from '../../components/SupabaseHints';
import { ProfileClient } from './ProfileClient';

// A player's public profile at /u/<handle>. The page reads the account in the browser (the fake
// backend lives there); the server sets the metadata and the share card (opengraph-image.tsx), and
// hands the profile and bests it read for them (cachedOgData, the same answer) to the page, so a
// shared link paints its head and bests before any read of the browser's.

type Props = { params: Promise<{ handle: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  // Only a shown player's handle reaches the tags: anything else is not found, and never echoed.
  return profileMetadata((await params).handle, cachedOgData);
}

export default async function ProfilePage({ params }: Props) {
  const { handle } = await params;
  // One URL per player: a well-formed handle in another case (or with spaces around it) moves to its own.
  const canonical = normaliseHandle(handle);
  if (HANDLE_RE.test(canonical) && canonical !== handle) permanentRedirect(`/u/${canonical}`);
  // Read for the metadata already (cached a minute): never waited on past a failure, which leaves the page to read.
  const og = HANDLE_RE.test(canonical) ? await cachedOgData(canonical).catch(() => null) : null;
  // Keyed: another player's page starts from loading, never showing the last one's.
  return (
    <>
      <SupabaseHints />
      <ProfileClient key={handle} handle={handle} initial={og?.initial ?? null} />
    </>
  );
}
