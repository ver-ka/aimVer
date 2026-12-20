'use client';

import { useEffect, useMemo, useState } from 'react';
import { formatRating, runLengthMs } from '../../game/setup';
import { DRILL_IDS, type DrillId } from '../../sim';
import { listPlaylists, listRuns } from '../../store';
import { onLocal } from '../../sync/hooks';
import { getSettings } from '../components/useSettings';
import { scoreParts } from '../play/result/stats';
import {
  PAGE_ROWS,
  averageOfLast,
  bestsTable,
  buildModel,
  compactScore,
  defaultSelection,
  keyOf,
  lengthOptionLabel,
  lengthOptions,
  timeLabel,
  type HistoryModel,
  historyTabLabel,
  type Tab,
} from './logic';
import { ProgressGraph } from './ProgressGraph';
import { Recent, type AnalysisCache } from './Recent';
import { DASH } from '../components/dash';
import { drillName } from '../copy';

// The history page, on this device: bests, a progress graph per drill and length (or preset), totals
// and the recent runs, each opening its result view again. One read of each store on mount; a run's
// log only when its row opens. Styles: `.hs-*` in ui.css.

const TABS: readonly Tab[] = [...DRILL_IDS, 'playlists', 'routines'];

const GRAPH_LABEL: Record<DrillId, string> = { gridshot: 'score', flicks: 'bits/s', precision: 'score', tracking: 'on target %', clusters: 'score', switchtrack: 'kills', switchflick: 'kills' };

const seconds = (ms: number) => String(Number((ms / 1000).toFixed(1)));

interface Selection {
  tab: Tab;
  ms: number;
  /** The preset hash on the playlists tab; null for none. */
  hash: string | null;
}

/** A label over a big number with its unit. */
function Big(props: { label: string; figure: string; unit?: string; testId: string; main?: boolean }) {
  return (
    <div className={props.main ? 'hs-big hs-main' : 'hs-big'}>
      <span className="rv-label">{props.label}</span>
      <b data-testid={props.testId}>
        {props.figure}
        {props.unit && <span className="rv-unit">{props.unit}</span>}
      </b>
    </div>
  );
}

