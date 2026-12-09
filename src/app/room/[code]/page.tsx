'use client';

import dynamic from 'next/dynamic';
import { use } from 'react';
import { parseRoomCode } from '../../../rooms/code';
import { RoomLost } from '../RoomLost';

// The room needs Web Locks, sessionStorage and (with Task 14) the arena: render it on the client only.
// A code that does not parse never reaches the room's hook, so it makes no read.
const RoomClient = dynamic(() => import('../RoomClient'), { ssr: false });

export default function RoomPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const room = parseRoomCode(code);
  return room === null ? <RoomLost /> : <RoomClient code={room} />;
}
