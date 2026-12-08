import type { ReactElement } from 'react';
import { Button } from '../../components/Button';

/** A section whose read failed: `Failed` and a `Retry` that reads that section again. */
export function Failed({ onRetry, testId }: { onRetry: () => void; testId: string }): ReactElement {
  return (
    <div className="pf-failed" data-testid={testId}>
      <span role="alert">Failed</span>
      <Button onClick={onRetry}>Retry</Button>
    </div>
  );
}
