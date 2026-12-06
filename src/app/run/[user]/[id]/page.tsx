import type { Metadata } from 'next';
import { RunClient } from './RunClient';
import { SupabaseHints } from '../../../components/SupabaseHints';

// A board run at /run/<userId>/<runId>, read-only. The page reads the account in the browser (the
// fake backend lives there); the ids are checked there before any read. Its share card is the server's
// (opengraph-image.tsx and its twitter twin), shown large on X.

export const metadata: Metadata = { title: 'run · aimVer', twitter: { card: 'summary_large_image' } };

type Props = { params: Promise<{ user: string; id: string }> };

export default async function RunPage({ params }: Props) {
  const { user, id } = await params;
  // Keyed: another run starts from loading, never showing the last one's.
  return (
    <>
      <SupabaseHints />
      <RunClient key={`${user}/${id}`} user={user} id={id} />
    </>
  );
}
