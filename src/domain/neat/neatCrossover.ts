import type { Rng } from "../rng";
import type { ConnectionGene, NeatGenome, NodeGene } from "./neatGenome";

/** Chance a matched gene stays disabled in the child if disabled in either parent. */
const PROBABILITY_KEEP_DISABLED = 0.75;

/**
 * NEAT crossover aligned by innovation number:
 * - matching genes take their weight/enabled from a randomly chosen parent
 *   (with a chance to stay disabled if either parent had it disabled);
 * - disjoint/excess genes come from the fitter parent, or from both when the
 *   parents are equally fit.
 * Parents are never mutated.
 */
export function crossoverNeat(
  rng: Rng,
  parentA: NeatGenome,
  fitnessA: number,
  parentB: NeatGenome,
  fitnessB: number,
): NeatGenome {
  const aByInnovation = byInnovation(parentA);
  const bByInnovation = byInnovation(parentB);
  const takeAExtra = fitnessA >= fitnessB;
  const takeBExtra = fitnessB >= fitnessA;

  const connections: ConnectionGene[] = [];
  for (const innovation of unionSorted(aByInnovation, bByInnovation)) {
    const geneA = aByInnovation.get(innovation);
    const geneB = bByInnovation.get(innovation);
    if (geneA && geneB) {
      const inherited = inheritMatching(rng, geneA, geneB);
      if (inherited.recurrent || !wouldCreateCycle(connections, inherited.from, inherited.to)) {
        connections.push(inherited);
      }
    } else if (geneA && takeAExtra) {
      if (geneA.recurrent || !wouldCreateCycle(connections, geneA.from, geneA.to)) {
        connections.push({ ...geneA });
      }
    } else if (geneB && takeBExtra) {
      if (geneB.recurrent || !wouldCreateCycle(connections, geneB.from, geneB.to)) {
        connections.push({ ...geneB });
      }
    }
  }

  return {
    inputs: parentA.inputs,
    outputs: parentA.outputs,
    nodes: mergeNodes(rng, parentA, fitnessA, parentB, fitnessB, connections),
    connections,
  };
}

/** Prevents crossover from combining conflicting non-recurrent edges into a cycle. */
function wouldCreateCycle(
  existing: readonly ConnectionGene[],
  from: number,
  to: number,
): boolean {
  if (from === to) {
    return true;
  }
  const stack = [to];
  const seen = new Set<number>();
  while (stack.length > 0) {
    const node = stack.pop() as number;
    if (node === from) {
      return true;
    }
    if (seen.has(node)) {
      continue;
    }
    seen.add(node);
    for (const conn of existing) {
      if (!conn.recurrent && conn.from === node) {
        stack.push(conn.to);
      }
    }
  }
  return false;
}

function inheritMatching(rng: Rng, a: ConnectionGene, b: ConnectionGene): ConnectionGene {
  const base = rng.next() < 0.5 ? a : b;
  const gene: ConnectionGene = { ...base };
  if (!a.enabled || !b.enabled) {
    gene.enabled = rng.next() >= PROBABILITY_KEEP_DISABLED;
  }
  return gene;
}

/** Child needs every node its inherited connections touch, plus the fixed I/O nodes. */
function mergeNodes(
  rng: Rng,
  parentA: NeatGenome,
  fitnessA: number,
  parentB: NeatGenome,
  fitnessB: number,
  connections: readonly ConnectionGene[],
): NodeGene[] {
  const aNodes = new Map(parentA.nodes.map((n) => [n.id, n] as const));
  const bNodes = new Map(parentB.nodes.map((n) => [n.id, n] as const));
  const needed = new Set<number>();
  for (const node of parentA.nodes) {
    if (node.type !== "hidden") {
      needed.add(node.id); // always keep inputs, bias, outputs
    }
  }
  for (const conn of connections) {
    needed.add(conn.from);
    needed.add(conn.to);
  }
  return [...needed]
    .sort((a, b) => a - b)
    .map((id) => {
      const na = aNodes.get(id);
      const nb = bNodes.get(id);
      if (na && nb) {
        if (fitnessA > fitnessB) return { ...na };
        if (fitnessB > fitnessA) return { ...nb };
        return rng.next() < 0.5 ? { ...na } : { ...nb };
      }
      return { ...(na ?? nb)! };
    });
}

function byInnovation(genome: NeatGenome): Map<number, ConnectionGene> {
  return new Map(genome.connections.map((c) => [c.innovation, c]));
}

function unionSorted(
  a: ReadonlyMap<number, ConnectionGene>,
  b: ReadonlyMap<number, ConnectionGene>,
): number[] {
  return [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => x - y);
}
