import {
  type Agent,
  EAT_RATE,
  isNearWater,
  MAX_AGE,
  MAX_ENERGY,
  MAX_HEALTH,
  MAX_HYDRATION,
} from "./agent";
import { toroidalDelta } from "./torus";
import type { World } from "./world";

/** Length of the input vector produced by {@link nearestKPerception}. */
export const PERCEPTION_SIZE = 27;

/** Human-readable labels for each input slot (used by the brain inspector). */
export const PERCEPTION_LABELS: readonly string[] = [
  "energy",
  "hydr",
  "health",
  "age",
  "foodX",
  "foodY",
  "foodD",
  "waterX",
  "waterY",
  "waterD",
  "agentX",
  "agentY",
  "agentD",
  "foodHere",
  "nearH2O",
  "breedRdy",
  "mateX",
  "mateY",
  "mateD",
  "agRelSz",
  "agDiet",
  "preyX",
  "preyY",
  "preyD",
  "predX",
  "predY",
  "predD",
];

/**
 * Minimum plant food required on a tile for it to register as a food target.
 * Must stay well above single-tick regrowth so grazed-out tiles do not blind
 * the food sensor by immediately matching `(0, 0)` on the next tick.
 */
export const MIN_PERCEIVABLE_FOOD = 1;

/** Multiplier on sight radius for detecting mating calls / pheromones of fertile adults. */
export const MATE_SCENT_MULTIPLIER = 2.2;

/** Wider territorial mating-call range for low-density apex carnivores (howls/scent marks). */
export const CARNIVORE_MATE_SCENT_MULTIPLIER = 4.5;

/** Multiplier on sight radius for spotting predator threats and prey silhouettes. */
export const PREDATOR_PREY_SIGHT_MULTIPLIER = 1.35;

/** Diet cutoffs for classifying perceived agents as prey vs. predator threats. */
export const PERCEIVED_PREY_MAX_CARNIVORY = 0.5;
export const PERCEIVED_PREDATOR_MIN_CARNIVORY = 0.55;

interface Bearing {
  /** Unit direction toward the target (0,0 if none/here). */
  dirX: number;
  dirY: number;
  /** Distance normalized to [0, 1] by sight radius; 1 when nothing is found. */
  distance: number;
}

const NOT_FOUND: Bearing = { dirX: 0, dirY: 0, distance: 1 };

/** Lightweight view of another agent's observable traits for predator-prey sensing. */
export interface PerceivedEntity {
  readonly agent: Agent;
  readonly size: number;
  readonly carnivory: number;
}

export interface PerceptionContext {
  /** Perceiving agent's own body size (used for relative-size sensing). */
  readonly selfSize?: number;
  /** Optional custom range for detecting fertile mates (wider for low-density carnivores). */
  readonly mateScentRange?: number;
  /** Whether the perceiving agent is currently eligible to breed. */
  readonly mateReady?: boolean;
  /** Nearby fertile compatible mates (pheromone targets). */
  readonly readyMates?: readonly Agent[];
  /** Nearby living entities with visible size & diet cues (for prey/predator bearings). */
  readonly entities?: readonly PerceivedEntity[];
}

/**
 * Default perception: own needs, circular nearest-tile bearings for edible food
 * and water, nearest agent bearing + observable relative size & diet, local
 * affordances (food underfoot, water adjacency, breeding readiness), compatible
 * mate bearing, and separate nearest-prey / nearest-predator bearings.
 */
