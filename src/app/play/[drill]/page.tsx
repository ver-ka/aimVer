import { notFound } from 'next/navigation';
import { isDrill } from '../../../game/setup';
import { DRILL_IDS } from '../../../sim';
import { PlayMount } from './PlayMount';

// Each drill's page is prerendered, so it is served as a static file; any other drill is not found.

export const dynamicParams = false;

export function generateStaticParams(): { drill: string }[] {
  return DRILL_IDS.map((drill) => ({ drill }));
}

export default async function PlayPage({ params }: { params: Promise<{ drill: string }> }) {
  const { drill } = await params;
  if (!isDrill(drill)) notFound();
  return <PlayMount drill={drill} />;
}
