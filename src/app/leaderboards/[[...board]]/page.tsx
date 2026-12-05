'use client';

import { Suspense, use } from 'react';
import { BoardsClient } from '../BoardsClient';
import { DASH } from '../../components/dash';

// The leaderboards: /leaderboards/<drill>/<length>?period=week&page=2. Read in the browser (the fake
// backend lives there); the query is read on the client only, inside Suspense.

export default function LeaderboardsPage({ params }: { params: Promise<{ board?: string[] }> }) {
  const { board } = use(params);
  return (
    <main className="page lb" data-testid="boards">
      <Suspense fallback={<span className="lb-dim">{DASH}</span>}>
        <BoardsClient segments={board} />
      </Suspense>
    </main>
  );
}
