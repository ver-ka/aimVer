'use client';

import { useEffect } from 'react';

// The root layout itself threw: this page stands in for it, so it brings its own html, body and styles.

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <html lang="en" style={{ colorScheme: 'light dark' }}>
      <body style={{ minHeight: '100vh', margin: 0, display: 'grid', placeContent: 'center', justifyItems: 'center', gap: 20, fontFamily: 'ui-monospace, monospace' }}>
        <title>aimVer</title>
        <h1 style={{ margin: 0, fontSize: 18, fontWeight: 500 }}>something went wrong</h1>
        <button type="button" onClick={retry} style={{ font: 'inherit', padding: '8px 16px' }}>
          retry
        </button>
      </body>
    </html>
  );
}
