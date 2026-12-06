'use client';

import { useEffect, useRef, useState, type ReactElement } from 'react';
import { COPIED_MS, shareRun } from './share';

/** `share`: the run's link to the system sheet, or copied, the label then `copied` for COPIED_MS. Styles: `.rv-share` in ui.css. */
export function ShareButton({ url }: { url: string }): ReactElement {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
  }, []);

  const onClick = () => {
    void shareRun(url, navigator).then((done) => {
      // A copy that lands after the view has gone changes nothing.
      if (done !== 'copied' || !alive.current) return;
      if (timer.current !== null) clearTimeout(timer.current);
      setCopied(true);
      timer.current = setTimeout(() => {
        timer.current = null;
        setCopied(false);
      }, COPIED_MS);
    });
  };

  return (
    <button type="button" className="rv-share" data-testid="result-share" aria-live="polite" onClick={onClick}>
      {copied ? 'copied' : 'share'}
    </button>
  );
}
