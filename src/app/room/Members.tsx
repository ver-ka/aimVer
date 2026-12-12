'use client';

import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { Reaction } from '../../rooms/live';
import { Avatar } from '../components/Avatar';
import { Button, IconButton } from '../components/Button';
import { CrossIcon, CrownIcon } from '../components/icons';
import { nameClass, nameColourStyle } from '../components/nameColour';
import type { MemberRow } from './logic';

// The room's members (memberRows): avatar, handle (in the member's name colour while a supporter), the host's crown, ready / not ready / watching (not
// on the results view, where ready means nothing), the online dot, and a reaction bubble beside the row
// while it shows. The host gets `make host` and `kick` on the others' rows, a gap apart. A kick is final
// for the room, so it asks first (owner, 2026-12-09): the first click arms that row, its control becoming
// a text `kick` in the warning colour for KICK_ARM_MS; a second click on it kicks. A click within
// KICK_GUARD_MS of arming is ignored (a double click cannot arm and confirm), and arming another row, a
// click anywhere else or the time running out disarms. `pending` (a host call in flight) disables both.

export const KICK_ARM_MS = 3000;
export const KICK_GUARD_MS = 400;

export interface MembersProps {
  rows: readonly MemberRow[];
  reactions: ReadonlyMap<string, { r: Reaction; at: number }>;
  muted: boolean;
  /** The host's row buttons are shown (the viewer is host and the list is the lobby's). */
  controls: boolean;
  /** Ready / not ready / watching on each row (the lobby's); off on the results view. */
  states?: boolean;
  /** A host call is in flight (or just answered): `kick` and `make host` are disabled on every row. */
  pending?: boolean;
  onKick(userId: string): void;
  onHost(userId: string): void;
}

export function Members({ rows, reactions, muted, controls, states = true, pending = false, onKick, onHost }: MembersProps): ReactElement {
  const [armed, setArmed] = useState<{ userId: string; at: number } | null>(null);
  const armedRef = useRef<HTMLButtonElement | null>(null);

  // the arming lasts KICK_ARM_MS; a press anywhere but the armed button disarms
  useEffect(() => {
    if (armed === null) return;
    const t = setTimeout(() => setArmed(null), KICK_ARM_MS);
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Node && armedRef.current?.contains(e.target))) setArmed(null);
    };
    document.addEventListener('pointerdown', away, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener('pointerdown', away, true);
    };
  }, [armed]);

  const confirm = (userId: string) => {
    if (armed === null || armed.userId !== userId || performance.now() - armed.at < KICK_GUARD_MS) return;
    setArmed(null);
    onKick(userId);
  };

  return (
    <ul className="rm-members" data-testid="members">
      {rows.map((m) => {
        const bubble = muted ? undefined : reactions.get(m.userId);
        const isArmed = armed?.userId === m.userId;
        return (
          <li key={m.userId} className="rm-member" data-testid="member" data-me={m.me ? '' : undefined}>
            <span className={m.online ? 'rm-dot on' : 'rm-dot'} role="img" aria-label={m.online ? 'online' : 'away'} />
            <Avatar handle={m.handle} url={m.avatarUrl} size={28} />
            <span className="rm-who">
              <span className={`rm-handle ${nameClass(m.nameColour)}`.trim()} style={nameColourStyle(m.nameColour)} data-player>
                {m.handle}
              </span>
              {m.host && (
                <span className="rm-crown" role="img" aria-label="host">
                  <CrownIcon size={14} />
                </span>
              )}
              {bubble !== undefined && (
                <span className="rm-bubble" data-testid="react">
                  {bubble.r}
                </span>
              )}
            </span>
            {states ? (
              <span className={m.watching ? 'rm-state' : m.ready ? 'rm-state ready' : 'rm-state'} data-testid="member-state">
                {m.watching ? 'watching' : m.ready ? 'ready' : 'not ready'}
              </span>
            ) : (
              <span />
            )}
            <span className="rm-acts">
              {controls && !m.me && (
                <>
                  <IconButton label="make host" icon={<CrownIcon />} disabled={pending} onClick={() => onHost(m.userId)} />
                  {isArmed ? (
                    <Button ref={armedRef} className="rm-kick-armed" data-testid="kick-armed" disabled={pending} onClick={() => confirm(m.userId)}>
                      kick
                    </Button>
                  ) : (
                    <IconButton label="kick" icon={<CrossIcon />} disabled={pending} onClick={() => setArmed({ userId: m.userId, at: performance.now() })} />
                  )}
                </>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
