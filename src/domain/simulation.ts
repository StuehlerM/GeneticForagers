import {
  type Agent,
  attack,
  drink,
  eat,
  isDead,
  MAX_ENERGY,
  MAX_HYDRATION,
  metabolize,
  spendEnergy,
} from "./agent";
import {
  attackDamageMultiplier,
  CARNIVORE_MIN_CARNIVORY,
  HERBIVORE_MAX_CARNIVORY,
  meatEnergyMultiplier,
  plantEfficiency,
  TRAIT_RANGES,
} from "./body";
import { DEFAULT_TOPOLOGY, initialHiddenCount, type Topology } from "./brain";
import {
  DEFAULT_ENVIRONMENT,
  type EnvironmentState,
  environmentAt,
} from "./environment";
import { rouletteSelect, tournamentSelect } from "./fitness";
import { createForager, type Forager } from "./forager";
import type { Genome } from "./genome";
import {
  createRandomGenome,
  DEFAULT_MUTATION_RATE,
  DEFAULT_MUTATION_STRENGTH,
  reproduce,
} from "./genome";
import {
  createInnovationTracker,
  type InnovationSnapshot,
  type InnovationTracker,
  restoreInnovationTracker,
} from "./neat/innovation";
import { firstHiddenNodeId } from "./neat/neatGenome";
import { SpeciesRegistry, type SpeciesSnapshot } from "./neat/speciation";
import {
  CARNIVORE_MATE_SCENT_MULTIPLIER,
  MATE_SCENT_MULTIPLIER,
  nearestKPerception,
  type PerceivedEntity,
  PREDATOR_PREY_SIGHT_MULTIPLIER,
} from "./perception";
import { createRng, type Rng } from "./rng";
import { toroidalDelta } from "./torus";
import { generateWorld, type Tile, World } from "./world";

const OUT_MOVE_X = 0;
const OUT_MOVE_Y = 1;
const OUT_EAT = 2;
const OUT_DRINK = 3;
const OUT_MATE = 4;
const OUT_ATTACK = 5;

const ATTACK_RANGE = 1; // Chebyshev tiles at which an herbivore/omnivore attack lands.
const CARNIVORE_POUNCE_RANGE = 2; // Dedicated carnivores can pounce from 2 tiles away.
const MAX_SPAWN_TRIES = 1000;
const SPATIAL_CELL_SIZE = 16;
const TOURNAMENT_SIZE = 4;
const INTERSPECIES_MATE_RATE = 0.1;
const SIGHT_MAINTENANCE_PER_TILE = 0.002;
const SIZE_MAINTENANCE_COST = 0.04;
const SPEED_MAINTENANCE_PER_UNIT = 0.012;
const BRAIN_HIDDEN_NODE_COST = 0.0015;
const BRAIN_CONNECTION_COST = 0.00018;
const WHIFF_SPEED_MULTIPLIER = 0.3;
const MIN_MEANINGFUL_BITE = 1;
const MIN_MEANINGFUL_DRINK = 2;
const INITIAL_START_ENERGY = 80;
const INITIAL_START_HYDRATION = 80;
const ARMED_CARNIVORE_THRESHOLD = 0.5;
const CARNIVORE_COUNTER_DAMAGE_RATIO = 0.35;
const CARNIVORE_GENE_INDEX = 4;

export interface SimulationConfig {
  readonly actionThreshold: number;
  readonly moveThreshold: number;
  /** Minimum `OUT_MATE` output to initiate biological breeding. */
  readonly mateThreshold: number;
  /** Minimum `OUT_MATE` output for a nearby partner to accept breeding. */
  readonly mateReceptiveThreshold: number;
  /** Minimum age before an agent can biologically breed. */
  readonly adultAge: number;
  /** Minimum energy required for biological breeding. */
  readonly mateEnergyMin: number;
  /** Minimum hydration required for biological breeding. */
  readonly mateHydrationMin: number;
  /** Energy paid by each parent when breeding naturally. */
  readonly mateEnergyCost: number;
  /** Hydration paid by each parent when breeding naturally. */
  readonly mateHydrationCost: number;
  /** Base ticks between biological matings (shorter for higher metabolism). */
  readonly mateCooldown: number;
  /** Maximum Chebyshev tile distance between two agents that breed naturally. */
  readonly mateRange: number;
  /** Maximum carnivory difference allowed between natural mates (assortative mating). */
  readonly maxMateDietDiff: number;
  /** Starting energy for naturally born offspring. */
  readonly childStartEnergy: number;
  /** Starting hydration for naturally born offspring. */
  readonly childStartHydration: number;
  /** Energy spent per tile moved, before body-size and speed scaling. */
  readonly moveEnergyCost: number;
  /** Energy cost for whiffed eat/drink attempts (discourages blind spamming). */
  readonly actionEnergyCost: number;
  /** Energy cost for broadcasting a mating call (`OUT_MATE`) without breeding. */
  readonly mateCallEnergyCost: number;
  /** Multiplier on passive sensory, muscle, mass, and neural maintenance costs. */
  readonly traitMaintenanceScale: number;
  /** Attack damage at equal size (scaled by carnivory and size ratio). */
  readonly attackBaseDamage: number;
  /** Base fraction of attack damage returned as energy (scaled by carnivory). */
  readonly attackEnergyGain: number;
  /** Energy an attacker spends per attack attempt (paid on hit or miss). */
  readonly attackEnergyCost: number;
  /** Bonus carcass energy awarded to a carnivore upon killing prey. */
  readonly killEnergyBonus: number;
  /** Bonus carcass hydration awarded to a carnivore upon killing prey. */
  readonly killHydrationBonus: number;
  /** Minimum age before a forager may be chosen as a rescue parent. */
  readonly minParentAge: number;
  /** Maximum population allowed in the world. */
  readonly carryingCapacity: number;
  /**
   * Floor below which evolutionary rtNEAT rescue steps in to prevent extinction
   * while early generations learn to eat, drink, hunt, and breed on their own.
   * Above this floor, 100% of births come from agent-driven biological mating.
   */
  readonly minPopulation: number;
  /**
   * Dedicated niche floor for carnivores (`carnivory > 0.65`) while predators
   * learn to hunt and breed naturally (only activates when total carrying
   * capacity allows a multi-trophic ecosystem). Turns off automatically once
   * carnivore natural breeding sustains itself above this floor.
   */
  readonly minCarnivores: number;
  /** Maximum rescue offspring created per tick while below `minPopulation`. */
  readonly birthsPerTick: number;
  /** Fitness bonus per unit of plant or meat energy eaten. */
  readonly foodFitnessWeight: number;
  /** Fitness bonus per unit of water drunk. */
  readonly waterFitnessWeight: number;
  /** Fitness bonus per naturally conceived offspring. */
  readonly offspringFitnessWeight: number;
  /** How many random foragers to inject if the population dies out entirely. */
  readonly reseedCount: number;
  /** Initial NEAT compatibility threshold for speciation. */
  readonly speciationThreshold: number;
  /** Ticks between full population re-speciation + threshold adjustments. */
  readonly speciationInterval: number;
  /** Species count the dynamic threshold aims for. */
  readonly targetSpeciesCount: number;
  readonly mutationRate: number;
  readonly mutationStrength: number;
}

