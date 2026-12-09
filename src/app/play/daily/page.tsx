import type { Metadata } from 'next';
import { DailyMount } from './DailyMount';

// The daily's play page: static, beside the drills' `[drill]` pages. Today's daily is read in the browser.

export const metadata: Metadata = { title: 'daily · aimVer' };

export default function DailyPlayPage() {
  return <DailyMount />;
}
