import type { ReactElement } from 'react';
import { ButtonLink } from '../components/Button';

/** No such open room (a bad code, a closed or gone room; and what a banned player sees, as their profile is not found): the boards' not-found block. */
export function RoomLost(): ReactElement {
  return (
    <main className="page rm rm-lost" data-testid="room-lost">
      <div className="lb-lost" role="alert">
        <h1 className="state">room not found</h1>
        <nav className="lb-links">
          <ButtonLink href="/rooms">make a room</ButtonLink>
        </nav>
      </div>
    </main>
  );
}