export const DEFAULT_CONFIG: SimulationConfig = {
  actionThreshold: 0.2,
  moveThreshold: 0.25,
  mateThreshold: 0.2,
  mateReceptiveThreshold: 0.0,
  adultAge: 80,
  mateEnergyMin: 50,
  mateHydrationMin: 40,
  mateEnergyCost: 20,
  mateHydrationCost: 10,
  mateCooldown: 50,
  mateRange: 3,
  maxMateDietDiff: 0.45,
  childStartEnergy: 55,
  childStartHydration: 60,
  moveEnergyCost: 0.05,
  actionEnergyCost: 0.25,
  mateCallEnergyCost: 0.04,
  traitMaintenanceScale: 1,
  attackBaseDamage: 16,
  attackEnergyGain: 0.9,
  attackEnergyCost: 1.0,
  killEnergyBonus: 28,
  killHydrationBonus: 16,
  minParentAge: 50,
  carryingCapacity: 320,
  minPopulation: 100,
  minCarnivores: 12,
  birthsPerTick: 2,
  foodFitnessWeight: 3,
  waterFitnessWeight: 2,
  offspringFitnessWeight: 180,
  reseedCount: 8,
  speciationThreshold: 0.8,
  speciationInterval: 25,
  targetSpeciesCount: 8,
  mutationRate: DEFAULT_MUTATION_RATE,
  mutationStrength: DEFAULT_MUTATION_STRENGTH,
};

export interface SimulationInit {
  readonly world: World;
  readonly foragers: Forager[];
  readonly rng: Rng;
  readonly tracker: InnovationTracker;
  readonly topology: Topology;
  readonly startId: number;
  readonly config?: Partial<SimulationConfig>;
}

export interface CreateSimulationOptions {
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly population: number;
  readonly topology?: Topology;
  readonly config?: Partial<SimulationConfig>;
}

/** Plain structured-cloneable snapshot of a complete simulation for Web Workers. */
export interface SimulationSnapshot {
  readonly world: {
    readonly width: number;
    readonly height: number;
    readonly tiles: readonly Tile[];
  };
  readonly foragers: readonly {
    readonly agent: Agent;
    readonly genome: Genome;
    readonly moveAccumulator: number;
    readonly mateCooldown: number;
    readonly foodEaten: number;
    readonly meatEaten: number;
    readonly kills: number;
    readonly waterDrunk: number;
    readonly offspring: number;
    readonly naturalOffspring: number;
    readonly generation: number;
    readonly lastOutputs: readonly number[];
    readonly bredThisTick: boolean;
    readonly attackedThisTick: boolean;
  }[];
  readonly rngState: number;
  readonly tracker: InnovationSnapshot;
  readonly species: SpeciesSnapshot;
  readonly topology: Topology;
  readonly config: SimulationConfig;
  readonly nextId: number;
  readonly ticks: number;
  readonly births: number;
  readonly naturalBirths: number;
  readonly rescueBirths: number;
  readonly deaths: number;
  readonly kills: number;
}

/** Decides a single-tile step from movement outputs and a dead-zone threshold. */
export function chooseStep(
  moveX: number,
  moveY: number,
  threshold: number,
): { dx: number; dy: number } {
  return {
    dx: Math.abs(moveX) > threshold ? Math.sign(moveX) : 0,
    dy: Math.abs(moveY) > threshold ? Math.sign(moveY) : 0,
  };
}

/** Builds a world and a random starting population from a seed. */
export function createSimulation(options: CreateSimulationOptions): Simulation {
  const topology = options.topology ?? DEFAULT_TOPOLOGY;
  const rng = createRng(options.seed);
  const tracker = createInnovationTracker(
    firstHiddenNodeId(topology.inputs, topology.outputs) + initialHiddenCount(topology),
  );
  const world = generateWorld({
    seed: options.seed,
    width: options.width,
    height: options.height,
  });

  const foragers: Forager[] = [];
  let nextId = 1;
  for (let i = 0; i < options.population; i++) {
    const spot = randomPassable(world, rng);
    const genome = createRandomGenome(rng, tracker, topology);
    foragers.push(
      createForager({
        id: nextId++,
        ...spot,
        genome,
        energy: INITIAL_START_ENERGY,
        hydration: INITIAL_START_HYDRATION,
      }),
    );
  }

  const init: SimulationInit = {
    world,
    foragers,
    rng,
    tracker,
    topology,
    startId: nextId,
    ...(options.config ? { config: options.config } : {}),
  };
  return new Simulation(init);
}

/** Owns the world and population, advancing them one deterministic tick at a time. */
export class Simulation {
  readonly world: World;
  private readonly config: SimulationConfig;
  private readonly tracker: InnovationTracker;
  private readonly topology: Topology;
  private readonly rng: Rng;
  private species: SpeciesRegistry;
  private population: Forager[];
  private env: EnvironmentState = environmentAt(0, DEFAULT_ENVIRONMENT);
  private nextId: number;
  private ticks = 0;
  private births = 0;
  private naturalBirthCount = 0;
  private rescueBirthCount = 0;
  private deaths = 0;
  private killCount = 0;

  constructor(init: SimulationInit) {
    this.world = init.world;
    this.population = init.foragers;
    this.rng = init.rng;
    this.tracker = init.tracker;
    this.topology = init.topology;
    this.nextId = init.startId;
    this.config = { ...DEFAULT_CONFIG, ...init.config };
    this.species = new SpeciesRegistry(this.config.speciationThreshold);
    if (this.population.length > 0) {
      this.speciatePopulation(false);
    }
  }

