import { describe, expect, it } from "vitest";
import { GAME_PROFILES, cm360ToGameSens, gameSensToCm360 } from "../src/conversions.js";

describe("cm360 <-> game sens conversions", () => {
  it("round-trips for every game profile", () => {
    for (const profile of GAME_PROFILES) {
      const cm360 = 35;
      const dpi = 800;
      const sens = cm360ToGameSens(cm360, dpi, profile);
      const back = gameSensToCm360(sens, dpi, profile);
      expect(back).toBeCloseTo(cm360, 6);
    }
  });
});
