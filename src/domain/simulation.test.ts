import { describe, expect, it } from "vitest";
import { type BiomeType, getBiomeConfig } from "./biome";
import { DEFAULT_TOPOLOGY, initialHiddenCount } from "./brain";
import { createForager, type Forager } from "./forager";
import { createRandomGenome } from "./genome";
import { createInnovationTracker, type InnovationTracker } from "./neat/innovation";
import { firstHiddenNodeId } from "./neat/neatGenome";
import { createRng } from "./rng";
import {
  chooseStep,
  createSimulation,
  Simulation,
  type SimulationConfig,
} from "./simulation";
import { type Tile, World } from "./world";

function grasslandWorld(w: number, h: number): World {
  const tiles: Tile[] = Array.from({ length: w * h }, () => ({
    biome: "grassland" as BiomeType,
    food: getBiomeConfig("grassland").maxFood,
  }));
  return new World(w, h, tiles);
}

/** Old enough to parent, no capacity pressure: a minimal birth-friendly config. */
const BIRTH_CONFIG: Partial<SimulationConfig> = {
  minParentAge: 0,
  birthsPerTick: 1,
  carryingCapacity: 10,
};

/** A brain that always outputs the given fixed action vector. */
function fixedBrain(outputs: number[]): { decide: () => number[] } {
  return { decide: () => outputs };
}

function newTracker(): InnovationTracker {
  return createInnovationTracker(
    firstHiddenNodeId(DEFAULT_TOPOLOGY.inputs, DEFAULT_TOPOLOGY.outputs) +
      initialHiddenCount(DEFAULT_TOPOLOGY),
  );
}

/** An idle forager (no movement/actions) at a given age, for reproduction tests. */
function idleForager(id: number, x: number, y: number, age = 0): Forager {
  const genome = createRandomGenome(createRng(id), newTracker(), DEFAULT_TOPOLOGY);
  const base = createForager({ id, x, y, genome });
  base.agent.age = age;
  return { ...base, brain: fixedBrain([0, 0, 0, 0, 0, 0]) };
}

describe("chooseStep", () => {
  it("returns no step when both axes are below threshold", () => {
    expect(chooseStep(0.1, -0.1, 0.3)).toEqual({ dx: 0, dy: 0 });
  });

  it("steps in the sign direction of axes above threshold", () => {
    expect(chooseStep(0.9, -0.9, 0.3)).toEqual({ dx: 1, dy: -1 });
    expect(chooseStep(-0.9, 0.0, 0.3)).toEqual({ dx: -1, dy: 0 });
  });
});

describe("createSimulation", () => {
  it("creates the requested population on passable tiles", () => {
    const sim = createSimulation({ seed: 1, width: 24, height: 24, population: 20 });
    expect(sim.foragers).toHaveLength(20);
    for (const f of sim.foragers) {
      expect(sim.world.isPassable(f.agent.x, f.agent.y)).toBe(true);
    }
  });

  it("keeps a living, breeding population over a long run (no early extinction)", () => {
    const sim = createSimulation({
      seed: 7,
      width: 32,
      height: 32,
      population: 15,
      config: { carryingCapacity: 40 },
    });
    for (let i = 0; i < 400; i++) {
      sim.tick();
    }
    // Random brains no longer go extinct before breeding: the birth manager
    // filled the world toward carrying capacity and it is still alive.
    expect(sim.foragers.length).toBeGreaterThanOrEqual(30);
    expect(sim.totalBirths).toBeGreaterThan(20);
    expect(sim.speciesCount).toBeGreaterThanOrEqual(1);
  });

  it("is deterministic: same seed yields identical state after ticks", () => {
    const a = createSimulation({ seed: 42, width: 24, height: 24, population: 20 });
    const b = createSimulation({ seed: 42, width: 24, height: 24, population: 20 });
    for (let i = 0; i < 15; i++) {
      a.tick();
      b.tick();
    }
    const snapshot = (s: Simulation) =>
      s.foragers.map((f) => [f.agent.x, f.agent.y, f.agent.energy]);
    expect(snapshot(a)).toEqual(snapshot(b));
  });
});