  /** Restores a full simulation losslessly from a snapshot (e.g. Web Worker transfer). */
  static fromSnapshot(snap: SimulationSnapshot): Simulation {
    const tiles: Tile[] = snap.world.tiles.map((t) =>
      t.fertility !== undefined
        ? { biome: t.biome, food: t.food, fertility: t.fertility }
        : { biome: t.biome, food: t.food },
    );
    const world = new World(snap.world.width, snap.world.height, tiles);
    const foragers: Forager[] = snap.foragers.map((saved) => {
      const f = createForager({
        id: saved.agent.id,
        x: saved.agent.x,
        y: saved.agent.y,
        genome: saved.genome,
        energy: saved.agent.energy,
        hydration: saved.agent.hydration,
        generation: saved.generation,
      });
      f.agent.health = saved.agent.health;
      f.agent.age = saved.agent.age;
      f.agent.metabolism = saved.agent.metabolism;
      f.moveAccumulator = saved.moveAccumulator;
      f.mateCooldown = saved.mateCooldown;
      f.foodEaten = saved.foodEaten;
      f.meatEaten = saved.meatEaten;
      f.kills = saved.kills;
      f.waterDrunk = saved.waterDrunk;
      f.offspring = saved.offspring;
      f.naturalOffspring = saved.naturalOffspring;
      f.lastOutputs = [...saved.lastOutputs];
      f.bredThisTick = saved.bredThisTick;
      f.attackedThisTick = saved.attackedThisTick;
      return f;
    });

    const sim = new Simulation({
      world,
      foragers,
      rng: createRng(snap.rngState),
      tracker: restoreInnovationTracker(snap.tracker),
      topology: snap.topology,
      startId: snap.nextId,
      config: snap.config,
    });
    sim.species = SpeciesRegistry.fromSnapshot(snap.species);
    sim.ticks = snap.ticks;
    sim.births = snap.births;
    sim.naturalBirthCount = snap.naturalBirths;
    sim.rescueBirthCount = snap.rescueBirths;
    sim.deaths = snap.deaths;
    sim.killCount = snap.kills;
    sim.env = environmentAt(snap.ticks, DEFAULT_ENVIRONMENT);
    return sim;
  }

  /** Serializes complete simulation state for lossless Web Worker transfer. */
  toSnapshot(): SimulationSnapshot {
    return {
      world: {
        width: this.world.width,
        height: this.world.height,
        tiles: this.world.tiles.map((t) =>
          t.fertility !== undefined
            ? { biome: t.biome, food: t.food, fertility: t.fertility }
            : { biome: t.biome, food: t.food },
        ),
      },
      foragers: this.population.map((f) => ({
        agent: { ...f.agent },
        genome: f.genome,
        moveAccumulator: f.moveAccumulator,
        mateCooldown: f.mateCooldown,
        foodEaten: f.foodEaten,
        meatEaten: f.meatEaten,
        kills: f.kills,
        waterDrunk: f.waterDrunk,
        offspring: f.offspring,
        naturalOffspring: f.naturalOffspring,
        generation: f.generation,
        lastOutputs: [...f.lastOutputs],
        bredThisTick: f.bredThisTick,
        attackedThisTick: f.attackedThisTick,
      })),
      rngState: this.rng.getState(),
      tracker: this.tracker.snapshot(),
      species: this.species.snapshot(),
      topology: this.topology,
      config: this.config,
      nextId: this.nextId,
      ticks: this.ticks,
      births: this.births,
      naturalBirths: this.naturalBirthCount,
      rescueBirths: this.rescueBirthCount,
      deaths: this.deaths,
      kills: this.killCount,
    };
  }

  get foragers(): readonly Forager[] {
    return this.population;
  }

  get tickCount(): number {
    return this.ticks;
  }

  get totalBirths(): number {
    return this.births;
  }

  get naturalBirths(): number {
    return this.naturalBirthCount;
  }

  get rescueBirths(): number {
    return this.rescueBirthCount;
  }

  get totalDeaths(): number {
    return this.deaths;
  }

  get totalKills(): number {
    return this.killCount;
  }

  get speciesCount(): number {
    return this.species.count;
  }

  /** Current time-of-day / season state (for HUD + sight/regrowth effects). */
  get environment(): EnvironmentState {
    return this.env;
  }

  /** Species id currently assigned to an agent, or undefined if unspeciated. */
  speciesOf(agentId: number): number | undefined {
    return this.species.assignmentOf(agentId);
  }

  /** Returns the fitness score of a forager under this simulation's weights. */
  fitnessOf(forager: Forager): number {
    return (
      forager.agent.age +
      this.config.foodFitnessWeight * (forager.foodEaten + forager.meatEaten) +
      this.config.waterFitnessWeight * forager.waterDrunk +
      this.config.offspringFitnessWeight * forager.naturalOffspring
    );
  }

  /** True when a forager meets biological prerequisites to mate. */
  isMateReady(forager: Forager): boolean {
    const a = forager.agent;
    return (
      !isDead(a) &&
      a.age >= this.config.adultAge &&
      forager.mateCooldown <= 0 &&
      a.energy >= this.config.mateEnergyMin &&
      a.hydration >= this.config.mateHydrationMin
    );
  }

  /** True when two foragers have ecologically compatible diets for natural mating. */
  areDietsCompatible(a: Forager, b: Forager): boolean {
    return Math.abs(a.traits.carnivory - b.traits.carnivory) <= this.config.maxMateDietDiff;
  }

  /** The living forager with the highest fitness, or undefined if none. */
  get champion(): Forager | undefined {
    let best: Forager | undefined;
    let bestFitness = Number.NEGATIVE_INFINITY;
    for (const forager of this.population) {
      const value = this.fitnessOf(forager);
      if (value > bestFitness) {
        bestFitness = value;
        best = forager;
      }
    }
    return best;
  }

  /** Adds a forager built from an imported genome at a random passable tile. */
  inject(genome: Genome): void {
    const spot = randomPassable(this.world, this.rng);
    const created = createForager({ id: this.nextId++, ...spot, genome });
    this.population.push(created);
    this.species.assign({
      id: created.agent.id,
      genome: created.genome.brain,
      fitness: this.fitnessOf(created),
    });
  }

  tick(): void {
    this.env = environmentAt(this.ticks, DEFAULT_ENVIRONMENT);
    this.world.regrow(this.env.regrowMultiplier);

    for (const forager of this.population) {
      forager.bredThisTick = false;
      forager.attackedThisTick = false;
      if (forager.mateCooldown > 0) {
        forager.mateCooldown -= 1;
      }
    }

    const spatial = buildSpatialGrid(this.world, this.population);
    const readyForagers = this.population.filter((f) => this.isMateReady(f));
    const mateSpatial = buildSpatialGrid(this.world, readyForagers);

    for (const forager of this.population) {
      if (isDead(forager.agent)) {
        continue;
      }
      this.act(forager, spatial, mateSpatial);
      metabolize(forager.agent);
      this.applyTraitMaintenance(forager);
    }

    // Natural biological mating runs after every living agent has moved and
    // evaluated its brain outputs for this tick so both partners have fresh intent.
    this.naturalMateStep();
    this.chargeUnrequitedMateCalls();

    this.rescueStep();
    this.cullDead();

    if (this.ticks % this.config.speciationInterval === 0 && this.population.length > 0) {
      this.speciatePopulation(true);
    }

    this.ticks += 1;
  }

