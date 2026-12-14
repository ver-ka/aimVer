'use client';

import { useEffect, useRef, useState, type MutableRefObject, type ReactElement } from 'react';
import type { ArcadeControl } from '../../game/session';
import { LIVE_DOM_MS } from '../../rooms/constants';
import { TARGET_MODES, type TargetMode } from '../../rooms/targeting';
import type { ArcadeWin } from '../../sim';
import { HEALTH } from '../../sim/arcade/tuning';
import type { ArcadeLiveData } from './arcadeLink';
import { FEED_MS, FLASH_MS, POWER_MS, TIER_MS, activeText, feedAdd, feedLines, hpDanger, incomingText, modesShown, newOuts, powerLabel, recapText, type FeedLine } from './arcadeBand';
import { LiveBatch } from './live';
import type { LiveRow } from './logic';

// The arcade run's two HUD bands (the spec's "What the player sees"): nothing sits over the playfield.
// - top, right-aligned: the knockout feed, the incoming attacks, your active attacks;
// - bottom: the targeting modes (not in 1v1), combo, meter and hp (knockout), and the opponents.
// Text lists are written at most every LIVE_DOM_MS and only when they change (LiveBatch). The meter, hp
// and combo number are written by ref from `frameRef`, which RoomArena calls from the session's own frame
// loop: this component starts no loop of its own. Once the run has ended the centre is the recap, until
// unmount. All copy is lowercase.

const MODE_LABEL = ['rnd', 'lead', 'atk', 'weak'] as const;

interface Opp { uid: string; handle: string; score: number; target: boolean; out: boolean }

interface Snap {
  incoming: string[];
  active: string[];
  opponents: Opp[];
  feed: string[];
  over: boolean;
  ended: boolean;
  recap: string;
}

export interface ArcadeHudProps {
  control: ArcadeControl;
  roster: readonly string[];
  /** This player's roster slot. */
  me: number;
  win: ArcadeWin;
  mode: TargetMode;
  live: () => { rows: LiveRow[] };
  /** The others' live hp and ko. */
  arcadeLive: () => ArcadeLiveData;
  /** The roster players out so far (the link's onOut). */
  out: () => ReadonlySet<string>;
  /** The session has ended (finished, stopped or forfeited). */
  ended: boolean;
  /** The HUD points this at its per-frame writer (null once unmounted); the session's frame hook calls it. */
  frameRef: MutableRefObject<(() => void) | null>;
  /** Told once when this player is knocked out (the arena greys its canvas). */
  onKo: () => void;
}

const same = (a: string, b: string) => a === b;

