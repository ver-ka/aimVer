import type { Metadata } from 'next';
import { SeasonsClient } from '../SeasonsClient';

// /leaderboards/seasons: each finished month's top 3 of every board. A static segment, so it wins over
// the leaderboards' optional catch-all. Read in the browser (the fake backend lives there).

export const metadata: Metadata = { title: 'past seasons · aimVer' };

export default function SeasonsPage() {
  return (
    <main className="page lb" data-testid="seasons">
      <SeasonsClient />
    </main>
  );
}
