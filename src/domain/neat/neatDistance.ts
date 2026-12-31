import type { ConnectionGene, NeatGenome } from "./neatGenome";

export interface CompatibilityCoefficients {
  readonly excess: number;
  readonly disjoint: number;
  readonly weight: number;
}

/** Stanley's defaults: excess and disjoint weighted equally, weights softer. */
export const DEFAULT_COMPAT_COEFFICIENTS: CompatibilityCoefficients = {
  excess: 1,
  disjoint: 1,
  weight: 0.4,
};

/** Below this gene count, the size normaliser N is pinned to 1 (classic NEAT). */
const SMALL_GENOME_THRESHOLD = 20;

/**
 * NEAT compatibility distance `c1*E/N + c2*D/N + c3*W̄`, where E/D are excess and
 * disjoint gene counts, W̄ the mean weight difference of matching genes, and N the
 * larger genome's gene count (pinned to 1 for small genomes). Used by Milestone C
 * speciation; symmetric in its arguments.
 */
export function compatibilityDistance(
  a: NeatGenome,
  b: NeatGenome,
  coefficients: CompatibilityCoefficients = DEFAULT_COMPAT_COEFFICIENTS,
): number {
  const connsA = sortedByInnovation(a.connections);
  const connsB = sortedByInnovation(b.connections);
  const maxA = connsA.length > 0 ? connsA[connsA.length - 1]!.innovation : -1;
  const maxB = connsB.length > 0 ? connsB[connsB.length - 1]!.innovation : -1;
  const minMax = Math.min(maxA, maxB);

  let excess = 0;
  let disjoint = 0;
  let matching = 0;
  let weightDiffSum = 0;

  let i = 0;
  let j = 0;
  while (i < connsA.length && j < connsB.length) {
    const ga = connsA[i]!;
    const gb = connsB[j]!;
    if (ga.innovation === gb.innovation) {
      matching += 1;
      weightDiffSum += Math.abs(ga.weight - gb.weight);
      i += 1;
      j += 1;
    } else if (ga.innovation < gb.innovation) {
      if (ga.innovation > minMax) {
        excess += 1;
      } else {
        disjoint += 1;
      }
      i += 1;
    } else {
      if (gb.innovation > minMax) {
        excess += 1;
      } else {
        disjoint += 1;
      }
      j += 1;
    }
  }

  while (i < connsA.length) {
    if (connsA[i]!.innovation > minMax) {
      excess += 1;
    } else {
      disjoint += 1;
    }
    i += 1;
  }
  while (j < connsB.length) {
    if (connsB[j]!.innovation > minMax) {
      excess += 1;
    } else {
      disjoint += 1;
    }
    j += 1;
  }

  const size = Math.max(connsA.length, connsB.length);
  const n = size < SMALL_GENOME_THRESHOLD ? 1 : size;
  const meanWeightDiff = matching === 0 ? 0 : weightDiffSum / matching;

  // Gentle distance contribution when shared hidden nodes diverge in activation.
  let activationDiff = 0;
  if (a.nodes.length > a.inputs + a.outputs + 1 && b.nodes.length > b.inputs + b.outputs + 1) {
    const bAct = new Map<number, string>();
    for (const node of b.nodes) {
      if (node.type === "hidden") {
        bAct.set(node.id, node.activation ?? "tanh");
      }
    }
    let sharedHidden = 0;
    let mismatches = 0;
    for (const node of a.nodes) {
      if (node.type !== "hidden") continue;
      const other = bAct.get(node.id);
      if (other !== undefined) {
        sharedHidden += 1;
        if ((node.activation ?? "tanh") !== other) {
          mismatches += 1;
        }
      }
    }
    if (sharedHidden > 0) {
      activationDiff = 0.25 * (mismatches / sharedHidden);
    }
  }

  return (
    (coefficients.excess * excess) / n +
    (coefficients.disjoint * disjoint) / n +
    coefficients.weight * meanWeightDiff +
    activationDiff
  );
}

function sortedByInnovation(connections: readonly ConnectionGene[]): readonly ConnectionGene[] {
  for (let i = 1; i < connections.length; i++) {
    if (connections[i]!.innovation < connections[i - 1]!.innovation) {
      return [...connections].sort((x, y) => x.innovation - y.innovation);
    }
  }
  return connections;
}
