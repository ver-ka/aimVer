import type { Metadata } from 'next';
import Link from 'next/link';

// Any address no page answers, and any page that calls notFound(): the same state as a missing
// profile, run or board (labels only).

export const metadata: Metadata = { title: 'not found · aimVer' };

export default function NotFound() {
  return (
    <main className="page lost" data-testid="not-found">
      <h1 className="state">not found</h1>
      <nav className="lost-links">
        <Link href="/">home</Link>
        <Link href="/leaderboards">leaderboard</Link>
      </nav>
    </main>
  );
}