export default function HistoryPage() {
  const [model, setModel] = useState<HistoryModel | null>(null);
  const [sel, setSel] = useState<Selection | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE_ROWS);
  const [cache] = useState<AnalysisCache>(() => new Map());

  // Read on mount, and again when the sync engine has pulled rows in; the selection stays.
  useEffect(() => {
    let alive = true;
    const load = () =>
      void Promise.all([listRuns(), listPlaylists()]).then(([runs, playlists]) => {
        if (!alive) return;
        const m = buildModel(runs, playlists);
        setModel(m);
        setSel((cur) => {
          if (cur) return cur;
          const d = defaultSelection(m, getSettings().durationMs);
          return { tab: d.tab, ms: d.ms, hash: m.groups[0]?.hash ?? null };
        });
      });
    load();
    const off = onLocal((c) => {
      if (c.kind === 'pulled') load();
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  useEffect(() => {
    if (open === null) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const empty = useMemo(() => buildModel([], []), []);
  const m = model ?? empty;
  const s = sel ?? { tab: 'gridshot', ms: 30000, hash: null };
  const table = useMemo(() => bestsTable(m), [m]);

  let values: readonly number[] = [];
  let label = 'total';
  let fmt: (v: number) => { figure: string; unit: string } = (v) => ({ figure: formatRating(v), unit: '' });
  const presetTab = s.tab === 'playlists' || s.tab === 'routines';
  const tabGroups = s.tab === 'routines' ? m.routineGroups : m.groups;
  if (s.tab === 'playlists' || s.tab === 'routines') {
    values = tabGroups.find((g) => g.hash === s.hash)?.series.values ?? [];
  } else {
    const drill = s.tab;
    values = m.byKey.get(keyOf(drill, s.ms))?.values ?? [];
    label = GRAPH_LABEL[drill];
    fmt = (v) => scoreParts(drill, v);
  }
  const best = values.length > 0 ? fmt(values.reduce((a, b) => (b > a ? b : a))) : null;
  const avg = averageOfLast(values);
  const avgText = avg === null ? null : fmt(avg);

  const select = (next: Partial<Selection>) => setSel({ ...s, ...next });

  return (
    <main className="page hs" data-testid="history">
      <header className="hs-head">
        <div className="tabs hs-tabs" role="tablist">
          {TABS.filter((t) => t !== 'routines' || m.routineGroups.length > 0).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={s.tab === t}
              className={s.tab === t ? 'on' : undefined}
              onClick={() => {
                if (t === 'playlists' || t === 'routines') {
                  const gs = t === 'routines' ? m.routineGroups : m.groups;
                  select({ tab: t, hash: gs.some((g) => g.hash === s.hash) ? s.hash : (gs[0]?.hash ?? null) });
                } else if (lengthOptions(m, t).includes(s.ms)) select({ tab: t });
                else select({ tab: t, ms: runLengthMs(t, getSettings().durationMs) });
              }}
            >
              {historyTabLabel(t)}
            </button>
          ))}
        </div>
        <div className="hs-totals">
          <span>
            <span className="hs-dim">runs</span> <b data-testid="hist-runs">{model ? m.runCount : DASH}</b>
          </span>
          <span>
            <span className="hs-dim">time</span> <b data-testid="hist-time">{model ? timeLabel(m.playedMs) : DASH}</b>
          </span>
        </div>
      </header>

      <div className="seg hs-bar" role="group" aria-label={presetTab ? 'preset' : 'length'} data-testid="hist-options">
        {presetTab
          ? tabGroups.map((g) => (
              <button key={g.hash} type="button" className={g.hash === s.hash ? 'on' : undefined} aria-pressed={g.hash === s.hash} onClick={() => select({ hash: g.hash })}>
                <span {...(g.player ? { 'data-player': '' } : {})}>{g.name}</span>
              </button>
            ))
          : lengthOptions(m, s.tab as DrillId).map((ms) => (
              <button key={ms} type="button" className={ms === s.ms ? 'on' : undefined} aria-pressed={ms === s.ms} onClick={() => select({ ms })}>
                {lengthOptionLabel(s.tab as DrillId, ms)}
              </button>
            ))}
        {presetTab &&
          tabGroups.length === 0 &&
          (model ? (
            <span className="hs-nopreset state-empty" data-testid="hist-nopreset">
              no presets
            </span>
          ) : (
            <span className="hs-dim hs-nopreset">{DASH}</span>
          ))}
      </div>

      <div className="hs-top">
        <div className="hs-nums">
          <Big label="best" figure={best?.figure ?? DASH} unit={best?.unit} testId="hist-best" main />
          <Big label="average of 10" figure={avgText?.figure ?? DASH} unit={avgText?.unit} testId="hist-avg" />
          <Big label="runs" figure={String(values.length)} testId="hist-count" />
        </div>
        <ProgressGraph values={values} label={label} minSpan={presetTab || s.tab === 'tracking' ? 10 : 0} />
      </div>

      <table className="hs-bests" data-testid="hist-bests">
        <thead>
          <tr>
            <th className="hs-label">bests</th>
            {table.lengths.map((ms) => (
              <th key={ms} className="hs-label">
                {seconds(ms)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((r) => (
            <tr key={r.drill}>
              <th className="hs-bestdrill">{drillName(r.drill)}</th>
              {r.cells.map((v, i) => {
                const ms = table.lengths[i];
                const on = s.tab === r.drill && s.ms === ms;
                return (
                  <td key={ms}>
                    <button
                      type="button"
                      className={on ? 'hs-cell on' : 'hs-cell'}
                      aria-pressed={on}
                      data-testid={`hist-best-${r.drill}-${ms}`}
                      onClick={() => select({ tab: r.drill, ms })}
                    >
                      {v === null ? DASH : compactScore(r.drill, v)}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        {/* Clusters is played to a count, not for seconds: its best sits under its own heading. */}
        <tbody className="hs-fixed">
          <tr>
            <th />
            <th className="hs-label">{lengthOptionLabel('clusters', table.clusters.ms)}</th>
            {table.lengths.slice(1).map((ms) => (
              <th key={ms} />
            ))}
          </tr>
          <tr>
            <th className="hs-bestdrill">{drillName('clusters')}</th>
            <td>
              <button
                type="button"
                className={s.tab === 'clusters' && s.ms === table.clusters.ms ? 'hs-cell on' : 'hs-cell'}
                aria-pressed={s.tab === 'clusters' && s.ms === table.clusters.ms}
                data-testid={`hist-best-clusters-${table.clusters.ms}`}
                onClick={() => select({ tab: 'clusters', ms: table.clusters.ms })}
              >
                {table.clusters.best === null ? DASH : compactScore('clusters', table.clusters.best)}
              </button>
            </td>
            {table.lengths.slice(1).map((ms) => (
              <td key={ms} />
            ))}
          </tr>
        </tbody>
      </table>

      <Recent
        model={m}
        loaded={model !== null}
        shown={shown}
        open={open}
        cache={cache}
        onToggle={(id) => setOpen((cur) => (cur === id ? null : id))}
        onMore={() => setShown((n) => n + PAGE_ROWS)}
      />
    </main>
  );
}