export function ArcadeHud(p: ArcadeHudProps): ReactElement {
  const { control, roster, win, mode, frameRef } = p;
  const cur = useRef(p);
  useEffect(() => {
    cur.current = p;
  });
  const [snap, setSnap] = useState<Snap | null>(null);
  const combo = useRef<HTMLElement>(null);
  const meter = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const hp = useRef<HTMLDivElement>(null);
  const hpFill = useRef<HTMLDivElement>(null);
  const hpNum = useRef<HTMLElement>(null);
  const plus = useRef<HTMLElement>(null);
  const power = useRef<HTMLElement>(null);

  // The text lists, on the live timer.
  useEffect(() => {
    const batch = new LiveBatch<string>(same);
    const seen = new Set<string>();
    let feed: FeedLine[] = [];
    let koSent = false;
    const write = () => {
      const { control: c, roster: ro, live, arcadeLive, out, ended } = cur.current;
      const s = c.state;
      const now = c.now();
      const at = performance.now();
      const rows = live().rows;
      const handles = new Map(rows.map((r) => [r.userId, r.handle]));
      const handleOf = (slot: number) => handles.get(ro[slot]) ?? 'player';
      const arc = arcadeLive().liveArcade;
      const outSet = out();
      // Greyed: out, or a live ko (shown at once, cosmetic). The feed's "is out" only from out (stored
      // results): a live ko is any member's unsigned claim, and one that is true reaches out soon.
      const knocked = new Set<string>(outSet);
      for (const r of rows) if (!r.me && arc.get(r.userId)?.ko === true) knocked.add(r.userId);
      for (const u of newOuts(seen, outSet, ro[cur.current.me])) feed = feedAdd(feed, `${handles.get(u) ?? 'player'} is out`, at);
      feed = feed.filter((l) => at - l.at < FEED_MS);
      const target = ro[s.target];
      const over = s.over;
      if (over && !koSent) {
        koSent = true;
        cur.current.onKo();
      }
      const done = over || s.stopped || ended;
      const running = now >= 0 && !done;
      const next: Snap = {
        incoming: running ? incomingText(s.queue, handleOf, now) : [],
        active: running ? activeText(s.activeUntil, now) : [],
        opponents: rows.filter((r) => !r.me).map((r) => ({ uid: r.userId, handle: r.handle, score: r.score, target: r.userId === target, out: knocked.has(r.userId) })),
        feed: feedLines(feed, at),
        over,
        ended: done,
        recap: done ? recapText(s) : '',
      };
      const key = JSON.stringify(next);
      if (batch.take(key, at) !== null) setSnap(next);
    };
    write();
    const t = setInterval(write, LIVE_DOM_MS);
    return () => clearInterval(t);
  }, []);

  // The per-frame values and the effects, called from the session's frame loop.
  useEffect(() => {
    const s = control.state;
    let shownCombo = -1;
    let shownMeter = -1;
    let shownHp = -1;
    let shownDanger: boolean | null = null;
    let lastBursts = s.counts.sends + s.counts.blocks;
    let lastTier = s.tier;
    let lastGolds = s.counts.golds;
    let lastPower = s.lastPowerUp;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const pulse = (el: HTMLElement | null, cls: string, ms: number) => {
      if (!el) return;
      el.classList.remove(cls);
      void el.offsetWidth;
      el.classList.add(cls);
      const t = setTimeout(() => {
        timers.delete(t);
        el.classList.remove(cls);
      }, ms);
      timers.add(t);
    };
    frameRef.current = () => {
      if (s.combo !== shownCombo) {
        shownCombo = s.combo;
        if (combo.current) combo.current.textContent = String(s.combo);
      }
      const m = Math.min(1, s.meter / s.threshold);
      if (m !== shownMeter) {
        shownMeter = m;
        if (fill.current) fill.current.style.transform = `scaleX(${m})`;
      }
      if (win === 'knockout') {
        const h = Math.ceil(s.health);
        if (h !== shownHp) {
          shownHp = h;
          if (hpFill.current) hpFill.current.style.transform = `scaleX(${Math.max(0, Math.min(1, s.health / HEALTH))})`;
          if (hpNum.current) hpNum.current.textContent = String(h);
        }
        const danger = hpDanger(win, s.health);
        if (danger !== shownDanger) {
          shownDanger = danger;
          hp.current?.classList.toggle('danger', danger);
          if (plus.current) plus.current.hidden = !danger;
        }
      }
      const bursts = s.counts.sends + s.counts.blocks;
      if (bursts !== lastBursts) {
        lastBursts = bursts;
        pulse(meter.current, 'flash', FLASH_MS);
      }
      if (s.tier !== lastTier) {
        if (s.tier > lastTier) pulse(combo.current, 'tier', TIER_MS);
        lastTier = s.tier;
      }
      if (s.counts.golds !== lastGolds || s.lastPowerUp !== lastPower) {
        lastGolds = s.counts.golds;
        lastPower = s.lastPowerUp;
        if (lastPower !== null && power.current) {
          power.current.textContent = powerLabel(lastPower);
          pulse(power.current, 'on', POWER_MS);
        }
      }
    };
    return () => {
      frameRef.current = null;
      timers.forEach(clearTimeout);
    };
  }, [control, win, frameRef]);

  const opponents = snap?.opponents ?? [];
  return (
    <>
      <div className="ah-top" data-testid="arcade-top">
        <div className="ah-feed" data-testid="arcade-feed">
          {(snap?.feed ?? []).map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
        <div className="ah-list" data-testid="arcade-incoming">
          {(snap?.incoming ?? []).map((t, i) => (
            <span key={i}>{t}</span>
          ))}
        </div>
        <div className="ah-list" data-testid="arcade-active">
          {(snap?.active ?? []).map((t) => (
            <span key={t.split(' ')[0]}>{t}</span>
          ))}
        </div>
      </div>
      <div className="ah-bottom" data-testid="arcade-bottom">
        <div className="ah-left">
          {snap?.over ? (
            <span data-testid="arcade-ko">knocked out</span>
          ) : (
            modesShown(roster.length) && (
              <div className="ah-modes" data-testid="arcade-modes">
                {/* Labels for keys 1 to 4, not controls: the current one is marked, never pressed. */}
                {TARGET_MODES.map((m, i) => (
                  <span key={m} aria-current={m === mode ? 'true' : undefined}>
                    {i + 1} {MODE_LABEL[i]}
                  </span>
                ))}
              </div>
            )
          )}
        </div>
        {snap?.ended ? (
          <div className="ah-recap" data-testid="arcade-recap">
            {snap.recap}
          </div>
        ) : (
          <div className="ah-centre">
            <span className="ah-combo">
              combo <b ref={combo} data-testid="arcade-combo">0</b>
            </span>
            <div className="ah-meter" ref={meter} data-testid="arcade-meter">
              <div className="ah-fill" ref={fill} />
            </div>
            {win === 'knockout' && (
              <div className="ah-hp" ref={hp} data-testid="arcade-hp">
                hp <b ref={hpNum}>{HEALTH}</b>
                <div className="ah-bar">
                  <div className="ah-hpfill" ref={hpFill} />
                </div>
                <i ref={plus} hidden>
                  +1
                </i>
              </div>
            )}
            <span className="ah-power" ref={power} data-testid="arcade-power" />
          </div>
        )}
        <div className="ah-opps" data-testid="arcade-opponents">
          {opponents.map((o) => (
            <span key={o.uid} className={o.out ? 'out' : undefined}>
              {o.target ? '▸' : ''}
              {o.handle} {o.out ? 'ko' : o.score}
            </span>
          ))}
        </div>
      </div>
    </>
  );
}
