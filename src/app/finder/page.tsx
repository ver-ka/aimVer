'use client';

import dynamic from 'next/dynamic';

// The arena needs WebGL, pointer lock and browser storage: render it on the client only.
const FinderClient = dynamic(() => import('./FinderClient'), { ssr: false });

export default function FinderPage() {
  return <FinderClient />;
}
