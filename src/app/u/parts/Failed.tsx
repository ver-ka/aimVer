import type { ReactElement } from 'react';

/** A section whose read failed: `failed` and a `retry` that reads that section again. */
export function Failed({ onRetry, testId }: { onRetry: () => void; testId: string }): ReactElement {
  return (
    <div className="pf-failed" data-testid={testId}>
      <span>failed</span>
      <button type="button" className="pf-copy" onClick={onRetry}>
        retry
      </button>
    </div>
  );
}
