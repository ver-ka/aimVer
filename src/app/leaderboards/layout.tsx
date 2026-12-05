import type { Metadata } from 'next';
import type { ReactNode } from 'react';

// The leaderboard page is a client page: its title is set here.
export const metadata: Metadata = { title: 'leaderboard · aimVer' };

export default function LeaderboardsLayout({ children }: { children: ReactNode }) {
  return children;
}