  private act(
    forager: Forager,
    spatial: SpatialGrid,
    mateSpatial: SpatialGrid,
  ): void {
    const sightRadius = forager.traits.sightRadius * this.env.sightMultiplier;
    const entityRange = sightRadius * PREDATOR_PREY_SIGHT_MULTIPLIER;
    const mateScentRange =
      sightRadius *
      (forager.traits.carnivory > CARNIVORE_MIN_CARNIVORY
        ? CARNIVORE_MATE_SCENT_MULTIPLIER
        : MATE_SCENT_MULTIPLIER);
    const nearbyEntities = spatial.queryEntities(
      forager.agent.x,
      forager.agent.y,
      entityRange,
    );
    const nearbyCompatibleMates = mateSpatial.queryCompatibleMateAgents(
      forager.agent.x,
      forager.agent.y,
      mateScentRange,
      forager.traits.carnivory,
      this.config.maxMateDietDiff,
    );

    const inputs = nearestKPerception(
      forager.agent,
      this.world,
      [],
      sightRadius,
      {
        selfSize: forager.traits.size,
        mateScentRange,
        mateReady: this.isMateReady(forager),
        readyMates: nearbyCompatibleMates,
        entities: nearbyEntities,
      },
    );
    const outputs = forager.brain.decide(inputs);
    forager.lastOutputs = outputs;

    const wantsEat = (outputs[OUT_EAT] ?? 0) > this.config.actionThreshold;
    const wantsDrink = (outputs[OUT_DRINK] ?? 0) > this.config.actionThreshold;

    let pausedToFeed = false;
    let whiffedFeed = false;

    if (wantsEat) {
      const eatRateMult = 0.5 + 0.5 * forager.traits.metabolism;
      const digestEff = plantEfficiency(forager.traits.carnivory);
      const eaten = eat(forager.agent, this.world, eatRateMult, digestEff);
      forager.foodEaten += eaten;
      if (eaten >= MIN_MEANINGFUL_BITE) {
        pausedToFeed = true;
      } else {
        whiffedFeed = true;
        if (this.config.actionEnergyCost > 0) {
          spendEnergy(forager.agent, this.config.actionEnergyCost);
        }
      }
    }

    if (wantsDrink) {
      const drunk = drink(forager.agent, this.world);
      forager.waterDrunk += drunk;
      if (drunk >= MIN_MEANINGFUL_DRINK) {
        pausedToFeed = true;
      } else {
        whiffedFeed = true;
        if (this.config.actionEnergyCost > 0) {
          spendEnergy(forager.agent, this.config.actionEnergyCost);
        }
      }
    }

    // Biological grazing/drinking stance: taking a real bite or drink pauses
    // locomotion for this tick (preventing sprint-grazing), while whiffed eat/
    // drink on bare clearings or a full stomach drains energy and slows speed.
    if (!pausedToFeed) {
      const speedScale = whiffedFeed ? WHIFF_SPEED_MULTIPLIER : 1;
      this.move(forager, outputs[OUT_MOVE_X] ?? 0, outputs[OUT_MOVE_Y] ?? 0, speedScale);
    }

    if ((outputs[OUT_ATTACK] ?? 0) > this.config.actionThreshold) {
      this.attackStep(forager, spatial);
    }
  }

  /**
   * Biological trade-off costs for large sight radius, body mass, fast-twitch
   * speed musculature, and active neural tissue (parsimony pressure against
   * neutral structural bloat).
   */
  private applyTraitMaintenance(forager: Forager): void {
    if (this.config.traitMaintenanceScale <= 0) {
      return;
    }
    const sightExtra = Math.max(0, forager.traits.sightRadius - TRAIT_RANGES.sightRadius.min);
    const sizeExtra = Math.max(0, forager.traits.size - TRAIT_RANGES.size.min);
    const speedExtra = Math.max(0, forager.traits.maxSpeed - TRAIT_RANGES.maxSpeed.min);
    const brainCost =
      forager.hiddenNodeCount * BRAIN_HIDDEN_NODE_COST +
      forager.enabledConnectionCount * BRAIN_CONNECTION_COST;
    const cost =
      (sightExtra * SIGHT_MAINTENANCE_PER_TILE +
        sizeExtra * SIZE_MAINTENANCE_COST +
        speedExtra * SPEED_MAINTENANCE_PER_UNIT +
        brainCost) *
      this.config.traitMaintenanceScale;
    if (cost > 0) {
      spendEnergy(forager.agent, cost);
    }
  }

  /**
   * Agent-driven biological reproduction: two nearby, diet-compatible, well-fed
   * adult agents whose neural networks express mating intent pay energy and
   * hydration to produce an offspring via NEAT crossover + mutation.
   * Non-carnivores respect a soft ceiling (~82% of carryingCapacity when
   * `minCarnivores > 0`) so grazing herds cannot artificially lock carnivores
   * out of the global population cap when prey is abundant.
   */
  private naturalMateStep(): void {
    if (this.population.length >= this.config.carryingCapacity) {
      return;
    }
    const spatial = buildSpatialGrid(this.world, this.population);
    const newborns: Forager[] = [];
    const reservePredatorHeadroom =
      this.config.minCarnivores > 0 && this.config.carryingCapacity >= 60;
    const nonCarnivoreCap = reservePredatorHeadroom
      ? Math.max(
          1,
          this.config.carryingCapacity -
            Math.max(this.config.minCarnivores * 2, Math.floor(this.config.carryingCapacity * 0.2)),
        )
      : this.config.carryingCapacity;
    let nonCarnivoreCount = this.population.reduce(
      (sum, f) => sum + (f.traits.carnivory <= CARNIVORE_MIN_CARNIVORY ? 1 : 0),
      0,
    );

    for (const parentA of this.population) {
      if (this.population.length + newborns.length >= this.config.carryingCapacity) {
        break;
      }
      if (!this.isMateReady(parentA)) {
        continue;
      }
      if ((parentA.lastOutputs[OUT_MATE] ?? 0) <= this.config.mateThreshold) {
        continue;
      }
      const isCarnivorePair = parentA.traits.carnivory > CARNIVORE_MIN_CARNIVORY;
      if (!isCarnivorePair && nonCarnivoreCount >= nonCarnivoreCap) {
        continue;
      }

      const partner = this.findMatePartner(parentA, spatial);
      if (!partner) {
        continue;
      }

      spendEnergy(parentA.agent, this.config.mateEnergyCost);
      spendEnergy(partner.agent, this.config.mateEnergyCost);
      parentA.agent.hydration = Math.max(
        0,
        parentA.agent.hydration - this.config.mateHydrationCost,
      );
      partner.agent.hydration = Math.max(
        0,
        partner.agent.hydration - this.config.mateHydrationCost,
      );

      parentA.mateCooldown = Math.max(
        1,
        Math.round(this.config.mateCooldown / (0.5 + 0.5 * parentA.traits.metabolism)),
      );
      partner.mateCooldown = Math.max(
        1,
        Math.round(this.config.mateCooldown / (0.5 + 0.5 * partner.traits.metabolism)),
      );

      parentA.offspring += 1;
      parentA.naturalOffspring += 1;
      parentA.bredThisTick = true;
      partner.offspring += 1;
      partner.naturalOffspring += 1;
      partner.bredThisTick = true;

      const child = this.makeChild(
        parentA,
        partner,
        this.config.childStartEnergy,
        this.config.childStartHydration,
      );
      newborns.push(child);
      if (child.traits.carnivory <= CARNIVORE_MIN_CARNIVORY) {
        nonCarnivoreCount += 1;
      }
      this.births += 1;
      this.naturalBirthCount += 1;
    }

    for (const child of newborns) {
      this.population.push(child);
      this.species.assign({
        id: child.agent.id,
        genome: child.genome.brain,
        fitness: this.fitnessOf(child),
      });
    }
  }

