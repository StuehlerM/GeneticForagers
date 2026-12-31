import { describe, expect, it } from "vitest";
import { createAgent, MAX_ENERGY } from "./agent";
import { type BiomeType, getBiomeConfig } from "./biome";
import { nearestKPerception, PERCEPTION_SIZE } from "./perception";
import { type Tile, World } from "./world";

function tile(biome: BiomeType, food?: number): Tile {
  return { biome, food: food ?? getBiomeConfig(biome).maxFood };
}

/** 5x1 strip: water at x=0, empty grass, then food at x=4. */
function makeStripWorld(): World {
  const tiles: Tile[] = [
    tile("water"),
    tile("grassland", 0),
    tile("grassland", 0),
    tile("grassland", 0),
    tile("grassland", 20),
  ];
  return new World(5, 1, tiles);
}

const SIGHT = 8;

describe("nearestKPerception", () => {
  it("produces a fixed-length input vector", () => {
    const world = makeStripWorld();
    const agent = createAgent({ id: 1, x: 2, y: 0 });
    const inputs = nearestKPerception(agent, world, [], SIGHT);
    expect(inputs).toHaveLength(PERCEPTION_SIZE);
  });

  it("normalizes own needs into [0, 1] at the front of the vector", () => {
    const world = makeStripWorld();
    const agent = createAgent({ id: 1, x: 2, y: 0, energy: MAX_ENERGY / 2 });
    const inputs = nearestKPerception(agent, world, [], SIGHT);
    expect(inputs[0]).toBeCloseTo(0.5); // energy
    expect(inputs[1]).toBeCloseTo(1); // hydration full
    expect(inputs[2]).toBeCloseTo(1); // health full
  });

  it("points toward food on the +x side", () => {
    const world = makeStripWorld();
    const agent = createAgent({ id: 1, x: 2, y: 0 });
    const inputs = nearestKPerception(agent, world, [], SIGHT);
    // food direction x (index 4) should be positive (food is to the right).
    expect(inputs[4] as number).toBeGreaterThan(0);
  });

  it("points toward water on the -x side", () => {
    const world = makeStripWorld();
    const agent = createAgent({ id: 1, x: 2, y: 0 });
    const inputs = nearestKPerception(agent, world, [], SIGHT);
    // water direction x (index 7) should be negative (water is to the left).
    expect(inputs[7] as number).toBeLessThan(0);
  });

  it("reports maximum distance and zero direction when nothing is in range", () => {
    const world = makeStripWorld();
    const agent = createAgent({ id: 1, x: 2, y: 0 });
    const inputs = nearestKPerception(agent, world, [], 1); // sight too small to see food/water
    // nearest agent block (indices 10,11,12): no others -> 0,0,1
    expect(inputs[10]).toBe(0);
    expect(inputs[11]).toBe(0);
    expect(inputs[12]).toBe(1);
  });

  it("senses the nearest other agent and ignores itself", () => {
    const world = makeStripWorld();
    const self = createAgent({ id: 1, x: 2, y: 0 });
    const other = createAgent({ id: 2, x: 3, y: 0 });
    const inputs = nearestKPerception(self, world, [self, other], SIGHT);
    expect(inputs[10] as number).toBeGreaterThan(0); // other is to the +x side
    expect(inputs[12] as number).toBeLessThan(1); // distance less than max
  });

  it("sees an agent across the seam as near on the short side", () => {
    const world = makeStripWorld(); // width 5
    const self = createAgent({ id: 1, x: 0, y: 0 });
    const other = createAgent({ id: 2, x: 4, y: 0 }); // one step left via the seam
    const inputs = nearestKPerception(self, world, [self, other], SIGHT);
    expect(inputs[10] as number).toBeLessThan(0); // short way is -x across the seam
    expect(inputs[12] as number).toBeCloseTo(1 / SIGHT); // distance 1, not 4
  });

  it("sees food across the seam on the short side", () => {
    const world = makeStripWorld(); // food at x=4
    const agent = createAgent({ id: 1, x: 1, y: 0 });
    const inputs = nearestKPerception(agent, world, [], SIGHT);
    // food at x=4 is 2 steps left across the seam, not 3 steps right.
    expect(inputs[4] as number).toBeLessThan(0);
    expect(inputs[6] as number).toBeCloseTo(2 / SIGHT);
  });

  it("ignores trace regrowth dust on the current tile so the food sensor stays unblinded", () => {
    const world = makeStripWorld();
    world.tileAt(2, 0).food = 0.05; // tiny regrowth below edible threshold
    const agent = createAgent({ id: 1, x: 2, y: 0 });
    const inputs = nearestKPerception(agent, world, [], SIGHT);
    // Still points toward real edible food at x=4 instead of returning (0,0,0).
    expect(inputs[4] as number).toBeGreaterThan(0);
    expect(inputs[6] as number).toBeGreaterThan(0);
  });

  it("uses a true circular sight radius (excludes out-of-circle corners)", () => {
    // 11x11 empty world with food only at corner (+3, +3), dist = sqrt(18) ≈ 4.24 > 3.5
    const tiles: Tile[] = Array.from({ length: 11 * 11 }, () => tile("grassland", 0));
    tiles[8 * 11 + 8] = tile("grassland", 20);
    const world = new World(11, 11, tiles);
    const agent = createAgent({ id: 1, x: 5, y: 5 });
    const inputs = nearestKPerception(agent, world, [], 3.5);
    expect(inputs[4]).toBe(0);
    expect(inputs[5]).toBe(0);
    expect(inputs[6]).toBe(1); // NOT_FOUND
  });

  it("exposes local affordances (foodHere, nearWater, mateReady) and fertile mate bearing", () => {
    const world = makeStripWorld();
    const self = createAgent({ id: 1, x: 1, y: 0 }); // adjacent to water at x=0
    const mate = createAgent({ id: 2, x: 3, y: 0 }); // +x fertile mate
    world.tileAt(1, 0).food = 10;
    const inputs = nearestKPerception(self, world, [self, mate], SIGHT, {
      mateReady: true,
      readyMates: [self, mate],
    });
    expect(inputs[13]).toBeCloseTo(1); // foodHere
    expect(inputs[14]).toBe(1); // nearWater
    expect(inputs[15]).toBe(1); // mateReady
    expect(inputs[16] as number).toBeGreaterThan(0); // mateX toward +x
    expect(inputs[18] as number).toBeLessThan(1); // mateD < 1
  });

  it("separates nearest prey and predator bearings plus relative size and diet", () => {
    const tiles: Tile[] = Array.from({ length: 15 * 1 }, () => tile("grassland", 0));
    const world = new World(15, 1, tiles);
    const self = createAgent({ id: 1, x: 7, y: 0 });
    const prey = createAgent({ id: 2, x: 9, y: 0 }); // +x herbivore, smaller
    const pred = createAgent({ id: 3, x: 4, y: 0 }); // -x carnivore, larger

    const inputs = nearestKPerception(self, world, [], 8, {
      selfSize: 1.0,
      entities: [
        { agent: self, size: 1.0, carnivory: 0.2 },
        { agent: prey, size: 0.6, carnivory: 0.1 },
        { agent: pred, size: 1.4, carnivory: 0.9 },
      ],
    });
    // Nearest agent overall is prey at dx=+2 (dist 2 < 3)
    expect(inputs[10] as number).toBeGreaterThan(0);
    expect(inputs[19] as number).toBeCloseTo(-0.4); // agRelSz = 0.6 - 1.0
    expect(inputs[20] as number).toBeCloseTo(0.1); // agDiet = prey carnivory
    // Dedicated prey sensor points +x
    expect(inputs[21] as number).toBeGreaterThan(0);
    expect(inputs[23] as number).toBeLessThan(1);
    // Dedicated predator sensor points -x even though prey is closer
    expect(inputs[24] as number).toBeLessThan(0);
    expect(inputs[26] as number).toBeLessThan(1);
  });
});
