'use client';

import type { ReactElement } from 'react';
import type { Reaction } from '../../rooms/live';
import { Avatar } from '../components/Avatar';
import { IconButton } from '../components/Button';
import { CrossIcon, CrownIcon } from '../components/icons';
import type { MemberRow } from './logic';

// The room's members (memberRows): avatar, handle, the host's crown, ready / not ready / watching, the
// online dot, and a reaction bubble beside the row while it shows. The host gets `kick` and
// `make host` on the others' rows (`controls` off: the list only, as between rounds until Task 14).

export interface MembersProps {
  rows: readonly MemberRow[];
  reactions: ReadonlyMap<string, { r: Reaction; at: number }>;
  muted: boolean;
  /** The host's row buttons are shown (the viewer is host and the list is the lobby's). */
  controls: boolean;
  onKick(userId: string): void;
  onHost(userId: string): void;
}

export function Members({ rows, reactions, muted, controls, onKick, onHost }: MembersProps): ReactElement {
  return (
    <ul className="rm-members" data-testid="members">
      {rows.map((m) => {
        const bubble = muted ? undefined : reactions.get(m.userId);
        return (
          <li key={m.userId} className="rm-member" data-testid="member" data-me={m.me ? '' : undefined}>
            <span className={m.online ? 'rm-dot on' : 'rm-dot'} role="img" aria-label={m.online ? 'online' : 'away'} />
            <Avatar handle={m.handle} url={m.avatarUrl} size={28} />
            <span className="rm-who">
              <span className="rm-handle" data-player>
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
            <span className={m.watching ? 'rm-state' : m.ready ? 'rm-state ready' : 'rm-state'} data-testid="member-state">
              {m.watching ? 'watching' : m.ready ? 'ready' : 'not ready'}
            </span>
            <span className="rm-acts">
              {controls && !m.me && (
                <>
                  <IconButton label="make host" icon={<CrownIcon />} onClick={() => onHost(m.userId)} />
                  <IconButton label="kick" icon={<CrossIcon />} onClick={() => onKick(m.userId)} />
                </>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
