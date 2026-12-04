import type { Metadata } from 'next';
import { HANDLE_RE, normaliseHandle } from '../../../account/handle';
import { loadOgData } from '../../../server/og';
import { ProfileClient } from './ProfileClient';

// A player's public profile at /u/<handle>. The page reads the account in the browser (the fake
// backend lives there); the server sets only the metadata and the share card (opengraph-image.tsx).

type Props = { params: Promise<{ handle: string }> };

const NOT_FOUND: Metadata = { title: 'not found · aimver' };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  // Only a shown player's handle reaches the tags: anything else is not found, and never echoed.
  const handle = normaliseHandle((await params).handle);
  if (!HANDLE_RE.test(handle)) return NOT_FOUND;
  const data = await loadOgData(handle);
  if (data === null) return NOT_FOUND;
  const title = `${data.handle} · aimver`;
  return {
    title,
    openGraph: { title, type: 'profile', url: `/u/${data.handle}` },
    twitter: { card: 'summary_large_image' },
  };
}

export default async function ProfilePage({ params }: Props) {
  const { handle } = await params;
  // Keyed: another player's page starts from loading, never showing the last one's.
  return <ProfileClient key={handle} handle={handle} />;
}
