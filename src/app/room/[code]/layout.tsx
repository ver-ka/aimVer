import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { SupabaseHints } from '../../components/SupabaseHints';

// A room's title; its reads go to Supabase as it opens, as the daily's do.
export const metadata: Metadata = { title: 'room · aimVer' };

export default function RoomLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SupabaseHints />
      {children}
    </>
  );
}
