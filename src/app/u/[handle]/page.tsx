import type { Metadata } from 'next';
import { HANDLE_RE, normaliseHandle } from '../../../account/handle';
import { ProfileClient } from './ProfileClient';

// A player's public profile at /u/<handle>. The page reads the account in the browser (the fake
// backend lives there); the server sets only the metadata (Task 19 adds the share image).

type Props = { params: Promise<{ handle: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  // Only a well-formed handle reaches the title: anything else is no player, and never echoed.
  const handle = normaliseHandle((await params).handle);
  return { title: HANDLE_RE.test(handle) ? `${handle} · aimver` : 'aimver' };
}

export default async function ProfilePage({ params }: Props) {
  const { handle } = await params;
  // Keyed: another player's page starts from loading, never showing the last one's.
  return <ProfileClient key={handle} handle={handle} />;
}
