// The fake's room_nudge: a 'nudge' on the room's topic over a BroadcastChannel every tab of the
// browser shares, as the database's broadcast reaches every member's channel. The fake room bus
// listens on the same channel and keeps only its own topic.

export const FAKE_ROOMS_CHANNEL = 'aimver-fake-rooms';

/** Posts `{ topic: 'room:<id>', event: 'nudge', payload: {} }`; nothing where BroadcastChannel is undefined (node). */
export function fakeNudge(roomId: string): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const ch = new BroadcastChannel(FAKE_ROOMS_CHANNEL);
  ch.postMessage({ topic: `room:${roomId}`, event: 'nudge', payload: {} });
  ch.close();
}
