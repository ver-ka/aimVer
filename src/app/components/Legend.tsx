import type { ReactElement } from 'react';

/** How an entry's swatch is drawn: the graph's lines (`line`, `raw`, `step`, `dash`), marks (`dot`, `miss`) and range (`band`). */
export type LegendMark = 'line' | 'raw' | 'miss' | 'dot' | 'step' | 'dash' | 'band';

export interface LegendItem {
  name: string;
  mark: LegendMark;
}

/** Each swatch draws its series the way the graph does (colours in ui.css `.lg-*`), in a 22 by 10 box. */
function Swatch({ mark }: { mark: LegendMark }): ReactElement {
  return (
    <svg className="lg-swatch" width={22} height={10} viewBox="0 0 22 10" aria-hidden="true">
      {mark === 'line' && <path d="M1 5h20" className="lg-line" />}
      {mark === 'raw' && <path d="M1 5h20" className="lg-raw" />}
      {mark === 'step' && <path d="M1 8h6V5h6V2h8" className="lg-step" />}
      {mark === 'dot' && <circle cx={11} cy={5} r={2.5} className="lg-dot" />}
      {mark === 'miss' && <path d="M8.5 2.5l5 5m0-5l-5 5" className="lg-miss" />}
      {mark === 'dash' && <path d="M1 5h20" className="lg-dash" />}
      {mark === 'band' && <rect x={1.5} y={1.5} width={19} height={7} rx={2} className="lg-band" />}
    </svg>
  );
}

/**
 * The names of a graph's series, each beside a swatch drawn like it. One list for the run graph,
 * the progress graph and the finder's graph; renders nothing for no items. Styles: `.rv-legend` and `.lg-*` in ui.css.
 */
export function Legend({ items, testId = 'graph-legend' }: { items: readonly LegendItem[]; testId?: string }): ReactElement | null {
  if (items.length === 0) return null;
  return (
    <ul className="rv-legend" data-testid={testId}>
      {items.map((it) => (
        <li key={it.name}>
          <Swatch mark={it.mark} />
          {it.name}
        </li>
      ))}
    </ul>
  );
}
