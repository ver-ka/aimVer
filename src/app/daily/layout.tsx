import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { SupabaseHints } from '../components/SupabaseHints';

// The daily's title; its reads go to Supabase as it opens, as the leaderboards' do.
export const metadata: Metadata = { title: 'daily · aimVer' };

export default function DailyLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SupabaseHints />
      {children}
    </>
  );
}
