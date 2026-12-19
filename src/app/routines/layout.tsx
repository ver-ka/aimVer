import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: 'routines · aimVer' };

export default function RoutinesLayout({ children }: { children: ReactNode }) {
  return children;
}
