'use client';

import dynamic from 'next/dynamic';
import { use } from 'react';
import { isDrill } from '../../../game/setup';

// The arena needs WebGL, pointer lock and browser storage: render it on the client only.
const PlayClient = dynamic(() => import('./PlayClient'), { ssr: false });

export default function PlayPage({ params }: { params: Promise<{ drill: string }> }) {
  const { drill } = use(params);
  if (!isDrill(drill)) {
    return <main style={{ padding: 20, color: 'var(--dim)' }}>not found</main>;
  }
  return <PlayClient drill={drill} />;
}