describe("Simulation.tick", () => {
  it("advances the tick count and ages agents", () => {
    const sim = createSimulation({ seed: 3, width: 16, height: 16, population: 5 });
    sim.tick();
    expect(sim.tickCount).toBe(1);
    expect(sim.foragers.every((f) => f.agent.age === 1)).toBe(true);
  });

  it("removes dead agents and counts the deaths", () => {
    const world = grasslandWorld(6, 6);
    const dead = idleForager(1, 2, 2);
    dead.agent.health = 0;
    dead.agent.energy = 0; // starved: no health regen keeps it dead
    dead.agent.hydration = 0;
    const sim = new Simulation({
      world,
      foragers: [dead],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      startId: 2,
    });

    sim.tick();
    expect(sim.foragers).toHaveLength(0);
    expect(sim.totalDeaths).toBe(1);
  });

  it("breeds offspring from fitness-selected parents once they are old enough", () => {
    const world = grasslandWorld(6, 6);
    const a = idleForager(1, 2, 2, 60);
    const b = idleForager(2, 4, 4, 60);
    const sim = new Simulation({
      world,
      foragers: [a, b],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: BIRTH_CONFIG,
      startId: 3,
    });

    sim.tick();
    expect(sim.foragers.length).toBe(3); // birthsPerTick = 1
    expect(sim.totalBirths).toBe(1);
    expect(a.offspring + b.offspring).toBe(2); // one child, two parents credited
  });

  it("does not breed before parents reach the minimum parent age", () => {
    const world = grasslandWorld(6, 6);
    const young = [idleForager(1, 2, 2, 0), idleForager(2, 4, 4, 0)];
    const sim = new Simulation({
      world,
      foragers: young,
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: { ...BIRTH_CONFIG, minParentAge: 100 },
      startId: 3,
    });

    sim.tick();
    expect(sim.totalBirths).toBe(0);
    expect(sim.foragers.length).toBe(2);
  });

  it("stops breeding at the carrying capacity", () => {
    const world = grasslandWorld(6, 6);
    const pair = [idleForager(1, 2, 2, 60), idleForager(2, 4, 4, 60)];
    const sim = new Simulation({
      world,
      foragers: pair,
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: { ...BIRTH_CONFIG, carryingCapacity: 2 },
      startId: 3,
    });

    sim.tick();
    expect(sim.foragers.length).toBe(2);
    expect(sim.totalBirths).toBe(0);
  });

  it("lets a lone survivor reproduce by self-cross", () => {
    const world = grasslandWorld(6, 6);
    const sim = new Simulation({
      world,
      foragers: [idleForager(1, 2, 2, 60)],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: BIRTH_CONFIG,
      startId: 2,
    });

    sim.tick();
    expect(sim.foragers.length).toBe(2);
    expect(sim.totalBirths).toBe(1);
  });

  it("lets an attacking forager damage an adjacent one", () => {
    const world = grasslandWorld(8, 8);
    const makeGenome = (seed: number, carnivory: number) => {
      const g = createRandomGenome(createRng(seed), newTracker(), DEFAULT_TOPOLOGY);
      g.body[4] = carnivory;
      return g;
    };
    const attacker = createForager({ id: 1, x: 4, y: 4, genome: makeGenome(1, 0.9) });
    const victim = createForager({ id: 2, x: 5, y: 4, genome: makeGenome(2, 0.1) }); // adjacent prey
    // Attack output (index 5) high, no movement.
    const predator: Forager = { ...attacker, brain: fixedBrain([0, 0, 0, 0, 0, 1]) };
    const prey: Forager = { ...victim, brain: fixedBrain([0, 0, 0, 0, 0, 0]) };
    const before = prey.agent.health;

    const sim = new Simulation({
      world,
      foragers: [predator, prey],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: { minParentAge: 999 },
      startId: 3,
    });

    sim.tick();
    expect(prey.agent.health).toBeLessThan(before);
  });

  it("drains energy when a forager moves", () => {
    const world = grasslandWorld(8, 8);
    const build = (id: number, outputs: number[]): Forager => {
      const genome = createRandomGenome(createRng(id), newTracker(), DEFAULT_TOPOLOGY);
      const base = createForager({ id, x: 4, y: 4, genome });
      base.agent.energy = 80;
      return { ...base, brain: fixedBrain(outputs), traits: { ...base.traits, maxSpeed: 1, size: 1 } };
    };
    const mover = build(1, [1, 0, 0, 0, 0]); // drive +x
    const idle = build(2, [0, 0, 0, 0, 0]); // stay put

    const sim = new Simulation({
      world,
      foragers: [mover, idle],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: { minParentAge: 999, moveEnergyCost: 0.5 },
      startId: 3,
    });

    sim.tick();
    // The mover pays the move cost on top of base metabolism; the idle agent doesn't.
    expect(mover.agent.energy).toBeLessThan(idle.agent.energy);
  });

  it("reports the highest-fitness forager as champion and can inject a genome", () => {
    const world = grasslandWorld(6, 6);
    const young = idleForager(1, 2, 2, 10);
    const old = idleForager(2, 4, 4, 80); // older => fitter
    const sim = new Simulation({
      world,
      foragers: [young, old],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: { minParentAge: 999 },
      startId: 3,
    });

    expect(sim.champion?.agent.id).toBe(2);
    sim.inject(createRandomGenome(createRng(9), newTracker(), DEFAULT_TOPOLOGY));
    expect(sim.foragers.length).toBe(3);
  });

  it("tracks at least one species once a population exists", () => {
    const world = grasslandWorld(6, 6);
    const sim = new Simulation({
      world,
      foragers: [idleForager(1, 2, 2, 60), idleForager(2, 4, 4, 60)],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: BIRTH_CONFIG,
      startId: 3,
    });

    sim.tick();
    expect(sim.speciesCount).toBeGreaterThanOrEqual(1);
  });

  it("reseeds fresh foragers when the population dies out", () => {
    const world = grasslandWorld(8, 8);
    const sim = new Simulation({
      world,
      foragers: [],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: { ...BIRTH_CONFIG, reseedCount: 5 },
      startId: 1,
    });

    sim.tick();
    expect(sim.foragers.length).toBe(5);
  });

  it("wraps an agent that steps off an edge to the opposite edge", () => {
    const world = grasslandWorld(6, 6);
    const walker = createForager({
      id: 1,
      x: 5,
      y: 0,
      genome: createRandomGenome(createRng(1), newTracker(), DEFAULT_TOPOLOGY),
    });
    // Always drive +x at exactly one tile/tick: [moveX, moveY, eat, drink, mate].
    const mover: Forager = {
      ...walker,
      brain: fixedBrain([1, 0, 0, 0, 0, 0]),
      traits: { ...walker.traits, maxSpeed: 1 },
    };
    const sim = new Simulation({
      world,
      foragers: [mover],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: { minParentAge: 999 }, // keep the birth manager out of this test
      startId: 2,
    });

    sim.tick();
    expect(mover.agent.x).toBe(0); // wrapped from x=5 (width 6) past the right edge
    expect(mover.agent.y).toBe(0);
  });

  it("lets two nearby adult well-fed agents breed naturally via OUT_MATE and pay energy", () => {
    const world = grasslandWorld(8, 8);
    const makeReady = (id: number, x: number, y: number): Forager => {
      const genome = createRandomGenome(createRng(id), newTracker(), DEFAULT_TOPOLOGY);
      const base = createForager({ id, x, y, genome, energy: 90, hydration: 90 });
      base.agent.age = 120;
      return { ...base, brain: fixedBrain([0, 0, 0, 0, 1, 0]) }; // strong breed desire
    };
    const a = makeReady(1, 3, 3);
    const b = makeReady(2, 4, 3);

    const sim = new Simulation({
      world,
      foragers: [a, b],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: { minPopulation: 0, carryingCapacity: 10 }, // rescue off: only natural mating
      startId: 3,
    });

    sim.tick();
    expect(sim.naturalBirths).toBe(1);
    expect(sim.rescueBirths).toBe(0);
    expect(sim.foragers.length).toBe(3);
    expect(a.naturalOffspring).toBe(1);
    expect(b.naturalOffspring).toBe(1);
    expect(a.mateCooldown).toBeGreaterThan(0);
    expect(a.agent.energy).toBeLessThan(75); // paid mateEnergyCost
    expect(sim.foragers[2]!.generation).toBe(1);
  });

  it("prevents starving agents from breeding naturally even with high OUT_MATE", () => {
    const world = grasslandWorld(8, 8);
    const makeHungry = (id: number, x: number, y: number): Forager => {
      const genome = createRandomGenome(createRng(id), newTracker(), DEFAULT_TOPOLOGY);
      const base = createForager({ id, x, y, genome, energy: 20, hydration: 90 });
      base.agent.age = 120;
      return { ...base, brain: fixedBrain([0, 0, 0, 0, 1, 0]) };
    };
    const sim = new Simulation({
      world,
      foragers: [makeHungry(1, 3, 3), makeHungry(2, 4, 3)],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: { minPopulation: 0, carryingCapacity: 10 },
      startId: 3,
    });

    sim.tick();
    expect(sim.naturalBirths).toBe(0);
    expect(sim.foragers.length).toBe(2);
  });

  it("charges attackEnergyCost even when an attack misses (no target in range)", () => {
    const world = grasslandWorld(8, 8);
    const make = (id: number, outputs: number[]): Forager => {
      const genome = createRandomGenome(createRng(id), newTracker(), DEFAULT_TOPOLOGY);
      const base = createForager({ id, x: 2, y: 2, genome, energy: 80 });
      return {
        ...base,
        brain: fixedBrain(outputs),
        traits: { ...base.traits, metabolism: 1, size: 1, sightRadius: 3 },
      };
    };
    const whiffing = make(1, [0, 0, 0, 0, 0, 1]); // attacks empty air
    const calm = make(2, [0, 0, 0, 0, 0, 0]);
    calm.agent.x = 6; // far outside attack range
    calm.agent.y = 6;

    const sim = new Simulation({
      world,
      foragers: [whiffing, calm],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: { minPopulation: 0, attackEnergyCost: 3 },
      startId: 3,
    });

    sim.tick();
    expect(whiffing.agent.energy).toBeLessThan(calm.agent.energy - 2);
  });

  it("evolves foraging and natural breeding beyond un-evolved random brains", () => {
    const sim = createSimulation({
      seed: 4,
      width: 64,
      height: 64,
      population: 60,
      config: { carryingCapacity: 120, minPopulation: 40, minCarnivores: 8 },
    });
    for (let i = 0; i < 2000; i++) {
      sim.tick();
    }
    const n = sim.foragers.length;
    const avgFood = sim.foragers.reduce((s, f) => s + f.foodEaten + f.meatEaten, 0) / n;
    expect(n).toBeGreaterThanOrEqual(40);
    expect(avgFood).toBeGreaterThan(35);
    expect(sim.naturalBirths).toBeGreaterThan(15);
    expect(sim.speciesCount).toBeGreaterThanOrEqual(1);
    expect(sim.speciesCount).toBeLessThan(35); // no per-tick speciation explosion
  });

  it("enforces diet specialization (carnivores digest little plant food, deal lethal bites + kill bonus)", () => {
    const world = grasslandWorld(8, 8);
    const makeWithDiet = (id: number, x: number, y: number, carnivory: number, outputs: number[]) => {
      const genome = createRandomGenome(createRng(id), newTracker(), DEFAULT_TOPOLOGY);
      genome.body[4] = carnivory;
      const base = createForager({ id, x, y, genome, energy: 50, hydration: 50 });
      return {
        ...base,
        brain: fixedBrain(outputs),
        traits: { ...base.traits, size: 1, metabolism: 1, carnivory },
      };
    };

    const herb = makeWithDiet(1, 2, 2, 0, [0, 0, 1, 0, 0, 0]); // eats grass
    const carnGrazer = makeWithDiet(2, 6, 6, 1, [0, 0, 1, 0, 0, 0]); // tries to eat grass
    const hunter = makeWithDiet(3, 4, 4, 1, [0, 0, 0, 0, 0, 1]); // attacks prey
    const prey = makeWithDiet(4, 5, 4, 0, [0, 0, 0, 0, 0, 0]);
    prey.agent.health = 20; // one bite kills prey

    const sim = new Simulation({
      world,
      foragers: [herb, carnGrazer, hunter, prey],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: { minPopulation: 0, minCarnivores: 0 },
      startId: 5,
    });

    sim.tick();
    expect(herb.foodEaten).toBeGreaterThan(carnGrazer.foodEaten * 5);
    expect(hunter.kills).toBe(1);
    expect(sim.totalKills).toBe(1);
    expect(hunter.meatEaten).toBeGreaterThan(20);
    expect(hunter.agent.hydration).toBeGreaterThan(50); // carcass hydration bonus
  });

  it("blocks natural mating between incompatible diets (assortative speciation)", () => {
    const world = grasslandWorld(8, 8);
    const makeReady = (id: number, x: number, y: number, carnivory: number): Forager => {
      const genome = createRandomGenome(createRng(id), newTracker(), DEFAULT_TOPOLOGY);
      genome.body[4] = carnivory;
      const base = createForager({ id, x, y, genome, energy: 90, hydration: 90 });
      base.agent.age = 120;
      return { ...base, brain: fixedBrain([0, 0, 0, 0, 1, 0]) };
    };
    const sim = new Simulation({
      world,
      foragers: [makeReady(1, 3, 3, 0.05), makeReady(2, 4, 3, 0.95)],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: { minPopulation: 0, minCarnivores: 0, carryingCapacity: 10 },
      startId: 3,
    });

    sim.tick();
    expect(sim.naturalBirths).toBe(0);
  });

  it("round-trips Simulation.toSnapshot / fromSnapshot with bit-for-bit deterministic continuation", () => {
    const simA = createSimulation({
      seed: 19,
      width: 32,
      height: 32,
      population: 20,
      config: { carryingCapacity: 40, minPopulation: 15, minCarnivores: 4 },
    });
    for (let i = 0; i < 60; i++) simA.tick();

    const restored = Simulation.fromSnapshot(structuredClone(simA.toSnapshot()));
    for (let i = 0; i < 30; i++) {
      simA.tick();
      restored.tick();
    }
    expect(restored.tickCount).toBe(simA.tickCount);
    expect(restored.totalBirths).toBe(simA.totalBirths);
    expect(restored.totalDeaths).toBe(simA.totalDeaths);
    expect(restored.totalKills).toBe(simA.totalKills);
    expect(restored.foragers.map((f) => [f.agent.id, f.agent.x, f.agent.y, f.agent.energy])).toEqual(
      simA.foragers.map((f) => [f.agent.id, f.agent.x, f.agent.y, f.agent.energy]),
    );
  });

  it("pauses movement when taking a real bite and penalizes whiffed eat/mate calls", () => {
    const world = grasslandWorld(10, 10);
    world.tileAt(6, 5).food = 0; // bare tile for the whiffer

    const makeAgent = (id: number, x: number, y: number, outputs: number[]): Forager => {
      const genome = createRandomGenome(createRng(1), newTracker(), DEFAULT_TOPOLOGY);
      genome.body[4] = 0.05; // herbivore
      const base = createForager({ id, x, y, genome, energy: 60, hydration: 80 });
      base.agent.age = 10; // juvenile (ineligible to breed)
      return {
        ...base,
        brain: fixedBrain(outputs),
        traits: { ...base.traits, maxSpeed: 1, size: 1, sightRadius: 5, metabolism: 1, carnivory: 0.05 },
      };
    };

    // Grazer stands on lush grass and presses moveX + eat: eats real food and pauses in place.
    const grazer = makeAgent(1, 2, 5, [1, 0, 1, 0, 0, 0]);
    // Whiffer stands on bare tile and presses eat + breed while juvenile.
    const whiffer = makeAgent(2, 6, 5, [0, 0, 1, 0, 1, 0]);
    // Calm baseline on identical stats presses nothing.
    const calm = makeAgent(3, 8, 5, [0, 0, 0, 0, 0, 0]);

    const sim = new Simulation({
      world,
      foragers: [grazer, whiffer, calm],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: { minPopulation: 0, minCarnivores: 0, actionEnergyCost: 0.5, mateCallEnergyCost: 0.2 },
      startId: 4,
    });

    sim.tick();
    expect(grazer.foodEaten).toBeGreaterThan(5);
    expect(grazer.agent.x).toBe(2); // paused while eating real food (no sprint-grazing)
    expect(whiffer.agent.energy).toBeLessThan(calm.agent.energy - 0.6); // paid eat whiff + mate call cost
  });

  it("charges higher passive maintenance for bloated brains than lean ones", () => {
    const world = grasslandWorld(8, 8);
    const leanGenome = createRandomGenome(createRng(1), newTracker(), {
      inputs: DEFAULT_TOPOLOGY.inputs,
      outputs: DEFAULT_TOPOLOGY.outputs,
      hiddenLayers: [],
    });
    const bigGenome = createRandomGenome(createRng(1), newTracker(), {
      inputs: DEFAULT_TOPOLOGY.inputs,
      outputs: DEFAULT_TOPOLOGY.outputs,
      hiddenLayers: [12, 8],
      skipDensity: 1,
    });
    const makeSameBody = (id: number, x: number, genome: typeof leanGenome): Forager => {
      const base = createForager({ id, x, y: 4, genome, energy: 80, hydration: 80 });
      return {
        ...base,
        brain: fixedBrain([0, 0, 0, 0, 0, 0]),
        traits: { maxSpeed: 1, size: 1, sightRadius: 5, metabolism: 1, carnivory: 0.2 },
      };
    };
    const lean = makeSameBody(1, 2, leanGenome);
    const big = makeSameBody(2, 6, bigGenome);

    const sim = new Simulation({
      world,
      foragers: [lean, big],
      rng: createRng(1),
      tracker: newTracker(),
      topology: DEFAULT_TOPOLOGY,
      config: { minPopulation: 0, minCarnivores: 0 },
      startId: 3,
    });

    for (let i = 0; i < 10; i++) sim.tick();
    expect(big.agent.energy).toBeLessThan(lean.agent.energy);
  });
});
