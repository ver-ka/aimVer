import type { ReactElement } from 'react';

/** A section whose read failed: `failed` and a `retry` that reads that section again. */
export function Failed({ onRetry, testId }: { onRetry: () => void; testId: string }): ReactElement {
  return (
    <div className="pf-failed" data-testid={testId}>
      <span role="alert">failed</span>
      <button type="button" className="mini-btn" onClick={onRetry}>
        retry
      </button>
    </div>
  );
}
