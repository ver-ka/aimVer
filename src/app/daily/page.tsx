import { Suspense } from 'react';
import { DASH } from '../components/dash';
import { DailyClient } from './DailyClient';

// The daily's board: /daily (today), /daily?day=12&page=2. Static; today's daily, the board and the
// player's row are read in the browser (the fake backend lives there), the query inside Suspense.

export default function DailyPage() {
  return (
    <main className="page dl" data-testid="daily">
      <Suspense fallback={<span className="lb-dim">{DASH}</span>}>
        <DailyClient />
      </Suspense>
    </main>
  );
}
