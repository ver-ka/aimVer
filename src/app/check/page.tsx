'use client';

import dynamic from 'next/dynamic';

// The arena needs WebGL and pointer lock: render it on the client only.
const CheckClient = dynamic(() => import('./CheckClient'), { ssr: false });

export default function CheckPage() {
  return <CheckClient />;
}
