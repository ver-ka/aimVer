'use client';

import { useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { heatmapMonths, type HeatCell, type Part } from '../logic';
import { Failed } from './Failed';
import { DASH } from '../../components/dash';

/**
 * Runs per Eastern day over the last 52 weeks, a column per week (Monday on top), five shades. Hovering
 * a day shows its date and runs in the corner where the year's total sits. A failed read says so.
 */
export function Heatmap({ part, onRetry }: { part: Part<HeatCell[]>; onRetry: () => void }): ReactElement {
  const [on, setOn] = useState<HeatCell | null>(null);
  const cells = part.state === 'ok' ? part.data : null;
  const total = cells?.reduce((t, c) => t + c.runs, 0) ?? 0;
  return (
    <section className="pf-activity" data-testid="profile-activity">
      <div className="pf-hrow">
        <h2 className="pf-h">activity</h2>
        {cells && (
          <span className="pf-readout" data-testid="heatmap-readout">
            {on === null ? (
              <>
                <b>{total}</b> runs
              </>
            ) : (
              <>
                {on.day} <b>{on.runs}</b> {on.runs === 1 ? 'run' : 'runs'}
              </>
            )}
          </span>
        )}
      </div>
      {part.state === 'loading' && <span className="pf-dim">{DASH}</span>}
      {part.state === 'failed' && <Failed onRetry={onRetry} testId="activity-failed" />}
      {cells && <Year cells={cells} total={total} onShow={setOn} />}
    </section>
  );
}

function Year({ cells, total, onShow }: { cells: readonly HeatCell[]; total: number; onShow: (c: HeatCell | null) => void }): ReactElement {
  const months = heatmapMonths(cells);
  const box = useRef<HTMLDivElement>(null);
  // On a narrow screen the year scrolls sideways inside its box: open on the latest weeks, and go
  // back to them when the box changes width.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const toEnd = () => {
      el.scrollLeft = el.scrollWidth;
    };
    toEnd();
    const ro = new ResizeObserver(toEnd);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <>
      {/* Focusable, so a keyboard can scroll it where it overflows. */}
      <div className="pf-heat" ref={box} tabIndex={0} role="region" aria-label="activity this year">
        <div className="pf-heatin">
          <div className="pf-months" aria-hidden="true">
            {months.map((m) => (
              <span key={m.col} style={{ gridColumn: m.col + 1 }}>
                {m.label}
              </span>
            ))}
          </div>
          <div className="pf-days" role="img" aria-label={`activity ${total} runs`} onPointerLeave={() => onShow(null)}>
            {cells.map((c) => (
              <span
                key={c.day}
                className={`pf-d pf-l${c.level}`}
                data-testid="heatmap-day"
                style={{ gridColumn: c.col + 1, gridRow: c.row + 1 }}
                onPointerEnter={() => onShow(c)}
              />
            ))}
          </div>
        </div>
      </div>
      <div className="pf-legend" aria-hidden="true">
        <span>less</span>
        {[0, 1, 2, 3, 4].map((l) => (
          <span key={l} className={`pf-d pf-l${l}`} />
        ))}
        <span>more</span>
      </div>
    </>
  );
}