  /**
   * Charges energy when an ineligible agent (juvenile, hungry, thirsty, or on
   * cooldown) spams `OUT_MATE`, discouraging permanent always-on mating calls
   * while allowing fertile adults (`isMateReady`) to call for mates freely.
   */
  private chargeUnrequitedMateCalls(): void {
    if (this.config.mateCallEnergyCost <= 0) {
      return;
    }
    for (const forager of this.population) {
      if (
        !isDead(forager.agent) &&
        !forager.bredThisTick &&
        !this.isMateReady(forager) &&
        (forager.lastOutputs[OUT_MATE] ?? 0) > this.config.mateThreshold
      ) {
        spendEnergy(forager.agent, this.config.mateCallEnergyCost);
      }
    }
  }

  private findMatePartner(parentA: Forager, spatial: SpatialGrid): Forager | undefined {
    const range =
      parentA.traits.carnivory > CARNIVORE_MIN_CARNIVORY
        ? this.config.mateRange + 1
        : this.config.mateRange;
    const candidates = spatial.query(parentA.agent.x, parentA.agent.y, range);
    let best: Forager | undefined;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const other of candidates) {
      if (other === parentA || !this.isMateReady(other)) {
        continue;
      }
      if (!this.areDietsCompatible(parentA, other)) {
        continue;
      }
      if ((other.lastOutputs[OUT_MATE] ?? 0) <= this.config.mateReceptiveThreshold) {
        continue;
      }
      const dx = toroidalDelta(parentA.agent.x, other.agent.x, this.world.width);
      const dy = toroidalDelta(parentA.agent.y, other.agent.y, this.world.height);
      const chebyshev = Math.max(Math.abs(dx), Math.abs(dy));
      if (chebyshev <= range && chebyshev < bestDist) {
        bestDist = chebyshev;
        best = other;
      }
    }
    return best;
  }

  /**
   * Predation with carnivory scaling: carnivores strike harder and harvest far
   * more energy (+ carcass energy/hydration on kill), while attacking another
   * armed carnivore risks defensive counter-injury. Energy cost is always paid
   * (hit or miss) so indiscriminate attacking is selected against.
   */
  private attackStep(attacker: Forager, spatial: SpatialGrid): void {
    const target = this.nearestTarget(attacker, spatial);
    if (!target) {
      spendEnergy(attacker.agent, this.config.attackEnergyCost);
      return;
    }
    const carnivory = attacker.traits.carnivory;
    const effectiveBaseDamage =
      this.config.attackBaseDamage * attackDamageMultiplier(carnivory);
    const effectiveEnergyGain =
      this.config.attackEnergyGain * meatEnergyMultiplier(carnivory);

    const energyBefore = attacker.agent.energy;
    const damage = attack(
      attacker.agent,
      attacker.traits.size,
      target.agent,
      target.traits.size,
      {
        baseDamage: effectiveBaseDamage,
        energyGain: effectiveEnergyGain,
        energyCost: this.config.attackEnergyCost,
      },
    );
    const netMeat = Math.max(0, attacker.agent.energy - energyBefore);
    attacker.meatEaten += netMeat;
    attacker.attackedThisTick = true;

    // Kill carcass bonus (rich meat + moisture from prey).
    if (damage > 0 && target.agent.health <= 0) {
      attacker.kills += 1;
      this.killCount += 1;
      const carcassEnergy = this.config.killEnergyBonus * carnivory;
      const carcassHydration = this.config.killHydrationBonus * carnivory;
      const addedEnergy = Math.min(MAX_ENERGY - attacker.agent.energy, carcassEnergy);
      attacker.agent.energy += addedEnergy;
      attacker.meatEaten += addedEnergy;
      attacker.agent.hydration = Math.min(
        MAX_HYDRATION,
        attacker.agent.hydration + carcassHydration,
      );
    }

    // Armed carnivores inflict defensive counter-injury on attackers, creating
    // emergent selection for predators to hunt unarmed herbivores instead of each other.
    if (target.traits.carnivory > ARMED_CARNIVORE_THRESHOLD && target.agent.health > 0) {
      const counterDmg =
        this.config.attackBaseDamage *
        attackDamageMultiplier(target.traits.carnivory) *
        (target.traits.size / attacker.traits.size) *
        CARNIVORE_COUNTER_DAMAGE_RATIO;
      attacker.agent.health = Math.max(0, attacker.agent.health - counterDmg);
    }
  }

  private nearestTarget(attacker: Forager, spatial: SpatialGrid): Forager | undefined {
    const isCarnivore = attacker.traits.carnivory >= CARNIVORE_MIN_CARNIVORY;
    const range = isCarnivore ? CARNIVORE_POUNCE_RANGE : ATTACK_RANGE;
    // Allow generous spatial query margin to account for target movement within the tick.
    const candidates = spatial.query(attacker.agent.x, attacker.agent.y, range + 3);
    let best: Forager | undefined;
    let bestDist = Number.POSITIVE_INFINITY;
    let bestCarnivory = Number.POSITIVE_INFINITY;
    for (const other of candidates) {
      if (other === attacker || isDead(other.agent)) {
        continue;
      }
      // Prevent dedicated carnivores from accidentally mauling their own mate or
      // newborn cubs while approaching to breed; cannibalism only occurs if starving.
      if (
        isCarnivore &&
        other.traits.carnivory >= CARNIVORE_MIN_CARNIVORY &&
        attacker.agent.energy >= 30
      ) {
        continue;
      }
      const dx = toroidalDelta(attacker.agent.x, other.agent.x, this.world.width);
      const dy = toroidalDelta(attacker.agent.y, other.agent.y, this.world.height);
      const chebyshev = Math.max(Math.abs(dx), Math.abs(dy));
      const maxRangeForTarget =
        isCarnivore && other.traits.carnivory >= CARNIVORE_MIN_CARNIVORY
          ? ATTACK_RANGE
          : range;
      if (
        chebyshev <= maxRangeForTarget &&
        (chebyshev < bestDist ||
          (chebyshev === bestDist && other.traits.carnivory < bestCarnivory))
      ) {
        bestDist = chebyshev;
        bestCarnivory = other.traits.carnivory;
        best = other;
      }
    }
    return best;
  }

  private move(
    forager: Forager,
    moveX: number,
    moveY: number,
    speedScale = 1,
  ): void {
    forager.moveAccumulator += forager.traits.maxSpeed * speedScale;
    let steps = Math.floor(forager.moveAccumulator);
    forager.moveAccumulator -= steps;

    const { dx, dy } = chooseStep(moveX, moveY, this.config.moveThreshold);
    if (dx === 0 && dy === 0) {
      return;
    }
    const stepCost =
      this.config.moveEnergyCost *
      forager.traits.size *
      (0.5 + 0.5 * forager.traits.maxSpeed);
    while (steps-- > 0) {
      const { x: nx, y: ny } = this.world.wrap(forager.agent.x + dx, forager.agent.y + dy);
      if (!this.world.isPassable(nx, ny)) {
        break;
      }
      forager.agent.x = nx;
      forager.agent.y = ny;
      spendEnergy(forager.agent, stepCost);
    }
  }

  /**
   * Extinction-floor evolutionary rescue (rtNEAT bootstrap): ONLY fires when
   * total population drops below `minPopulation`, OR when the carnivore guild
   * drops below `minCarnivores` in a healthy prey ecosystem (so early hunting
   * lineages can evolve instead of going permanently extinct before prey boom).
   */
  private rescueStep(): void {
    if (this.population.length === 0) {
      this.reseed();
      return;
    }
    const living = this.population.filter((f) => !isDead(f.agent));
    const effectiveFloor = Math.min(this.config.minPopulation, this.config.carryingCapacity);
    const totalSlots = Math.min(
      this.config.birthsPerTick,
      effectiveFloor - living.length,
    );

    if (totalSlots > 0) {
      let eligible = living.filter((f) => f.agent.age >= this.config.minParentAge);
      // Avoid reinforcing an inverted trophic pyramid during rescue: if predators
      // already outnumber herbivores, restore the grazing base first.
      if (this.config.minCarnivores > 0 && eligible.length > 0) {
        const carnCount = living.filter(
          (f) => f.traits.carnivory > CARNIVORE_MIN_CARNIVORY,
        ).length;
        const herbCount = living.filter(
          (f) => f.traits.carnivory < HERBIVORE_MAX_CARNIVORY,
        ).length;
        if (carnCount > herbCount) {
          const nonCarn = eligible.filter(
            (f) => f.traits.carnivory <= CARNIVORE_MIN_CARNIVORY,
          );
          if (nonCarn.length > 0) {
            eligible = nonCarn;
          }
        }
      }
      if (eligible.length > 0) {
        this.spawnRescueBatch(eligible, totalSlots);
      }
    }

    // Separate predator-niche floor so carnivores aren't erased during early
    // bootstrap before prey density rises; completely silent once carnivores
    // self-sustain above `minCarnivores` (or in small test worlds / rescue-off runs).
    const carnivoreFloor =
      this.config.minPopulation > 0 &&
      this.config.carryingCapacity >= this.config.minPopulation
        ? Math.min(this.config.minCarnivores, Math.floor(this.config.carryingCapacity * 0.2))
        : 0;
    if (carnivoreFloor <= 0 || this.population.length >= this.config.carryingCapacity) {
      return;
    }

    const livingCarnivores = living.filter(
      (f) => f.traits.carnivory > CARNIVORE_MIN_CARNIVORY,
    );
    const livingHerbivores = living.filter(
      (f) => f.traits.carnivory < HERBIVORE_MAX_CARNIVORY,
    );

    // Symmetric herbivore refuge floor: if a predator boom momentarily drives
    // prey near zero, preserve a tiny refuge so herbivores can rebound as
    // obligate carnivores starve back down (sustained Lotka-Volterra cycles).
    const herbivoreRefugeFloor =
      this.config.minPopulation > 0 &&
      this.config.carryingCapacity >= this.config.minPopulation
        ? Math.min(25, Math.floor(this.config.carryingCapacity * 0.15))
        : 0;
    if (
      herbivoreRefugeFloor > 0 &&
      livingCarnivores.length >= 10 &&
      this.ticks >= this.config.minParentAge &&
      livingHerbivores.length < herbivoreRefugeFloor &&
      this.population.length < this.config.carryingCapacity
    ) {
      const eligibleHerbs = livingHerbivores.filter(
        (f) => f.agent.age >= this.config.minParentAge,
      );
      if (eligibleHerbs.length > 0) {
        this.spawnGuildRescue(eligibleHerbs, (f) => this.fitnessOf(f), [0, 0.25]);
      } else if (this.ticks % 20 === 0) {
        this.injectGuildImmigrant([0, 0.25]);
      }
    }

    if (livingCarnivores.length >= carnivoreFloor || livingHerbivores.length < 65) {
      return;
    }

    const eligibleCarnivores = livingCarnivores.filter(
      (f) => f.agent.age >= this.config.minParentAge,
    );
    if (eligibleCarnivores.length > 0) {
      this.spawnGuildRescue(
        eligibleCarnivores,
        (f) => this.carnivoreFitness(f),
        [0.75, 1.0],
      );
    } else if (this.ticks % 20 === 0) {
      this.injectGuildImmigrant([0.78, 1.0]);
    }
  }

  private spawnGuildRescue(
    eligible: readonly Forager[],
    scoreOf: (f: Forager) => number,
    dietRange: readonly [number, number],
  ): void {
    const parentA = tournamentSelect(this.rng, eligible, scoreOf, TOURNAMENT_SIZE);
    const others = eligible.filter((f) => f !== parentA);
    const parentB =
      others.length > 0
        ? tournamentSelect(this.rng, others, scoreOf, TOURNAMENT_SIZE)
        : parentA;
    const child = this.makeChild(
      parentA,
      parentB,
      INITIAL_START_ENERGY,
      INITIAL_START_HYDRATION,
    );
    const diet = child.genome.body[CARNIVORE_GENE_INDEX] ?? 0;
    if (diet < dietRange[0] || diet > dietRange[1]) {
      child.genome.body[CARNIVORE_GENE_INDEX] = this.rng.range(dietRange[0], dietRange[1]);
    }
    const normalized = createForager({
      id: child.agent.id,
      x: child.agent.x,
      y: child.agent.y,
      genome: child.genome,
      energy: INITIAL_START_ENERGY,
      hydration: INITIAL_START_HYDRATION,
      generation: child.generation,
    });
    parentA.offspring += 1;
    if (parentB !== parentA) parentB.offspring += 1;
    this.population.push(normalized);
    this.species.assign({
      id: normalized.agent.id,
      genome: normalized.genome.brain,
      fitness: this.fitnessOf(normalized),
    });
    this.births += 1;
    this.rescueBirthCount += 1;
  }

  private injectGuildImmigrant(dietRange: readonly [number, number]): void {
    const spot = randomPassable(this.world, this.rng);
    const genome = createRandomGenome(this.rng, this.tracker, this.topology);
    genome.body[CARNIVORE_GENE_INDEX] = this.rng.range(dietRange[0], dietRange[1]);
    const created = createForager({
      id: this.nextId++,
      ...spot,
      genome,
      energy: INITIAL_START_ENERGY,
      hydration: INITIAL_START_HYDRATION,
    });
    this.population.push(created);
    this.species.assign({
      id: created.agent.id,
      genome: created.genome.brain,
      fitness: this.fitnessOf(created),
    });
    this.births += 1;
    this.rescueBirthCount += 1;
  }

  private carnivoreFitness(forager: Forager): number {
    return (
      forager.agent.age +
      4 * forager.meatEaten +
      60 * forager.kills +
      this.config.waterFitnessWeight * forager.waterDrunk +
      400 * forager.naturalOffspring
    );
  }

  private spawnRescueBatch(eligible: readonly Forager[], slots: number): void {
    const groups = this.eligibleGroups(eligible);
    const newborns: Forager[] = [];
    for (let i = 0; i < slots; i++) {
      const group = rouletteSelect(this.rng, groups, (g) => g.meanFitness);
      const parentA = tournamentSelect(
        this.rng,
        group.members,
        (f) => this.fitnessOf(f),
        TOURNAMENT_SIZE,
      );
      const parentB = this.pickRescueMate(group.members, eligible, parentA);
      newborns.push(
        this.makeChild(
          parentA,
          parentB,
          INITIAL_START_ENERGY,
          INITIAL_START_HYDRATION,
        ),
      );
      parentA.offspring += 1;
      if (parentB !== parentA) {
        parentB.offspring += 1;
      }
      this.births += 1;
      this.rescueBirthCount += 1;
    }

    for (const child of newborns) {
      this.population.push(child);
      this.species.assign({
        id: child.agent.id,
        genome: child.genome.brain,
        fitness: this.fitnessOf(child),
      });
    }
  }

  private speciatePopulation(adjustThreshold: boolean): void {
    this.species.speciate(
      this.population.map((f) => ({
        id: f.agent.id,
        genome: f.genome.brain,
        fitness: this.fitnessOf(f),
      })),
    );
    if (adjustThreshold && this.population.length > 0) {
      this.species.adjustThreshold(this.config.targetSpeciesCount);
    }
  }

  /** Eligible parents grouped by species, each with its mean (shared) fitness. */
  private eligibleGroups(
    eligible: readonly Forager[],
  ): { members: Forager[]; meanFitness: number }[] {
    const bySpecies = new Map<number, Forager[]>();
    for (const forager of eligible) {
      const speciesId = this.species.assignmentOf(forager.agent.id) ?? 0;
      const members = bySpecies.get(speciesId);
      if (members) {
        members.push(forager);
      } else {
        bySpecies.set(speciesId, [forager]);
      }
    }
    return [...bySpecies.values()].map((members) => ({
      members,
      meanFitness:
        members.reduce((sum, f) => sum + this.fitnessOf(f), 0) / members.length,
    }));
  }

  /** Second rescue parent: tournament-selected within species (or occasionally across species). */
  private pickRescueMate(
    speciesMembers: readonly Forager[],
    allEligible: readonly Forager[],
    parentA: Forager,
  ): Forager {
    const pool =
      speciesMembers.length > 1 && this.rng.next() >= INTERSPECIES_MATE_RATE
        ? speciesMembers
        : allEligible;
    if (pool.length <= 1) {
      return parentA;
    }
    const others = pool.filter((f) => f !== parentA);
    if (others.length === 0) {
      return parentA;
    }
    return tournamentSelect(
      this.rng,
      others,
      (f) => this.fitnessOf(f),
      TOURNAMENT_SIZE,
    );
  }

  private reseed(): void {
    for (let i = 0; i < this.config.reseedCount; i++) {
      const spot = randomPassable(this.world, this.rng);
      const genome = createRandomGenome(this.rng, this.tracker, this.topology);
      const created = createForager({
        id: this.nextId++,
        ...spot,
        genome,
        energy: INITIAL_START_ENERGY,
        hydration: INITIAL_START_HYDRATION,
      });
      this.population.push(created);
      this.species.assign({
        id: created.agent.id,
        genome: created.genome.brain,
        fitness: this.fitnessOf(created),
      });
      this.births += 1;
      this.rescueBirthCount += 1;
    }
  }

  private makeChild(
    parentA: Forager,
    parentB: Forager,
    energy: number,
    hydration: number,
  ): Forager {
    const genome = reproduce(
      this.rng,
      this.tracker,
      parentA.genome,
      parentB.genome,
      this.fitnessOf(parentA),
      this.fitnessOf(parentB),
      this.config.mutationRate,
      this.config.mutationStrength,
    );
    const spot = this.spawnNear(parentA.agent);
    const generation = Math.max(parentA.generation, parentB.generation) + 1;
    return createForager({
      id: this.nextId++,
      ...spot,
      genome,
      energy,
      hydration,
      generation,
    });
  }

  private cullDead(): void {
    const survivors: Forager[] = [];
    for (const forager of this.population) {
      if (isDead(forager.agent)) {
        this.deaths += 1;
        this.species.remove(forager.agent.id);
      } else {
        survivors.push(forager);
      }
    }
    this.population = survivors;
  }

  /**
   * Picks a random passable tile near `agent`, preferring distance 2..3 first
   * (outside melee attack range so newborns aren't immediately spawn-camped),
   * falling back to distance 1 and finally the parent's tile.
   */
  private spawnNear(agent: Agent): { x: number; y: number } {
    const outer: { x: number; y: number }[] = [];
    const inner: { x: number; y: number }[] = [];
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        if (dx === 0 && dy === 0) {
          continue;
        }
        const spot = this.world.wrap(agent.x + dx, agent.y + dy);
        if (!this.world.isPassable(spot.x, spot.y)) {
          continue;
        }
        const cheb = Math.max(Math.abs(dx), Math.abs(dy));
        if (cheb >= 2) {
          outer.push(spot);
        } else {
          inner.push(spot);
        }
      }
    }
    if (outer.length > 0) {
      return this.rng.pick(outer);
    }
    if (inner.length > 0) {
      return this.rng.pick(inner);
    }
    return { x: agent.x, y: agent.y };
  }
}

