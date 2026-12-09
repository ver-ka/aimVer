// The hit streak of a running drill (the funbox's combo flashlight): hits since the last miss, read
// from the run's running hits and shots, where an expired target counts as a shot.

export interface Streak {
  /** Hits since the last miss. */
  readonly streak: number;
  /** Takes the run's hits and shots so far; true when the streak changed. Allocation-free. */
  see(hits: number, shots: number): boolean;
  reset(): void;
}

export function createStreak(): Streak {
  let hits = 0;
  let misses = 0;
  let streak = 0;
  return {
    get streak() {
      return streak;
    },
    see(h, shots) {
      const m = shots - h;
      if (m !== misses) {
        // A miss and a hit in the same frame: the order is not known, so the streak starts again.
        misses = m;
        hits = h;
        const changed = streak !== 0;
        streak = 0;
        return changed;
      }
      if (h === hits) return false;
      streak += h - hits;
      hits = h;
      return true;
    },
    reset() {
      hits = 0;
      misses = 0;
      streak = 0;
    },
  };
}
