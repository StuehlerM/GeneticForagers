import { describe, expect, it } from "vitest";
import {
  DEFAULT_FITNESS_WEIGHTS,
  fitness,
  rouletteSelect,
  tournamentSelect,
} from "./fitness";
import type { Forager } from "./forager";
import { createRng } from "./rng";

function forager(age: number, foodEaten: number, offspring: number): Forager {
  return {
    agent: {
      id: 1,
      x: 0,
      y: 0,
      energy: 0,
      hydration: 0,
      health: 0,
      age,
      metabolism: 1,
    },
    genome: { body: [], brain: { inputs: 0, outputs: 0, nodes: [], connections: [] } },
    traits: { maxSpeed: 1, sightRadius: 1, metabolism: 1, size: 1, carnivory: 0 },
    brain: { decide: () => [] },
    hiddenNodeCount: 0,
    enabledConnectionCount: 0,
    moveAccumulator: 0,
    mateCooldown: 0,
    foodEaten,
    meatEaten: 0,
    kills: 0,
    waterDrunk: 0,
    offspring,
    naturalOffspring: offspring,
    generation: 0,
    lastOutputs: [],
    bredThisTick: false,
    attackedThisTick: false,
  };
}

describe("fitness", () => {
  it("equals age when nothing was eaten and no offspring", () => {
    expect(fitness(forager(120, 0, 0), { foodWeight: 0.1, offspringWeight: 5 })).toBe(120);
  });

  it("adds the weighted food and offspring bonuses to age", () => {
    const weights = { foodWeight: 0.1, offspringWeight: 5 };
    expect(fitness(forager(100, 50, 2), weights)).toBeCloseTo(100 + 0.1 * 50 + 5 * 2);
  });

  it("lets age dominate under the default weights", () => {
    const survivor = fitness(forager(400, 0, 0), DEFAULT_FITNESS_WEIGHTS);
    const idler = fitness(forager(50, 100, 0), DEFAULT_FITNESS_WEIGHTS);
    expect(survivor).toBeGreaterThan(idler);
  });
});

describe("rouletteSelect", () => {
  it("returns the only candidate", () => {
    expect(rouletteSelect(createRng(1), ["solo"], () => 1)).toBe("solo");
  });

  it("favours higher-weight candidates over many draws", () => {
    const rng = createRng(7);
    const items = ["low", "high"];
    const weight = (x: string) => (x === "high" ? 9 : 1);
    let highCount = 0;
    for (let i = 0; i < 1000; i++) {
      if (rouletteSelect(rng, items, weight) === "high") {
        highCount += 1;
      }
    }
    expect(highCount).toBeGreaterThan(750); // ~90% expected
  });

  it("falls back to a uniform pick when all weights are zero", () => {
    const picked = rouletteSelect(createRng(3), ["a", "b"], () => 0);
    expect(["a", "b"]).toContain(picked);
  });

  it("throws on an empty list", () => {
    expect(() => rouletteSelect(createRng(1), [] as string[], () => 1)).toThrow();
  });
});

describe("tournamentSelect", () => {
  it("strongly favours the highest-scoring items even with a large additive baseline", () => {
    const rng = createRng(42);
    const items = [1000, 1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009];
    let topHalf = 0;
    for (let i = 0; i < 500; i++) {
      if (tournamentSelect(rng, items, (x) => x, 4) >= 1005) {
        topHalf++;
      }
    }
    expect(topHalf).toBeGreaterThan(420); // ~94% expected for k=4
  });

  it("throws on an empty list", () => {
    expect(() => tournamentSelect(createRng(1), [] as number[], (x) => x)).toThrow();
  });
});
