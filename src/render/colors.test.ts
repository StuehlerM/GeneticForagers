import { describe, expect, it } from "vitest";
import { BIOME_TYPES } from "../domain/biome";
import { biomeRgb, rgbToCss, speciesColor, tileColor, tileRgb } from "./colors";

describe("colors", () => {
  it("defines an RGB triple in range for every biome", () => {
    for (const biome of BIOME_TYPES) {
      const rgb = biomeRgb(biome);
      expect(rgb).toHaveLength(3);
      for (const channel of rgb) {
        expect(channel).toBeGreaterThanOrEqual(0);
        expect(channel).toBeLessThanOrEqual(255);
      }
    }
  });

  it("formats an rgb() css string", () => {
    expect(rgbToCss([10, 20, 30])).toBe("rgb(10, 20, 30)");
  });

  it("tints toward the food colour as the food ratio rises", () => {
    const empty = tileColor("grassland", 0);
    const full = tileColor("grassland", 1);
    expect(empty).toBe(rgbToCss(biomeRgb("grassland")));
    expect(full).not.toBe(empty);
  });

  it("darkens tileRgb smoothly with lower light multiplier and assigns stable species colours", () => {
    const noon = tileRgb("grassland", 0.5, 1);
    const night = tileRgb("grassland", 0.5, 0.7);
    expect(night[1]).toBeLessThan(noon[1]);
    expect(speciesColor(1)).toBe(speciesColor(1));
    expect(speciesColor(1)).not.toBe(speciesColor(2));
  });
});
