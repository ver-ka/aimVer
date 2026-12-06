import { Suspense } from 'react';
import { BoardsClient } from '../BoardsClient';
import { DASH } from '../../components/dash';
import { prerenderedBoards } from '../logic';

// The leaderboards: /leaderboards/<drill>/<length>?period=week&page=2. Each board's path is prerendered
// (a static file); any other is rendered when asked for, and the page shows not found. Read in the
// browser (the fake backend lives there); the query is read on the client only, inside Suspense.

export function generateStaticParams(): { board: string[] }[] {
  return prerenderedBoards();
}

export default async function LeaderboardsPage({ params }: { params: Promise<{ board?: string[] }> }) {
  const { board } = await params;
  return (
    <main className="page lb" data-testid="boards">
      <Suspense fallback={<span className="lb-dim">{DASH}</span>}>
        <BoardsClient segments={board} />
      </Suspense>
    </main>
  );
}
