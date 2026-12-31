import type { Rng } from "../rng";
import type { InnovationTracker } from "./innovation";

/** Random weights for a fresh connection are drawn from [-range, range]. */
export const INITIAL_WEIGHT_RANGE = 1;

export type NodeType = "input" | "bias" | "output" | "hidden";

/** Evolvable hidden-node activation functions (all bounded/clamped for RNN safety). */
export const ACTIVATION_FNS = [
  "tanh",
  "sigmoid",
  "relu",
  "sin",
  "abs",
  "linear",
] as const;

export type ActivationFn = (typeof ACTIVATION_FNS)[number];

export interface NodeGene {
  readonly id: number;
  readonly type: NodeType;
  /** Activation function (hidden nodes may evolve this; defaults to `"tanh"`). */
  activation?: ActivationFn;
}

export interface ConnectionGene {
  readonly innovation: number;
  readonly from: number;
  readonly to: number;
  weight: number;
  enabled: boolean;
  /** If true, reads `from`'s activation from the previous tick (1-tick working memory). */
  recurrent?: boolean;
}

/** A NEAT brain genome: typed nodes plus innovation-numbered connections. */
export interface NeatGenome {
  readonly inputs: number;
  readonly outputs: number;
  readonly nodes: NodeGene[];
  readonly connections: ConnectionGene[];
}

/**
 * Node-id layout is fixed so the same structural role always maps to the same id:
 * inputs `0..inputs-1`, bias `inputs`, outputs `inputs+1 .. inputs+outputs`.
 * Hidden nodes created later start right after, which this returns.
 */
export function firstHiddenNodeId(inputs: number, outputs: number): number {
  return inputs + 1 + outputs;
}

/** Id of the single bias node (value fixed to 1 during activation). */
export function biasNodeId(inputs: number): number {
  return inputs;
}

/**
 * Builds the initial fully-connected, hidden-less genome: every input and the
 * bias node wired to every output with a random weight. Connections take their
 * innovation numbers from the shared tracker so sibling genomes align.
 */
export function createMinimalGenome(
  rng: Rng,
  tracker: InnovationTracker,
  inputs: number,
  outputs: number,
): NeatGenome {
  const nodes = createInitialNodes(inputs, outputs);
  const outputIds = nodes.filter((n) => n.type === "output").map((n) => n.id);
  const sourceIds = nodes.filter((n) => n.type !== "output").map((n) => n.id);
  const weightRange = Math.min(INITIAL_WEIGHT_RANGE, 1.5 / Math.sqrt(sourceIds.length));

  const connections: ConnectionGene[] = [];
  for (const to of outputIds) {
    for (const from of sourceIds) {
      connections.push({
        innovation: tracker.connectionInnovation(from, to),
        from,
        to,
        weight: rng.range(-weightRange, weightRange),
        enabled: true,
      });
    }
  }

  return { inputs, outputs, nodes, connections };
}

/**
 * Builds a multi-layer NEAT genome seeded with `hiddenLayers` (e.g. `[8, 5]`
 * creates two hidden layers of 8 and 5 interneurons). Adjacent layers are fully
 * wired (plus bias into every hidden and output node), and optional residual
 * skip connections (`skipDensity` in `[0, 1]`) wire a deterministic subset of
 * direct input/first-hidden pathways to outputs so early reflexes can emerge
 * quickly while deeper layers evolve richer nonlinear coordination.
 */