export function nearestKPerception(
  agent: Agent,
  world: World,
  others: readonly Agent[],
  sightRadius: number,
  context?: PerceptionContext,
): number[] {
  const { food, water } = scanNearestFoodAndWater(world, agent.x, agent.y, sightRadius);
  const entities = context?.entities;
  const selfSize = context?.selfSize ?? 1;

  let other = NOT_FOUND;
  let agRelSz = 0;
  let agDiet = 0;
  let prey = NOT_FOUND;
  let pred = NOT_FOUND;

  if (entities) {
    const sensed = scanEntities(agent, selfSize, world, entities, sightRadius);
    other = sensed.other;
    agRelSz = sensed.agRelSz;
    agDiet = sensed.agDiet;
    prey = sensed.prey;
    pred = sensed.pred;
  } else {
    other = nearestAgent(agent, world, others, sightRadius);
  }

  const mateRange = context?.mateScentRange ?? sightRadius * MATE_SCENT_MULTIPLIER;
  const mate = context?.readyMates
    ? nearestAgent(agent, world, context.readyMates, mateRange)
    : NOT_FOUND;
  const currentFood = world.tileAt(agent.x, agent.y).food;
  const foodHere = Math.min(1, Math.max(0, currentFood / EAT_RATE));
  const nearWater = isNearWater(agent, world) ? 1 : 0;
  const mateReady = context?.mateReady ? 1 : 0;

  return [
    agent.energy / MAX_ENERGY,
    agent.hydration / MAX_HYDRATION,
    agent.health / MAX_HEALTH,
    agent.age / MAX_AGE,
    food.dirX,
    food.dirY,
    food.distance,
    water.dirX,
    water.dirY,
    water.distance,
    other.dirX,
    other.dirY,
    other.distance,
    foodHere,
    nearWater,
    mateReady,
    mate.dirX,
    mate.dirY,
    mate.distance,
    agRelSz,
    agDiet,
    prey.dirX,
    prey.dirY,
    prey.distance,
    pred.dirX,
    pred.dirY,
    pred.distance,
  ];
}

/**
 * Single-pass entity scan finding the nearest living agent (plus its relative
 * size and carnivory), nearest herbivorous prey, and nearest predatory threat.
 */
function scanEntities(
  self: Agent,
  selfSize: number,
  world: World,
  entities: readonly PerceivedEntity[],
  sightRadius: number,
): {
  other: Bearing;
  agRelSz: number;
  agDiet: number;
  prey: Bearing;
  pred: Bearing;
} {
  const rSq = sightRadius * sightRadius;
  const ppRadius = sightRadius * PREDATOR_PREY_SIGHT_MULTIPLIER;
  const ppSq = ppRadius * ppRadius;

  let bestOtherSq = Number.POSITIVE_INFINITY;
  let otherDx = 0;
  let otherDy = 0;
  let otherEntity: PerceivedEntity | undefined;

  let bestPreySq = Number.POSITIVE_INFINITY;
  let preyDx = 0;
  let preyDy = 0;

  let bestPredSq = Number.POSITIVE_INFINITY;
  let predDx = 0;
  let predDy = 0;

  for (const entity of entities) {
    const other = entity.agent;
    if (other.id === self.id || other.health <= 0) {
      continue;
    }
    const dx = toroidalDelta(self.x, other.x, world.width);
    const dy = toroidalDelta(self.y, other.y, world.height);
    const distSq = dx * dx + dy * dy;
    if (distSq > ppSq) {
      continue;
    }

    if (distSq <= rSq && distSq < bestOtherSq) {
      bestOtherSq = distSq;
      otherDx = dx;
      otherDy = dy;
      otherEntity = entity;
    }
    if (entity.carnivory < PERCEIVED_PREY_MAX_CARNIVORY && distSq < bestPreySq) {
      bestPreySq = distSq;
      preyDx = dx;
      preyDy = dy;
    }
    if (entity.carnivory >= PERCEIVED_PREDATOR_MIN_CARNIVORY && distSq < bestPredSq) {
      bestPredSq = distSq;
      predDx = dx;
      predDy = dy;
    }
  }

  return {
    other: Number.isFinite(bestOtherSq)
      ? toBearing(otherDx, otherDy, Math.sqrt(bestOtherSq), sightRadius)
      : NOT_FOUND,
    agRelSz: otherEntity
      ? Math.max(-1, Math.min(1, otherEntity.size - selfSize))
      : 0,
    agDiet: otherEntity ? otherEntity.carnivory : 0,
    prey: Number.isFinite(bestPreySq)
      ? toBearing(preyDx, preyDy, Math.sqrt(bestPreySq), ppRadius)
      : NOT_FOUND,
    pred: Number.isFinite(bestPredSq)
      ? toBearing(predDx, predDy, Math.sqrt(bestPredSq), ppRadius)
      : NOT_FOUND,
  };
}

