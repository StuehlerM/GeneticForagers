import type { Rng } from "../rng";
import type { InnovationTracker } from "./innovation";
import { crossoverNeat } from "./neatCrossover";
import type { NeatGenome } from "./neatGenome";
import { mutateWeights, type WeightMutationParams } from "./neatMutation";
import {
  addConnection,
  addNode,
  addRecurrentConnection,
  mutateActivation,
  toggleConnection,
} from "./neatStructure";

/** Per-reproduction structural mutation rates (rich architectural evolution). */
export const ADD_NODE_PROBABILITY = 0.06;
export const ADD_CONNECTION_PROBABILITY = 0.12;
export const ADD_RECURRENT_PROBABILITY = 0.08;
export const TOGGLE_CONNECTION_PROBABILITY = 0.06;
export const MUTATE_ACTIVATION_PROBABILITY = 0.1;

export interface NeatMutationParams {
  readonly weight?: Partial<WeightMutationParams>;
  readonly addNodeProbability?: number;
  readonly addConnectionProbability?: number;
  readonly addRecurrentProbability?: number;
  readonly toggleConnectionProbability?: number;
  readonly mutateActivationProbability?: number;
}

/**
 * Mutates weights, then applies structural mutations: adding hidden nodes,
 * feed-forward edges, 1-tick recurrent memory edges, toggling/pruning edges,
 * and evolving hidden-node activation functions.
 */
export function mutateNeat(
  rng: Rng,
  tracker: InnovationTracker,
  genome: NeatGenome,
  params: NeatMutationParams = {},
): NeatGenome {
  const addNodeProb = params.addNodeProbability ?? ADD_NODE_PROBABILITY;
  const addConnProb = params.addConnectionProbability ?? ADD_CONNECTION_PROBABILITY;
  const addRecProb = params.addRecurrentProbability ?? ADD_RECURRENT_PROBABILITY;
  const toggleProb = params.toggleConnectionProbability ?? TOGGLE_CONNECTION_PROBABILITY;
  const actProb = params.mutateActivationProbability ?? MUTATE_ACTIVATION_PROBABILITY;

  let child = mutateWeights(rng, genome, params.weight);
  if (rng.next() < addNodeProb) {
    child = addNode(rng, tracker, child);
  }
  if (rng.next() < addConnProb) {
    child = addConnection(rng, tracker, child);
  }
  if (rng.next() < addRecProb) {
    child = addRecurrentConnection(rng, tracker, child);
  }
  if (rng.next() < toggleProb) {
    child = toggleConnection(rng, child);
  }
  if (rng.next() < actProb) {
    child = mutateActivation(rng, child);
  }
  return child;
}

/** Full brain reproduction: innovation-aligned crossover followed by mutation. */
export function neatOffspring(
  rng: Rng,
  tracker: InnovationTracker,
  parentA: NeatGenome,
  fitnessA: number,
  parentB: NeatGenome,
  fitnessB: number,
  params: NeatMutationParams = {},
): NeatGenome {
  const child = crossoverNeat(rng, parentA, fitnessA, parentB, fitnessB);
  return mutateNeat(rng, tracker, child, params);
}
