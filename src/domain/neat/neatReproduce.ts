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
  pruneDeadStructure,
  removeConnection,
  removeNode,
  toggleConnection,
} from "./neatStructure";

/** Per-reproduction structural mutation rates (balanced complexification + pruning). */
export const ADD_NODE_PROBABILITY = 0.06;
export const REMOVE_NODE_PROBABILITY = 0.04;
export const ADD_CONNECTION_PROBABILITY = 0.1;
export const ADD_RECURRENT_PROBABILITY = 0.07;
export const REMOVE_CONNECTION_PROBABILITY = 0.28;
export const TOGGLE_CONNECTION_PROBABILITY = 0.04;
export const MUTATE_ACTIVATION_PROBABILITY = 0.1;

export interface NeatMutationParams {
  readonly weight?: Partial<WeightMutationParams>;
  readonly addNodeProbability?: number;
  readonly removeNodeProbability?: number;
  readonly addConnectionProbability?: number;
  readonly addRecurrentProbability?: number;
  readonly removeConnectionProbability?: number;
  readonly toggleConnectionProbability?: number;
  readonly mutateActivationProbability?: number;
}

/**
 * Mutates weights, then applies balanced structural mutations: adding or
 * pruning hidden nodes, feed-forward edges, and 1-tick recurrent memory edges,
 * toggling connections, evolving hidden-node activations, and garbage-collecting
 * strictly dead hidden nodes so neutral structural bloat cannot ratchet forever.
 */
export function mutateNeat(
  rng: Rng,
  tracker: InnovationTracker,
  genome: NeatGenome,
  params: NeatMutationParams = {},
): NeatGenome {
  const addNodeProb = params.addNodeProbability ?? ADD_NODE_PROBABILITY;
  const removeNodeProb = params.removeNodeProbability ?? REMOVE_NODE_PROBABILITY;
  const addConnProb = params.addConnectionProbability ?? ADD_CONNECTION_PROBABILITY;
  const addRecProb = params.addRecurrentProbability ?? ADD_RECURRENT_PROBABILITY;
  const removeConnProb = params.removeConnectionProbability ?? REMOVE_CONNECTION_PROBABILITY;
  const toggleProb = params.toggleConnectionProbability ?? TOGGLE_CONNECTION_PROBABILITY;
  const actProb = params.mutateActivationProbability ?? MUTATE_ACTIVATION_PROBABILITY;

  let child = mutateWeights(rng, genome, params.weight);
  const addedNode = rng.next() < addNodeProb;
  if (addedNode) {
    child = addNode(rng, tracker, child);
  } else if (rng.next() < removeNodeProb) {
    child = removeNode(rng, child);
  }
  if (rng.next() < addConnProb) {
    child = addConnection(rng, tracker, child);
  }
  if (rng.next() < addRecProb) {
    child = addRecurrentConnection(rng, tracker, child);
  }
  if (rng.next() < removeConnProb) {
    child = removeConnection(rng, child);
  }
  if (rng.next() < toggleProb) {
    child = toggleConnection(rng, child);
  }
  if (rng.next() < actProb) {
    child = mutateActivation(rng, child);
  }
  return pruneDeadStructure(child);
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
