'use client';

import { useState, type FormEvent, type ReactElement } from 'react';
import { loadBackend } from '../../account/client';
import { TWIST_NAME, twistsFor, type TwistId } from '../../daily/twists';
import { ARCADE_LENGTHS, ROOM_LENGTHS, arcadeInput, type ArcadeChange, type RoomMatch, type RoomSettingsInput } from '../../rooms/settings';
import type { RoomState } from '../../rooms/state';
import { ARCADE_DRILLS, CLASSIC_DRILLS, DEFAULT_PARAMS, type ArcadeWin, type DrillId } from '../../sim';
import { drillName } from '../copy';

// The host's settings: drill, length (clusters reads its kills), twist (built-ins only), match, and a
// custom `code` field (sent on enter). Each change goes to roomSettings at once; the room's read then
// shows it (and clears everyone's ready). A code's preset name is never shown here or anywhere.

const WINS: readonly { id: ArcadeWin; label: string }[] = [
  { id: 'score', label: 'score' },
  { id: 'knockout', label: 'knockout' },
];

const MATCHES: readonly { id: RoomMatch; label: string }[] = [
  { id: 'one', label: 'one round' },
  { id: 'ft3', label: 'first to 3' },
];

export function SettingsPicker({ state, refresh }: { state: RoomState; refresh(): void }): ReactElement {
  const s = state.settings;
  const builtin = s.drill.kind === 'builtin' ? s.drill : null;
  const [text, setText] = useState('');
  /** The last code this page sent that the room took: a match change on a code drill sends it again. */
  const [sentCode, setSentCode] = useState<string | null>(null);
  const [codeNote, setCodeNote] = useState<'one drill only' | 'bad' | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const send = async (input: RoomSettingsInput, viaCode: boolean): Promise<boolean> => {
    const b = await loadBackend().catch(() => null);
    const r = b ? await b.roomSettings(state.code, input) : null;
    if (r !== null && r.ok) {
      setNote(null);
      setCodeNote(null);
      refresh();
      return true;
    }
    // a refusal (not_host: the host moved unseen; not_found: the room is gone): read once, so the page catches up
    refresh();
    const error = r === null ? 'failed' : r.error;
    if (viaCode) setCodeNote(error === 'one_drill' ? 'one drill only' : 'bad');
    else setNote('busy');
    return false;
  };

  const len = builtin !== null && (ROOM_LENGTHS as readonly number[]).includes(builtin.durationMs) ? builtin.durationMs : 30000;
  const builtinInput = (over: Partial<{ drill: DrillId; durationMs: number; twist: TwistId | null; match: RoomMatch }>) => {
    const drill = over.drill ?? builtin?.drill ?? 'gridshot';
    const twist = over.twist !== undefined ? over.twist : (s.twist ?? null);
    return { drill, durationMs: over.durationMs ?? len, twist: twist !== null && twistsFor(drill).includes(twist) ? twist : null, match: over.match ?? s.match };
  };

  const arcade = s.arcade ?? null;
  /** The room as the arcade helper reads it (a code drill reads as gridshot, which any switch then resolves). */
  const current = { drill: builtin?.drill ?? 'gridshot', durationMs: builtin?.durationMs ?? 30000, twist: s.twist, match: s.match, arcade } as const;
  const change = (c: ArcadeChange) => void send(arcadeInput(current, c), false);
  const drills = arcade ? ARCADE_DRILLS[arcade.win] : CLASSIC_DRILLS;

  const chooseMatch = (match: RoomMatch) => {
    if (builtin !== null) void send(arcade ? { ...current, match } : builtinInput({ match }), false);
    else if (sentCode !== null) void send({ code: sentCode, match }, true);
  };

  const sendCode = async (e: FormEvent) => {
    e.preventDefault();
    const code = text.trim();
    if (code === '') return;
    if (await send({ code, match: s.match }, true)) setSentCode(code);
  };

  return (
    <div className="rm-picker" data-testid="settings-picker">
      <div className="seg" role="group" aria-label="mode">
        {(['classic', 'arcade'] as const).map((m) => (
          <button key={m} type="button" aria-pressed={(arcade !== null) === (m === 'arcade')} onClick={() => (arcade !== null) !== (m === 'arcade') && change({ mode: m })}>
            {m}
          </button>
        ))}
      </div>
      {arcade !== null && (
        <div className="seg" role="group" aria-label="win by">
          {WINS.map((w) => (
            <button key={w.id} type="button" aria-pressed={arcade.win === w.id} onClick={() => arcade.win !== w.id && change({ win: w.id })}>
              {w.label}
            </button>
          ))}
        </div>
      )}
      <div className="seg" role="group" aria-label="drill">
        {drills.map((d) => (
          <button key={d} type="button" aria-pressed={builtin?.drill === d} onClick={() => (arcade ? change({ drill: d }) : void send(builtinInput({ drill: d }), false))}>
            {drillName(d)}
          </button>
        ))}
      </div>
      {builtin !== null &&
        (builtin.drill === 'clusters' ? (
          <span className="rm-fixed" data-testid="room-kills">
            {DEFAULT_PARAMS.clusters.total} kills
          </span>
        ) : (
          <div className="seg" role="group" aria-label="length">
            {(arcade ? ARCADE_LENGTHS[arcade.win] : ROOM_LENGTHS).map((ms) => (
              <button key={ms} type="button" aria-pressed={builtin.durationMs === ms} onClick={() => (arcade ? change({ durationMs: ms }) : void send(builtinInput({ durationMs: ms }), false))}>
                {ms / 1000} s
              </button>
            ))}
          </div>
        ))}
      {builtin !== null && arcade === null && (
        <div className="seg" role="group" aria-label="twist">
          <button type="button" aria-pressed={s.twist === null} onClick={() => void send(builtinInput({ twist: null }), false)}>
            none
          </button>
          {twistsFor(builtin.drill).map((t) => (
            <button key={t} type="button" aria-pressed={s.twist === t} onClick={() => void send(builtinInput({ twist: t }), false)}>
              {TWIST_NAME[t]}
            </button>
          ))}
        </div>
      )}
      <div className="seg" role="group" aria-label="match">
        {MATCHES.map((m) => (
          <button key={m.id} type="button" aria-pressed={s.match === m.id} disabled={builtin === null && sentCode === null} onClick={() => chooseMatch(m.id)}>
            {m.label}
          </button>
        ))}
      </div>
      <form className="rm-codeform" onSubmit={(e) => void sendCode(e)}>
        <input
          className="rm-codefield"
          type="text"
          aria-label="code"
          placeholder="code"
          autoComplete="off"
          spellCheck={false}
          value={text}
          aria-invalid={codeNote === 'bad' ? true : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setCodeNote(null);
          }}
        />
        {codeNote === 'one drill only' && <span className="rm-note">one drill only</span>}
      </form>
      {note !== null && (
        <span className="rm-note" role="status">
          {note}
        </span>
      )}
    </div>
  );
}
