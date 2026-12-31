import { describe, expect, it } from "vitest";
import {
  attackDamageMultiplier,
  BODY_GENE_COUNT,
  createRandomBody,
  dietGuild,
  expressBody,
  meatEnergyMultiplier,
  plantEfficiency,
  TRAIT_RANGES,
} from "./body";
import { createRng } from "./rng";

describe("expressBody", () => {
  it("maps all-zero genes to the minimum of every trait", () => {
    const traits = expressBody([0, 0, 0, 0, 0]);
    expect(traits.maxSpeed).toBeCloseTo(TRAIT_RANGES.maxSpeed.min);
    expect(traits.sightRadius).toBeCloseTo(TRAIT_RANGES.sightRadius.min);
    expect(traits.metabolism).toBeCloseTo(TRAIT_RANGES.metabolism.min);
    expect(traits.size).toBeCloseTo(TRAIT_RANGES.size.min);
    expect(traits.carnivory).toBeCloseTo(TRAIT_RANGES.carnivory.min);
  });

  it("maps all-one genes to the maximum of every trait", () => {
    const traits = expressBody([1, 1, 1, 1, 1]);
    expect(traits.maxSpeed).toBeCloseTo(TRAIT_RANGES.maxSpeed.max);
    expect(traits.sightRadius).toBeCloseTo(TRAIT_RANGES.sightRadius.max);
    expect(traits.metabolism).toBeCloseTo(TRAIT_RANGES.metabolism.max);
    expect(traits.size).toBeCloseTo(TRAIT_RANGES.size.max);
    expect(traits.carnivory).toBeCloseTo(TRAIT_RANGES.carnivory.max);
  });

  it("clamps out-of-range genes into [0, 1]", () => {
    const low = expressBody([-5, -5, -5, -5, -5]);
    const high = expressBody([5, 5, 5, 5, 5]);
    expect(low.maxSpeed).toBeCloseTo(TRAIT_RANGES.maxSpeed.min);
    expect(high.maxSpeed).toBeCloseTo(TRAIT_RANGES.maxSpeed.max);
    expect(low.carnivory).toBeCloseTo(0);
    expect(high.carnivory).toBeCloseTo(1);
  });
});

describe("diet specialization trade-offs", () => {
  it("classifies herbivore, omnivore, and carnivore guilds cleanly", () => {
    expect(dietGuild(0.1)).toBe("herbivore");
    expect(dietGuild(0.5)).toBe("omnivore");
    expect(dietGuild(0.85)).toBe("carnivore");
  });

  it("trades plant digestion efficiency against combat damage and meat yield", () => {
    expect(plantEfficiency(0)).toBeCloseTo(1);
    expect(plantEfficiency(1)).toBeLessThan(0.1);
    expect(attackDamageMultiplier(1)).toBeGreaterThan(attackDamageMultiplier(0) * 3);
    expect(meatEnergyMultiplier(1)).toBeGreaterThan(meatEnergyMultiplier(0) * 5);
  });
});

describe("createRandomBody", () => {
  it("produces the expected number of genes, all within [0, 1]", () => {
    const genes = createRandomBody(createRng(1));
    expect(genes).toHaveLength(BODY_GENE_COUNT);
    for (const g of genes) {
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThan(1);
    }
  });

  it("is deterministic for the same seed", () => {
    expect(createRandomBody(createRng(7))).toEqual(createRandomBody(createRng(7)));
  });
});