interface SpatialGrid {
  query(x: number, y: number, radius: number): readonly Forager[];
  queryEntities(x: number, y: number, radius: number): readonly PerceivedEntity[];
  queryCompatibleMateAgents(
    x: number,
    y: number,
    radius: number,
    selfCarnivory: number,
    maxDietDiff: number,
  ): readonly Agent[];
}

function buildSpatialGrid(world: World, foragers: readonly Forager[]): SpatialGrid {
  const cellSize = Math.max(1, Math.min(SPATIAL_CELL_SIZE, world.width, world.height));
  const cols = Math.ceil(world.width / cellSize);
  const rows = Math.ceil(world.height / cellSize);
  const cells: Forager[][] = Array.from({ length: cols * rows }, () => []);
  const entityCells: PerceivedEntity[][] = Array.from({ length: cols * rows }, () => []);
  const allEntities: PerceivedEntity[] = [];

  for (const f of foragers) {
    if (isDead(f.agent)) {
      continue;
    }
    const cx = Math.floor(world.wrapX(f.agent.x) / cellSize) % cols;
    const cy = Math.floor(world.wrapY(f.agent.y) / cellSize) % rows;
    const idx = cy * cols + cx;
    const entity: PerceivedEntity = {
      agent: f.agent,
      size: f.traits.size,
      carnivory: f.traits.carnivory,
    };
    cells[idx]!.push(f);
    entityCells[idx]!.push(entity);
    allEntities.push(entity);
  }

  return {
    query(x: number, y: number, radius: number): readonly Forager[] {
      const spanX = Math.ceil(radius / cellSize) + 1;
      const spanY = Math.ceil(radius / cellSize) + 1;
      if (spanX * 2 + 1 >= cols || spanY * 2 + 1 >= rows) {
        return foragers;
      }
      const baseCx = Math.floor(world.wrapX(x) / cellSize) % cols;
      const baseCy = Math.floor(world.wrapY(y) / cellSize) % rows;
      const result: Forager[] = [];
      for (let dcy = -spanY; dcy <= spanY; dcy++) {
        const cy = (((baseCy + dcy) % rows) + rows) % rows;
        const rowOffset = cy * cols;
        for (let dcx = -spanX; dcx <= spanX; dcx++) {
          const cx = (((baseCx + dcx) % cols) + cols) % cols;
          const bucket = cells[rowOffset + cx]!;
          for (let i = 0; i < bucket.length; i++) {
            result.push(bucket[i]!);
          }
        }
      }
      return result;
    },

    queryEntities(x: number, y: number, radius: number): readonly PerceivedEntity[] {
      const spanX = Math.ceil(radius / cellSize) + 1;
      const spanY = Math.ceil(radius / cellSize) + 1;
      if (spanX * 2 + 1 >= cols || spanY * 2 + 1 >= rows) {
        return allEntities;
      }
      const baseCx = Math.floor(world.wrapX(x) / cellSize) % cols;
      const baseCy = Math.floor(world.wrapY(y) / cellSize) % rows;
      const result: PerceivedEntity[] = [];
      for (let dcy = -spanY; dcy <= spanY; dcy++) {
        const cy = (((baseCy + dcy) % rows) + rows) % rows;
        const rowOffset = cy * cols;
        for (let dcx = -spanX; dcx <= spanX; dcx++) {
          const cx = (((baseCx + dcx) % cols) + cols) % cols;
          const bucket = entityCells[rowOffset + cx]!;
          for (let i = 0; i < bucket.length; i++) {
            result.push(bucket[i]!);
          }
        }
      }
      return result;
    },

    queryCompatibleMateAgents(
      x: number,
      y: number,
      radius: number,
      selfCarnivory: number,
      maxDietDiff: number,
    ): readonly Agent[] {
      const spanX = Math.ceil(radius / cellSize) + 1;
      const spanY = Math.ceil(radius / cellSize) + 1;
      const result: Agent[] = [];
      if (spanX * 2 + 1 >= cols || spanY * 2 + 1 >= rows) {
        for (let i = 0; i < allEntities.length; i++) {
          const e = allEntities[i]!;
          if (Math.abs(e.carnivory - selfCarnivory) <= maxDietDiff) {
            result.push(e.agent);
          }
        }
        return result;
      }
      const baseCx = Math.floor(world.wrapX(x) / cellSize) % cols;
      const baseCy = Math.floor(world.wrapY(y) / cellSize) % rows;
      for (let dcy = -spanY; dcy <= spanY; dcy++) {
        const cy = (((baseCy + dcy) % rows) + rows) % rows;
        const rowOffset = cy * cols;
        for (let dcx = -spanX; dcx <= spanX; dcx++) {
          const cx = (((baseCx + dcx) % cols) + cols) % cols;
          const bucket = entityCells[rowOffset + cx]!;
          for (let i = 0; i < bucket.length; i++) {
            const e = bucket[i]!;
            if (Math.abs(e.carnivory - selfCarnivory) <= maxDietDiff) {
              result.push(e.agent);
            }
          }
        }
      }
      return result;
    },
  };
}

function randomPassable(world: World, rng: Rng): { x: number; y: number } {
  for (let tries = 0; tries < MAX_SPAWN_TRIES; tries++) {
    const x = rng.int(world.width);
    const y = rng.int(world.height);
    if (world.isPassable(x, y)) {
      return { x, y };
    }
  }
  throw new Error("randomPassable: no passable tile found");
}