export function createSeededGenome(
  rng: Rng,
  tracker: InnovationTracker,
  inputs: number,
  outputs: number,
  hiddenLayers: readonly number[] | number,
  skipDensity = 0,
  layerDensity = 1,
): NeatGenome {
  const widths = (
    typeof hiddenLayers === "number" ? (hiddenLayers > 0 ? [hiddenLayers] : []) : hiddenLayers
  ).filter((w) => w > 0);
  if (widths.length === 0) {
    return createMinimalGenome(rng, tracker, inputs, outputs);
  }

  const nodes = createInitialNodes(inputs, outputs);
  const biasId = biasNodeId(inputs);
  const inputIds = nodes.filter((n) => n.type === "input").map((n) => n.id);
  const outputIds = nodes.filter((n) => n.type === "output").map((n) => n.id);

  let nextHiddenId = firstHiddenNodeId(inputs, outputs);
  const layers: number[][] = [];
  for (const width of widths) {
    const layerIds: number[] = [];
    for (let i = 0; i < width; i++) {
      const id = nextHiddenId++;
      layerIds.push(id);
      nodes.push({ id, type: "hidden" });
    }
    layers.push(layerIds);
  }

  const connections: ConnectionGene[] = [];
  const addedEdges = new Set<string>();
  const addEdge = (from: number, to: number, weightRange: number): void => {
    const key = `${from}->${to}`;
    if (addedEdges.has(key)) {
      return;
    }
    addedEdges.add(key);
    connections.push({
      innovation: tracker.connectionInnovation(from, to),
      from,
      to,
      weight: rng.range(-weightRange, weightRange),
      enabled: true,
    });
  };

  // Wire sequential layers: inputs -> h[0] -> h[1] -> ... -> outputs (with bias at each layer).
  // When `layerDensity < 1`, the wide input -> h[0] projection uses a deterministic
  // receptive-field mask so every gen-0 sibling shares innovations while avoiding
  // hundreds of redundant initial wires, and every input reaches at least one h[0] node.
  const clampedLayerDensity = Math.min(1, Math.max(0, layerDensity));
  let prevLayer = inputIds;
  for (let layerIdx = 0; layerIdx < layers.length; layerIdx++) {
    const layerIds = layers[layerIdx]!;
    const useSparse = layerIdx === 0 && clampedLayerDensity < 1;
    const expectedFanIn = useSparse
      ? Math.max(2, Math.round(prevLayer.length * clampedLayerDensity)) + 1
      : prevLayer.length + 1;
    const range = Math.min(INITIAL_WEIGHT_RANGE, 1.5 / Math.sqrt(expectedFanIn));
    if (useSparse) {
      for (let i = 0; i < prevLayer.length; i++) {
        const from = prevLayer[i]!;
        let wired = false;
        for (let h = 0; h < layerIds.length; h++) {
          if (skipSlotSelected(i + 17, h + 31, clampedLayerDensity)) {
            addEdge(from, layerIds[h]!, range);
            wired = true;
          }
        }
        if (!wired) {
          addEdge(from, layerIds[i % layerIds.length]!, range);
        }
      }
      for (const to of layerIds) {
        addEdge(biasId, to, range);
      }
    } else {
      for (const to of layerIds) {
        for (const from of prevLayer) {
          addEdge(from, to, range);
        }
        addEdge(biasId, to, range);
      }
    }
    prevLayer = layerIds;
  }

  // Final hidden layer + bias -> outputs.
  const outFanIn = prevLayer.length + 1;
  const outRange = Math.min(INITIAL_WEIGHT_RANGE, 1.5 / Math.sqrt(outFanIn));
  for (const to of outputIds) {
    for (const from of prevLayer) {
      addEdge(from, to, outRange);
    }
    addEdge(biasId, to, outRange);
  }

  // Optional deterministic residual skip connections from inputs -> outputs
  // (same structural edges across siblings so crossover aligns them by innovation).
  const clampedSkip = Math.min(1, Math.max(0, skipDensity));
  if (clampedSkip > 0) {
    const skipRange = Math.min(INITIAL_WEIGHT_RANGE, 1.0 / Math.sqrt(inputIds.length));
    for (let o = 0; o < outputIds.length; o++) {
      const to = outputIds[o]!;
      for (let i = 0; i < inputIds.length; i++) {
        if (skipSlotSelected(i, o, clampedSkip)) {
          addEdge(inputIds[i]!, to, skipRange);
        }
      }
    }
  }

  return { inputs, outputs, nodes, connections };
}

/** Deterministic topology-level mask so all gen-0 siblings share skip innovations. */
function skipSlotSelected(inputIndex: number, outputIndex: number, density: number): boolean {
  if (density >= 1) {
    return true;
  }
  const hash = Math.imul(inputIndex + 1, 2654435761) ^ Math.imul(outputIndex + 1, 2246822519);
  const unit = ((hash >>> 0) % 10000) / 10000;
  return unit < density;
}

/** Deep copy so mutation/crossover never alter a parent genome in place. */
export function cloneGenome(genome: NeatGenome): NeatGenome {
  return {
    inputs: genome.inputs,
    outputs: genome.outputs,
    nodes: genome.nodes.map((n) => ({ ...n })),
    connections: genome.connections.map((c) => ({ ...c })),
  };
}

function createInitialNodes(inputs: number, outputs: number): NodeGene[] {
  const nodes: NodeGene[] = [];
  for (let i = 0; i < inputs; i++) {
    nodes.push({ id: i, type: "input" });
  }
  nodes.push({ id: biasNodeId(inputs), type: "bias" });
  for (let o = 0; o < outputs; o++) {
    nodes.push({ id: inputs + 1 + o, type: "output" });
  }
  return nodes;
}
