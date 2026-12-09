'use client';

import { useEffect, useState } from 'react';
import { TWIST_NAME, twistsFor, type TwistId } from '../../daily/twists';
import { formatScore } from '../../game/setup';
import { CLUSTERS_CAP_MS, DEFAULT_PARAMS, DRILL_IDS, type DrillId } from '../../sim';
import { bestKey, bestsOf, listRuns } from '../../store';
import { onLocal } from '../../sync/hooks';
import { ButtonLink } from '../components/Button';
import { PlayIcon } from '../components/icons';
import { useSettings } from '../components/useSettings';
import { drillName } from '../copy';
import { FUNBOX_LENGTHS, funboxHref, savePick, twistNote, type FunboxPick } from '../play/funbox';
import { useStoredPick } from './usePick';

// The funbox picker: a drill, a length and one twist, then play. Each twist is a row with its name and
// a line on what it does, and the device's best with it at the chosen drill and length. The pick is
// remembered for next time and for the home card. Funbox runs are practice: never on a board.

/** A pick in the making: the length is kept apart from the drill, so clusters (always its cap) does not lose it. */
interface Choice {
  drill: DrillId;
  len: number;
  twist: TwistId;
}

const pickOf = (c: Choice): FunboxPick => ({ drill: c.drill, durationMs: c.drill === 'clusters' ? CLUSTERS_CAP_MS : c.len, twist: c.twist });

export function FunboxClient() {
  const settings = useSettings();
  const stored = useStoredPick();
  const [chosen, setChosen] = useState<Choice | null>(null);
  /** The device's funbox bests by bestKey; null until read. */
  const [bests, setBests] = useState<Map<string, number> | null>(null);
  const [reads, setReads] = useState(0);

  useEffect(() => onLocal((c) => (c.kind === 'pulled' || c.kind === 'run') && setReads((n) => n + 1)), []);
  useEffect(() => {
    let alive = true;
    listRuns()
      .then((runs) => alive && setBests(bestsOf(runs)))
      .catch(() => undefined); // the rows keep their dashes
    return () => {
      alive = false;
    };
  }, [reads]);

  const fallbackLen = settings && FUNBOX_LENGTHS.includes(settings.durationMs) ? settings.durationMs : 30000;
  const choice: Choice = chosen ?? (stored ? { drill: stored.drill, len: stored.drill === 'clusters' ? fallbackLen : stored.durationMs, twist: stored.twist } : { drill: 'gridshot', len: fallbackLen, twist: twistsFor('gridshot')[0] });
  const pick = pickOf(choice);
  // The remembered pick and the settings' length are read once the page has hydrated: until then the
  // controls hold their place unseen, so the defaults never flash before the pick.
  const ready = chosen !== null || (stored !== undefined && settings !== null);
  const twists = twistsFor(choice.drill);

  const choose = (next: Choice) => {
    setChosen(next);
    savePick(pickOf(next));
  };
  // A drill that does not take the chosen twist starts from its first.
  const chooseDrill = (drill: DrillId) => choose({ ...choice, drill, twist: twistsFor(drill).includes(choice.twist) ? choice.twist : twistsFor(drill)[0] });

  return (
    <main className="page fb" data-testid="funbox">
      <header className="fb-head">
        <h1 className="fb-title">funbox</h1>
        <p className="fb-sub">any drill with a twist, for practice: never ranked</p>
      </header>
      <div className="fb-pickarea" data-ready={ready ? '' : undefined}>
        <div className="fb-bar">
          <div className="seg" role="group" aria-label="drill">
            {DRILL_IDS.map((d) => (
              <button key={d} type="button" aria-pressed={d === choice.drill} onClick={() => chooseDrill(d)}>
                {drillName(d)}
              </button>
            ))}
          </div>
          {choice.drill === 'clusters' ? (
            <span className="fb-fixed" data-testid="funbox-kills">
              {DEFAULT_PARAMS.clusters.total} kills
            </span>
          ) : (
            <div className="seg" role="group" aria-label="length">
              {FUNBOX_LENGTHS.map((ms) => (
                <button key={ms} type="button" aria-pressed={ms === choice.len} onClick={() => choose({ ...choice, len: ms })}>
                  {ms / 1000} s
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="fb-list" role="group" aria-label="twist">
          {twists.map((t) => {
            const best = bests?.get(bestKey(pick.drill, pick.durationMs, t));
            return (
              <button key={t} type="button" className="fb-row" aria-pressed={t === choice.twist} onClick={() => choose({ ...choice, twist: t })} data-testid="funbox-twist">
                <span className="fb-mark" aria-hidden="true" />
                <span className="fb-name">{TWIST_NAME[t]}</span>
                <span className="fb-note">{twistNote(t, choice.drill)}</span>
                <span className="fb-best">
                  {best !== undefined && (
                    <>
                      <span className="fb-best-k">best</span> <span data-testid="funbox-best">{formatScore(pick.drill, best)}</span>
                    </>
                  )}
                </span>
              </button>
            );
          })}
        </div>
        <div className="fb-go">
          <ButtonLink kind="primary" href={funboxHref(pick.drill, pick.twist, pick.durationMs)} icon={<PlayIcon />} onClick={() => savePick(pick)} data-testid="funbox-play">
            play
          </ButtonLink>
          <span className="fb-pick" data-testid="funbox-pick">
            {TWIST_NAME[pick.twist]} · {drillName(pick.drill)}
          </span>
        </div>
      </div>
    </main>
  );
}
