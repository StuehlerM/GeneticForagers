import {
  type CompatibilityCoefficients,
  compatibilityDistance,
  DEFAULT_COMPAT_COEFFICIENTS,
} from "./neatDistance";
import type { NeatGenome } from "./neatGenome";

/** How much the compatibility threshold moves per adjustment. */
export const DEFAULT_THRESHOLD_STEP = 0.02;

/** Floor for dynamic compatibility threshold so identical genomes always group. */
const MIN_COMPAT_THRESHOLD = 0.01;

/** Anything with a genome and fitness can be speciated (foragers, in practice). */
export interface Speciatable {
  readonly id: number;
  readonly genome: NeatGenome;
  readonly fitness: number;
}

export interface Species {
  readonly id: number;
  /** Stable genome that defines this species; members compare against it. */
  representative: NeatGenome;
  members: Speciatable[];
}

export interface SpeciesSnapshot {
  readonly nextId: number;
  readonly threshold: number;
  readonly species: readonly {
    readonly id: number;
    readonly representative: NeatGenome;
    readonly members: readonly Speciatable[];
  }[];
}

/**
 * Groups a population into NEAT species by compatibility distance and maintains a
 * dynamic threshold. Representatives persist across ticks so species keep their
 * identity; species left empty after a re-speciation are removed.
 */
export class SpeciesRegistry {
  private speciesList: Species[] = [];
  private memberSpecies = new Map<number, number>();
  private nextId = 1;
  private compatThreshold: number;

  constructor(
    threshold: number,
    private readonly coefficients: CompatibilityCoefficients = DEFAULT_COMPAT_COEFFICIENTS,
    private readonly thresholdStep: number = DEFAULT_THRESHOLD_STEP,
  ) {
    this.compatThreshold = threshold;
  }

  static fromSnapshot(
    snap: SpeciesSnapshot,
    coefficients: CompatibilityCoefficients = DEFAULT_COMPAT_COEFFICIENTS,
    thresholdStep: number = DEFAULT_THRESHOLD_STEP,
  ): SpeciesRegistry {
    const registry = new SpeciesRegistry(snap.threshold, coefficients, thresholdStep);
    registry.nextId = snap.nextId;
    registry.speciesList = snap.species.map((s) => ({
      id: s.id,
      representative: s.representative,
      members: [...s.members],
    }));
    for (const s of registry.speciesList) {
      for (const m of s.members) {
        registry.memberSpecies.set(m.id, s.id);
      }
    }
    return registry;
  }

  snapshot(): SpeciesSnapshot {
    return {
      nextId: this.nextId,
      threshold: this.compatThreshold,
      species: this.speciesList.map((s) => ({
        id: s.id,
        representative: s.representative,
        members: s.members.map((m) => ({ ...m })),
      })),
    };
  }

  get threshold(): number {
    return this.compatThreshold;
  }

  get count(): number {
    return this.speciesList.length;
  }

  get list(): readonly Species[] {
    return this.speciesList;
  }

  /** Species id currently assigned to a member, or undefined if not present. */
  assignmentOf(memberId: number): number | undefined {
    return this.memberSpecies.get(memberId);
  }

  /** Incrementally assigns a single newborn/injected member in O(speciesCount). */
  assign(item: Speciatable): number {
    const home = this.findSpecies(item.genome) ?? this.createSpecies(item.genome);
    home.members.push(item);
    this.memberSpecies.set(item.id, home.id);
    return home.id;
  }

  /** Removes a culled member and prunes its species if now empty. */
  remove(memberId: number): void {
    const speciesId = this.memberSpecies.get(memberId);
    if (speciesId === undefined) {
      return;
    }
    this.memberSpecies.delete(memberId);
    const species = this.speciesList.find((s) => s.id === speciesId);
    if (!species) {
      return;
    }
    species.members = species.members.filter((m) => m.id !== memberId);
    if (species.members.length === 0) {
      this.speciesList = this.speciesList.filter((s) => s.id !== speciesId);
    }
  }

  /** Re-buckets every item into a species, creating/removing species as needed. */
  speciate(items: readonly Speciatable[]): void {
    for (const species of this.speciesList) {
      species.members = [];
    }
    this.memberSpecies.clear();

    for (const item of items) {
      const home = this.findSpecies(item.genome) ?? this.createSpecies(item.genome);
      home.members.push(item);
      this.memberSpecies.set(item.id, home.id);
    }
    this.speciesList = this.speciesList.filter((s) => s.members.length > 0);

    // Refresh each species representative to its fittest living member so
    // species centroids track evolving lineages rather than dead founders.
    for (const species of this.speciesList) {
      let best = species.members[0]!;
      for (let i = 1; i < species.members.length; i++) {
        if (species.members[i]!.fitness > best.fitness) {
          best = species.members[i]!;
        }
      }
      species.representative = best.genome;
    }
  }

  /** Nudges the threshold toward hitting `targetSpecies` next time. */
  adjustThreshold(targetSpecies: number): void {
    if (this.count > targetSpecies) {
      this.compatThreshold += this.thresholdStep;
    } else if (this.count < targetSpecies) {
      this.compatThreshold = Math.max(
        MIN_COMPAT_THRESHOLD,
        this.compatThreshold - this.thresholdStep,
      );
    }
  }

  private findSpecies(genome: NeatGenome): Species | undefined {
    return this.speciesList.find(
      (s) =>
        compatibilityDistance(genome, s.representative, this.coefficients) <=
        this.compatThreshold,
    );
  }

  private createSpecies(representative: NeatGenome): Species {
    const species: Species = { id: this.nextId++, representative, members: [] };
    this.speciesList.push(species);
    return species;
  }
}