/**
 * Single-pass circular scan around `(x, y)` to find both the nearest edible
 * food tile and the nearest water tile within `sightRadius` (Euclidean).
 */
function scanNearestFoodAndWater(
  world: World,
  x: number,
  y: number,
  sightRadius: number,
): { food: Bearing; water: Bearing } {
  const width = world.width;
  const height = world.height;
  const tiles = world.tiles;
  const radius = Math.floor(sightRadius);
  const rSq = sightRadius * sightRadius;
  const maxDx = Math.min(radius, Math.floor(width / 2));
  const maxDy = Math.min(radius, Math.floor(height / 2));

  let bestFoodSq = Number.POSITIVE_INFINITY;
  let bestFoodAmount = -1;
  let bestFoodDx = 0;
  let bestFoodDy = 0;

  let bestWaterSq = Number.POSITIVE_INFINITY;
  let bestWaterDx = 0;
  let bestWaterDy = 0;

  for (let dy = -maxDy; dy <= maxDy; dy++) {
    const dySq = dy * dy;
    const wy = (((y + dy) % height) + height) % height;
    const rowOffset = wy * width;
    for (let dx = -maxDx; dx <= maxDx; dx++) {
      const distSq = dx * dx + dySq;
      if (distSq > rSq) {
        continue;
      }
      if (distSq > bestFoodSq && distSq >= bestWaterSq) {
        continue;
      }
      const wx = (((x + dx) % width) + width) % width;
      const tile = tiles[rowOffset + wx]!;
      if (
        tile.food >= MIN_PERCEIVABLE_FOOD &&
        (distSq < bestFoodSq || (distSq === bestFoodSq && tile.food > bestFoodAmount))
      ) {
        bestFoodSq = distSq;
        bestFoodAmount = tile.food;
        bestFoodDx = dx;
        bestFoodDy = dy;
      }
      if (distSq < bestWaterSq && tile.biome === "water") {
        bestWaterSq = distSq;
        bestWaterDx = dx;
        bestWaterDy = dy;
      }
    }
  }

  return {
    food: Number.isFinite(bestFoodSq)
      ? toBearing(bestFoodDx, bestFoodDy, Math.sqrt(bestFoodSq), sightRadius)
      : NOT_FOUND,
    water: Number.isFinite(bestWaterSq)
      ? toBearing(bestWaterDx, bestWaterDy, Math.sqrt(bestWaterSq), sightRadius)
      : NOT_FOUND,
  };
}

function nearestAgent(
  self: Agent,
  world: World,
  others: readonly Agent[],
  sightRadius: number,
): Bearing {
  let bestDistSq = Number.POSITIVE_INFINITY;
  let bestDx = 0;
  let bestDy = 0;
  const rSq = sightRadius * sightRadius;

  for (const other of others) {
    if (other.id === self.id || other.health <= 0) {
      continue;
    }
    const dx = toroidalDelta(self.x, other.x, world.width);
    const dy = toroidalDelta(self.y, other.y, world.height);
    const distSq = dx * dx + dy * dy;
    if (distSq <= rSq && distSq < bestDistSq) {
      bestDistSq = distSq;
      bestDx = dx;
      bestDy = dy;
    }
  }
  return Number.isFinite(bestDistSq)
    ? toBearing(bestDx, bestDy, Math.sqrt(bestDistSq), sightRadius)
    : NOT_FOUND;
}

function toBearing(dx: number, dy: number, dist: number, sightRadius: number): Bearing {
  if (dist === 0) {
    return { dirX: 0, dirY: 0, distance: 0 };
  }
  return {
    dirX: dx / dist,
    dirY: dy / dist,
    distance: Math.min(1, dist / sightRadius),
  };
}
