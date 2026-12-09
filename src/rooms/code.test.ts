import { describe, expect, it } from 'vitest';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, newRoomCode, parseRoomCode } from './code';

describe('newRoomCode', () => {
  it('maps rand onto the alphabet', () => {
    expect(newRoomCode(() => 0)).toBe('AAAA');
    expect(newRoomCode(() => 0.9999)).toBe('9999');
  });
  it('every symbol of 1000 codes is in the alphabet', () => {
    for (let i = 0; i < 1000; i++) {
      const c = newRoomCode(Math.random);
      expect(c).toHaveLength(ROOM_CODE_LENGTH);
      for (const ch of c) expect(ROOM_CODE_ALPHABET).toContain(ch);
    }
  });
});

describe('parseRoomCode', () => {
  it('answers a valid code upper-cased', () => {
    expect(parseRoomCode('k7qx')).toBe('K7QX');
    expect(parseRoomCode('K7QX')).toBe('K7QX');
  });
  it('is null for anything else', () => {
    for (const s of ['K7Q', 'K7QXA', 'K0QX', 'KIQX', 'KLQX', ' K7QX', 'K7Q!', '', 'ßABC']) expect(parseRoomCode(s), s).toBeNull();
    expect(parseRoomCode(5 as unknown as string)).toBeNull();
  });
});
