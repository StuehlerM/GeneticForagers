import { dietGuild } from "./body";
import type { Forager } from "./forager";

/** The minimal view of a simulation that statistics are derived from. */
export interface StatsSource {
  readonly tickCount: number;
  readonly totalBirths: number;
  readonly naturalBirths?: number;
  readonly rescueBirths?: number;
  readonly totalDeaths: number;
  readonly totalKills?: number;
  readonly speciesCount: number;
  readonly foragers: readonly Forager[];
}

/** One point in the recorded time series. */
export interface StatsSample {
  readonly tick: number;
  readonly population: number;
  readonly herbivores: number;
  readonly omnivores: number;
  readonly carnivores: number;
  readonly births: number;
  readonly naturalBirths: number;
  readonly rescueBirths: number;
  readonly deaths: number;
  readonly kills: number;
  readonly species: number;
  readonly avgEnergy: number;
  readonly avgHydration: number;
  readonly avgHealth: number;
  readonly avgAge: number;
  readonly avgFoodEaten: number;
  readonly avgMeatEaten: number;
  readonly avgWaterDrunk: number;
  readonly avgOffspring: number;
  readonly maxGeneration: number;
  readonly avgSpeed: number;
  readonly avgSize: number;
  readonly avgSightRadius: number;
  readonly avgMetabolism: number;
  readonly avgCarnivory: number;
  readonly avgHiddenNodes: number;
  readonly avgRecurrentEdges: number;
}

const DEFAULT_CAPACITY = 2000;

/** Computes a single statistics sample from the current simulation state. */
export function sampleStats(source: StatsSource): StatsSample {
  const foragers = source.foragers;
  const n = foragers.length;
  const mean = (total: number): number => (n === 0 ? 0 : total / n);

  let herbivores = 0;
  let omnivores = 0;
  let carnivores = 0;
  let energy = 0;
  let hydration = 0;
  let health = 0;
  let age = 0;
  let foodEaten = 0;
  let meatEaten = 0;
  let waterDrunk = 0;
  let offspring = 0;
  let maxGeneration = 0;
  let speed = 0;
  let size = 0;
  let sight = 0;
  let metabolism = 0;
  let carnivory = 0;
  let hiddenNodes = 0;
  let recurrentEdges = 0;

  for (const f of foragers) {
    const guild = dietGuild(f.traits.carnivory);
    if (guild === "herbivore") herbivores++;
    else if (guild === "carnivore") carnivores++;
    else omnivores++;

    energy += f.agent.energy;
    hydration += f.agent.hydration;
    health += f.agent.health;
    age += f.agent.age;
    foodEaten += f.foodEaten;
    meatEaten += f.meatEaten;
    waterDrunk += f.waterDrunk;
    offspring += f.naturalOffspring;
    if (f.generation > maxGeneration) {
      maxGeneration = f.generation;
    }
    speed += f.traits.maxSpeed;
    size += f.traits.size;
    sight += f.traits.sightRadius;
    metabolism += f.traits.metabolism;
    carnivory += f.traits.carnivory;
    for (const node of f.genome.brain.nodes) {
      if (node.type === "hidden") hiddenNodes++;
    }
    for (const conn of f.genome.brain.connections) {
      if (conn.enabled && conn.recurrent) recurrentEdges++;
    }
  }

  return {
    tick: source.tickCount,
    population: n,
    herbivores,
    omnivores,
    carnivores,
    births: source.totalBirths,
    naturalBirths: source.naturalBirths ?? 0,
    rescueBirths: source.rescueBirths ?? 0,
    deaths: source.totalDeaths,
    kills: source.totalKills ?? 0,
    species: source.speciesCount,
    avgEnergy: mean(energy),
    avgHydration: mean(hydration),
    avgHealth: mean(health),
    avgAge: mean(age),
    avgFoodEaten: mean(foodEaten),
    avgMeatEaten: mean(meatEaten),
    avgWaterDrunk: mean(waterDrunk),
    avgOffspring: mean(offspring),
    maxGeneration,
    avgSpeed: mean(speed),
    avgSize: mean(size),
    avgSightRadius: mean(sight),
    avgMetabolism: mean(metabolism),
    avgCarnivory: mean(carnivory),
    avgHiddenNodes: mean(hiddenNodes),
    avgRecurrentEdges: mean(recurrentEdges),
  };
}

/** Records a bounded history of statistics samples for charting. */
export class StatsCollector {
  private readonly capacity: number;
  private readonly samples: StatsSample[] = [];

  constructor(capacity: number = DEFAULT_CAPACITY) {
    this.capacity = capacity;
  }

  get history(): readonly StatsSample[] {
    return this.samples;
  }

  get latest(): StatsSample | undefined {
    return this.samples[this.samples.length - 1];
  }

  record(source: StatsSource): void {
    this.samples.push(sampleStats(source));
    if (this.samples.length > this.capacity) {
      this.samples.shift();
    }
  }

  replaceHistory(samples: readonly StatsSample[]): void {
    this.samples.length = 0;
    const start = Math.max(0, samples.length - this.capacity);
    for (let i = start; i < samples.length; i++) {
      this.samples.push(samples[i]!);
    }
  }

  clear(): void {
    this.samples.length = 0;
  }
}
