import type { Metadata } from 'next';
import { RunClient } from './RunClient';

// A board run at /run/<userId>/<runId>, read-only. The page reads the account in the browser (the
// fake backend lives there); the ids are checked there before any read.

export const metadata: Metadata = { title: 'run · aimver' };

type Props = { params: Promise<{ user: string; id: string }> };

export default async function RunPage({ params }: Props) {
  const { user, id } = await params;
  // Keyed: another run starts from loading, never showing the last one's.
  return <RunClient key={`${user}/${id}`} user={user} id={id} />;
}
