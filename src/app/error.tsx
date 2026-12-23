'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { NoWebGLError } from '../render/noWebgl';
import { Button } from './components/Button';

// Any page that throws, in the site's own look instead of the browser's blank one. A browser with no
// WebGL (the play pages, the finder, the turn check) is told what to switch on.

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  const noWebgl = error instanceof NoWebGLError;
  return (
    <main className="page lost" data-testid="error-page">
      <h1 className="state">{noWebgl ? '3d graphics unavailable' : 'something went wrong'}</h1>
      {noWebgl && <p className="lost-note">turn on graphics acceleration in the browser settings</p>}
      <Button onClick={retry}>retry</Button>
      <nav className="lost-links">
        <Link href="/">home</Link>
        {noWebgl && <Link href="/settings">settings</Link>}
      </nav>
    </main>
  );
}
