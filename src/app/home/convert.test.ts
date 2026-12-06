import { describe, expect, it } from 'vitest';
import { formatSens, getGame, sensFromCm360 } from '../../sens';
import { DEFAULT_SETTINGS } from '../../store';
import { convertCardView } from './convert';

const at = (gameId: string | null, cm360: number, dpi = 800) => ({ ...DEFAULT_SETTINGS, gameId, cm360, mice: [{ id: 'm', name: 'm', dpi }], activeMouseId: 'm' });

describe('convertCardView', () => {
  it("shows the settings' cm/360 and the in-game sens in the game", () => {
    expect(convertCardView(at('valorant', 34))).toEqual({ cm360: '34.0', game: 'Valorant', inGame: formatSens(sensFromCm360(getGame('valorant')!, 34, 800)), unit: '' });
  });
  it('has no game or in-game sens without a game', () => {
    expect(convertCardView(at(null, 34))).toEqual({ cm360: '34.0', game: null, inGame: null, unit: '' });
  });
  it('gives a percent game its unit', () => {
    expect(convertCardView(at('fortnite', 34)).unit).toBe('%');
  });
});
