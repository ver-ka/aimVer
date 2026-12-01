'use client';

import dynamic from 'next/dynamic';
import { use } from 'react';

// The arena needs WebGL, pointer lock and browser storage (presets live there): render it on the client only.
const CustomPlayClient = dynamic(() => import('./CustomPlayClient'), { ssr: false });

export default function CustomPlayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <CustomPlayClient id={id} />;
}
