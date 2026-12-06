import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { SupabaseHints } from '../components/SupabaseHints';

// The leaderboard's title, for every board's path.
export const metadata: Metadata = { title: 'leaderboard · aimVer' };

export default function LeaderboardsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SupabaseHints />
      {children}
    </>
  );
}
