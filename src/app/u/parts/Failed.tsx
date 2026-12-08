import type { ReactElement } from 'react';
import { Button } from '../../components/Button';

/** A section whose read failed: `failed` and a `retry` that reads that section again. */
export function Failed({ onRetry, testId }: { onRetry: () => void; testId: string }): ReactElement {
  return (
    <div className="pf-failed" data-testid={testId}>
      <span role="alert">failed</span>
      <Button onClick={onRetry}>retry</Button>
    </div>
  );
}
