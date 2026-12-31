import { PERCEPTION_SIZE } from "./perception";

const OUTPUT_SIZE = 6; // moveX, moveY, eatDesire, drinkDesire, breedDesire, attackDesire

/** Human-readable labels for each output slot (used by the brain inspector). */
export const ACTION_LABELS: readonly string[] = [
  "moveX",
  "moveY",
  "eat",
  "drink",
  "breed",
  "attack",
];

/** The input/output shape a brain must satisfy; NEAT grows the hidden structure. */
export interface Topology {
  readonly inputs: number;
  readonly outputs: number;
  /**
   * Optional starting hidden layer widths (e.g. `[8, 4]` seeds two hidden
   * layers of 8 and 4 interneurons). NEAT still complexifies on top of this.
   */
  readonly hiddenLayers?: readonly number[];
  /** Optional residual skip connections from inputs directly to outputs (0..1 density). */
  readonly skipDensity?: number;
}

/** Total number of initial hidden nodes defined by a topology. */
export function initialHiddenCount(topology: Topology): number {
  return (topology.hiddenLayers ?? []).reduce((sum, n) => sum + Math.max(0, n), 0);
}

export const DEFAULT_TOPOLOGY: Topology = {
  inputs: PERCEPTION_SIZE,
  outputs: OUTPUT_SIZE,
  hiddenLayers: [7, 4],
  skipDensity: 0.4,
};

/** A brain turns a perception vector into action outputs. */
export interface Brain {
  decide(inputs: number[]): number[];
}
