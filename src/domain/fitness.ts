import type { Forager } from "./forager";
import type { Rng } from "./rng";

export interface FitnessWeights {
  /** Multiplier on total food eaten. */
  readonly foodWeight: number;
  /** Multiplier on total water drunk (optional for backwards compatibility). */
  readonly waterWeight?: number;
  /** Multiplier on number of offspring parented. */
  readonly offspringWeight: number;
}

/**
 * Age dominates (survival time is the primary signal, per ADR 0001); the food
 * and offspring bonuses are small nudges toward actually foraging and breeding.
 */
export const DEFAULT_FITNESS_WEIGHTS: FitnessWeights = {
  foodWeight: 0.1,
  offspringWeight: 5,
};

/** How well a forager has done: survival age plus food, water, and offspring bonuses. */
export function fitness(forager: Forager, weights: FitnessWeights): number {
  return (
    forager.agent.age +
    weights.foodWeight * forager.foodEaten +
    (weights.waterWeight ?? 0) * (forager.waterDrunk ?? 0) +
    weights.offspringWeight * forager.offspring
  );
}

/**
 * Fitness-proportional (roulette) choice from a non-empty list. Falls back to a
 * uniform pick when all weights are non-positive so selection never stalls.
 */
export function rouletteSelect<T>(
  rng: Rng,
  items: readonly T[],
  weightOf: (item: T) => number,
): T {
  if (items.length === 0) {
    throw new Error("rouletteSelect: no items to choose from");
  }
  const weights = items.map((item) => Math.max(0, weightOf(item)));
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (total <= 0) {
    return rng.pick(items as T[]);
  }
  let threshold = rng.next() * total;
  for (let i = 0; i < items.length; i++) {
    threshold -= weights[i] as number;
    if (threshold < 0) {
      return items[i] as T;
    }
  }
  return items[items.length - 1] as T;
}

/**
 * Scale-invariant tournament selection: samples `tournamentSize` items uniformly
 * and returns the highest-scoring one. Delivers strong, consistent selection
 * pressure even when baseline scores (like survival age) have a large offset.
 */
export function tournamentSelect<T>(
  rng: Rng,
  items: readonly T[],
  scoreOf: (item: T) => number,
  tournamentSize = 4,
): T {
  if (items.length === 0) {
    throw new Error("tournamentSelect: no items to choose from");
  }
  const rounds = Math.max(1, Math.min(tournamentSize, items.length));
  let best = rng.pick(items);
  let bestScore = scoreOf(best);
  for (let i = 1; i < rounds; i++) {
    const candidate = rng.pick(items);
    const score = scoreOf(candidate);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}
