'use client';

import Link from 'next/link';
import type { ReactElement } from 'react';
import { HOW_IT_WORKS, NO_POOLED_SESSIONS, type FinderDashboardView, type SessionRowView } from '../../finder';
import { Button } from '../components/Button';
import { DASH } from '../components/dash';
import { CheckIcon } from '../components/icons';
import { convertHref } from '../convert/logic';
import { EstimateGraph } from './EstimateGraph';
import { Range, Reset, boundNumber } from './views';

// The finder's dashboard: the rolling estimate of the current setup and the settings beside it, one
// `next session` (the page's one primary button), the graph over sessions and the session history.
// Short plain lowercase phrases and numbers; an explanation is a one-line hint (`data-hint`).
// Styles: `.fd-*` in ui.css.

/** The value word's colour, as the result screen has it. */
const WORD_CLASS = { keep: 'fd-pick-keep', try: 'fd-pick-nearest', 'slower than': 'fd-pick-edge', 'faster than': 'fd-pick-edge' } as const;

function Row({ r }: { r: SessionRowView }) {
  return (
    <li className={r.pooled ? 'fd-row' : 'fd-row fd-row-other'} data-testid="finder-session" data-pooled={String(r.pooled)}>
      <span className="fd-rn">{r.n}</span>
      <span className="fd-rdate">{r.at}</span>
      <span className="fd-rsetup">{r.setup}</span>
      <span className="fd-rstate">{r.text ?? DASH}</span>
      <span className="fd-rvalue">{r.value ?? DASH}</span>
      <span className="fd-rraw">{r.rawOff ? 'raw off' : ''}</span>
    </li>
  );
}

export function FinderDashboard(p: { view: FinderDashboardView | null; ready: boolean; onStart(): void; onUse(): void; onReset(): void }): ReactElement {
  const v = p.view;
  const e = v?.estimate ?? null;
  // No session at all yet: how the test works, in place of the empty estimate.
  const fresh = v !== null && v.rows.length === 0;
  // An edge offers its tested end (`try 52.0`); with no value (no valid current cm/360) the end shows after its word (`slower than 52.0`).
  const word = e?.words.valueWord ?? null;
  const big = e ? (e.value ?? (e.state === 'edge' && e.range ? boundNumber(e.range) : null)) : null;
  // From the settings alone (dashboardView), so it follows a cm/360 changed anywhere, `use` included.
  const inUse = e !== null && e.inUse;
  return (
    <main className="page fd" data-testid="finder-start">
      <section className="fd-top">
        {fresh ? (
          <ol className="fd-how" data-testid="finder-how">
            {HOW_IT_WORKS.map((t, i) => (
              <li key={t}>
                <span className="fd-hown">{i + 1}</span>
                <span data-hint={t}>{t}</span>
              </li>
            ))}
          </ol>
        ) : (
          <div className="fd-est">
            {e && (
              <span className="rv-label" data-testid="finder-state">
                {e.words.headline}
              </span>
            )}
            <div className="fd-estline">
              <b className="fd-big" data-testid="finder-estimate">
                {word && <span className={`fd-pick ${WORD_CLASS[word]}`}>{word} </span>}
                {big === null ? DASH : big}
                {big !== null && <span className="rv-unit"> cm/360</span>}
              </b>
              {/* sessions are listed but none pooled at this setup (the settings' dpi and game): say why there is no result */}
              {v && !e && (
                <span className="rv-label" data-testid="finder-nopooled" data-hint={NO_POOLED_SESSIONS}>
                  {NO_POOLED_SESSIONS}
                </span>
              )}
            </div>
            {e && e.words.progress && (
              <span className="rv-label fd-prog" data-testid="finder-progress" data-hint={e.words.progress}>
                {e.words.progress}
              </span>
            )}
            {e && (e.state !== 'edge' || e.inGame || e.rawOff) && (
              <div className="fd-estmeta">
                {e.state !== 'edge' && e.range && (
                  <span className="fd-ci">
                    <span className="fd-pct">likely range</span>
                    <Range r={e.range} testId="finder-range" />
                  </span>
                )}
                {e.inGame && (e.inGame.value !== null || e.inGame.bound) && (
                  <span className="fd-ig" data-testid="finder-ingame">
                    <span>{e.inGame.game}</span>
                    <span className="fd-sens">
                      {e.inGame.value ?? (
                        <>
                          {word} {boundNumber(e.inGame.bound!)}
                        </>
                      )}
                    </span>
                    {e.inGame.unit && <span className="fd-pct">{e.inGame.unit}</span>}
                  </span>
                )}
                {e.rawOff && (
                  <span className="fd-raw fd-warn" data-testid="finder-rawoff">
                    raw off
                  </span>
                )}
              </div>
            )}
            {e && e.useCm360 !== null && (
              <Button className={inUse ? 'fd-use fd-used' : 'fd-use'} icon={inUse ? <CheckIcon size={14} /> : undefined} data-testid="finder-use" disabled={inUse} onClick={p.onUse}>
                {inUse ? 'in use' : 'use this sens'}
              </Button>
            )}
          </div>
        )}
        <div className="fd-side-stats">
          <div className="fd-yours" data-testid="finder-yours">
            <span className="rv-label">your sens</span>
            <b className="fd-stat-v">
              <span data-testid="finder-cm360">{v ? v.yours.cm360 : DASH}</span>
              <span className="rv-unit"> cm/360</span>
            </b>
            <span className="fd-game">
              <span data-testid="finder-game">{v ? v.yours.game : DASH}</span>
              {v?.yours.inGame && (
                <span className="fd-sens" data-testid="finder-game-sens">
                  {v.yours.inGame}
                </span>
              )}
              {v?.yours.inGame && v.yours.gameId && (
                <Link className="fd-convert" data-testid="finder-convert" href={convertHref({ game: v.yours.gameId, sens: v.yours.inGame, dpi: String(v.yours.dpi) })}>
                  convert
                </Link>
              )}
            </span>
            {v?.yours.raw && (
              <span className={v.yours.raw === 'raw off' ? 'fd-raw fd-warn' : 'fd-raw'} data-testid="finder-raw">
                {v.yours.raw}
              </span>
            )}
          </div>
          <div className="fd-pooled">
            <span className="rv-label">sessions</span>
            <b className="fd-stat-v" data-testid="finder-sessions">
              {v ? v.sessions : DASH}
            </b>
          </div>
        </div>
      </section>
      <div className="fd-ctl">
        <Button kind="primary" className="fd-go" data-testid="finder-go" disabled={!p.ready || !v} onClick={p.onStart}>
          {fresh ? 'start session' : 'next session'}
        </Button>
      </div>
      {/* The settings' cm/360 as they show it, to 0.1: the dashed line. */}
      {v && <EstimateGraph points={v.points} current={Number(v.yours.cm360)} />}
      {v && v.rows.length > 0 && (
        <section className="fd-hist" data-testid="finder-history">
          <div className="fd-row fd-rowhead">
            <span className="fd-rhist">history</span>
            <span className="fd-rsetup">setup</span>
            <span className="fd-rstate">result</span>
            <span className="fd-rvalue">cm/360</span>
          </div>
          <ol className="fd-rows">
            {v.rows.map((r) => (
              <Row key={r.id} r={r} />
            ))}
          </ol>
        </section>
      )}
      {v && v.rows.length > 0 && (
        <div className="fd-foot">
          <Reset onReset={p.onReset} />
        </div>
      )}
    </main>
  );
}
