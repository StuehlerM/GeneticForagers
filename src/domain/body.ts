import type { Rng } from "./rng";

export const BODY_GENE_COUNT = 5;

const GENE_MAX_SPEED = 0;
const GENE_SIGHT_RADIUS = 1;
const GENE_METABOLISM = 2;
const GENE_SIZE = 3;
const GENE_CARNIVORY = 4;

/** Thresholds classifying an agent's diet guild for perception, visuals, and stats. */
export const HERBIVORE_MAX_CARNIVORY = 0.35;
export const CARNIVORE_MIN_CARNIVORY = 0.65;

export type DietGuild = "herbivore" | "omnivore" | "carnivore";

export interface TraitRange {
  readonly min: number;
  readonly max: number;
}

/** Value ranges each normalized gene (0..1) is mapped into. */
export const TRAIT_RANGES = {
  maxSpeed: { min: 0.5, max: 2.5 },
  sightRadius: { min: 3, max: 12 },
  metabolism: { min: 0.6, max: 1.6 },
  size: { min: 0.5, max: 1.5 },
  carnivory: { min: 0, max: 1 },
} as const satisfies Record<string, TraitRange>;

export interface BodyTraits {
  readonly maxSpeed: number;
  readonly sightRadius: number;
  readonly metabolism: number;
  readonly size: number;
  /** Diet specialization: 0 = obligate herbivore, 1 = apex carnivore. */
  readonly carnivory: number;
}

/** A body genome: a fixed-length vector of genes, each in [0, 1]. */
export type BodyGenome = number[];

export function createRandomBody(rng: Rng): BodyGenome {
  return Array.from({ length: BODY_GENE_COUNT }, () => rng.next());
}

/** Expresses a body genome into concrete trait values (genes clamped to [0,1]). */
export function expressBody(genes: BodyGenome): BodyTraits {
  return {
    maxSpeed: mapGene(genes[GENE_MAX_SPEED], TRAIT_RANGES.maxSpeed),
    sightRadius: mapGene(genes[GENE_SIGHT_RADIUS], TRAIT_RANGES.sightRadius),
    metabolism: mapGene(genes[GENE_METABOLISM], TRAIT_RANGES.metabolism),
    size: mapGene(genes[GENE_SIZE], TRAIT_RANGES.size),
    carnivory: mapGene(genes[GENE_CARNIVORY], TRAIT_RANGES.carnivory),
  };
}

/** Classifies a carnivory score into herbivore, omnivore, or carnivore. */
export function dietGuild(carnivory: number): DietGuild {
  if (carnivory < HERBIVORE_MAX_CARNIVORY) {
    return "herbivore";
  }
  if (carnivory > CARNIVORE_MIN_CARNIVORY) {
    return "carnivore";
  }
  return "omnivore";
}

/**
 * Plant digestion efficiency: high across the herbivore guild (0.75..1.00 for
 * carnivory <= 0.35), tapering through omnivores down to 0.00 for obligate
 * carnivores (carnivory >= 0.65) so predators genuinely depend on prey density
 * (Lotka-Volterra feedback) without crippling herbivore foraging.
 */
export function plantEfficiency(carnivory: number): number {
  const c = Math.min(1, Math.max(0, carnivory));
  if (c >= CARNIVORE_MIN_CARNIVORY) {
    return 0;
  }
  if (c <= HERBIVORE_MAX_CARNIVORY) {
    return 1 - 0.25 * (c / HERBIVORE_MAX_CARNIVORY);
  }
  const t =
    (c - HERBIVORE_MAX_CARNIVORY) /
    (CARNIVORE_MIN_CARNIVORY - HERBIVORE_MAX_CARNIVORY);
  return 0.75 * Math.pow(1 - t, 1.5);
}

/** Attack damage multiplier from carnivory (weak defensive slap -> lethal fangs). */
export function attackDamageMultiplier(carnivory: number): number {
  const c = Math.min(1, Math.max(0, carnivory));
  return 0.45 + 1.15 * c;
}

/** Energy gained per point of damage dealt (low for herbivores, rich for carnivores). */
export function meatEnergyMultiplier(carnivory: number): number {
  const c = Math.min(1, Math.max(0, carnivory));
  return 0.25 + 1.55 * Math.pow(c, 1.2);
}

function mapGene(gene: number | undefined, range: TraitRange): number {
  const clamped = Math.min(1, Math.max(0, gene ?? 0));
  return range.min + clamped * (range.max - range.min);
}
