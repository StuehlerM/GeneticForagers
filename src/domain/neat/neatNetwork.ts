import type { Brain } from "../brain";
import {
  type ActivationFn,
  biasNodeId,
  type ConnectionGene,
  type NeatGenome,
} from "./neatGenome";

const BIAS_VALUE = 1;
const RECURRENT_SAFE_CLAMP = 4;

const ACT_TANH = 0;
const ACT_SIGMOID = 1;
const ACT_RELU = 2;
const ACT_SIN = 3;
const ACT_ABS = 4;
const ACT_LINEAR = 5;

function encodeActivation(fn: ActivationFn | undefined): number {
  switch (fn) {
    case "sigmoid":
      return ACT_SIGMOID;
    case "relu":
      return ACT_RELU;
    case "sin":
      return ACT_SIN;
    case "abs":
      return ACT_ABS;
    case "linear":
      return ACT_LINEAR;
    default:
      return ACT_TANH;
  }
}

function applyActivation(code: number, sum: number): number {
  switch (code) {
    case ACT_SIGMOID: {
      const clamped = sum < -20 ? -20 : sum > 20 ? 20 : sum;
      return 1 / (1 + Math.exp(-clamped));
    }
    case ACT_RELU:
      return sum <= 0 ? 0 : sum > RECURRENT_SAFE_CLAMP ? RECURRENT_SAFE_CLAMP : sum;
    case ACT_SIN:
      return Math.sin(sum);
    case ACT_ABS: {
      const a = Math.abs(sum);
      return a > RECURRENT_SAFE_CLAMP ? RECURRENT_SAFE_CLAMP : a;
    }
    case ACT_LINEAR:
      return sum < -RECURRENT_SAFE_CLAMP
        ? -RECURRENT_SAFE_CLAMP
        : sum > RECURRENT_SAFE_CLAMP
          ? RECURRENT_SAFE_CLAMP
          : sum;
    default:
      return Math.tanh(sum);
  }
}

/**
 * Expresses a NEAT genome into a compiled recurrent-capable {@link Brain}.
 * Non-recurrent edges form a feed-forward DAG evaluated in a single topological
 * pass; recurrent edges (`conn.recurrent === true`) read the source node's
 * activation from the previous tick, providing 1-tick working memory.
 */
export function expressNetwork(genome: NeatGenome): Brain {
  const biasId = biasNodeId(genome.inputs);
  const inputIds = genome.nodes.filter((n) => n.type === "input").map((n) => n.id);
  const outputIds = genome.nodes
    .filter((n) => n.type === "output")
    .map((n) => n.id)
    .sort((a, b) => a - b);

  const ffIncoming = groupEnabledByTarget(genome.connections, false);
  const recIncoming = groupEnabledByTarget(genome.connections, true);
  const orderIds = topologicalOrder(genome, ffIncoming, recIncoming);

  const indexById = new Map<number, number>();
  const nodeById = new Map(genome.nodes.map((n) => [n.id, n] as const));
  genome.nodes.forEach((n, idx) => indexById.set(n.id, idx));

  const nodeCount = genome.nodes.length;
  const inputIndices = Int32Array.from(inputIds, (id) => indexById.get(id) ?? -1);
  const biasIndex = indexById.get(biasId) ?? -1;
  const outputIndices = Int32Array.from(outputIds, (id) => indexById.get(id) ?? -1);
  const evalOrder = Int32Array.from(orderIds, (id) => indexById.get(id) ?? -1);
  const evalActivations = Uint8Array.from(orderIds, (id) => {
    const node = nodeById.get(id);
    // Outputs always stay tanh so action thresholds remain well-calibrated.
    return node?.type === "hidden" ? encodeActivation(node.activation) : ACT_TANH;
  });

  // Pack feed-forward and recurrent edges into CSR typed arrays.
  const connOffsets = new Int32Array(evalOrder.length + 1);
  let totalConns = 0;
  for (let i = 0; i < orderIds.length; i++) {
    connOffsets[i] = totalConns;
    const id = orderIds[i]!;
    totalConns += (ffIncoming.get(id) ?? []).length + (recIncoming.get(id) ?? []).length;
  }
  connOffsets[orderIds.length] = totalConns;

  const connSources = new Int32Array(totalConns);
  const connWeights = new Float64Array(totalConns);
  const connIsRecurrent = new Uint8Array(totalConns);
  let cursor = 0;
  for (let i = 0; i < orderIds.length; i++) {
    const id = orderIds[i]!;
    for (const conn of ffIncoming.get(id) ?? []) {
      connSources[cursor] = indexById.get(conn.from) ?? -1;
      connWeights[cursor] = conn.weight;
      connIsRecurrent[cursor] = 0;
      cursor++;
    }
    for (const conn of recIncoming.get(id) ?? []) {
      connSources[cursor] = indexById.get(conn.from) ?? -1;
      connWeights[cursor] = conn.weight;
      connIsRecurrent[cursor] = 1;
      cursor++;
    }
  }

  return new NeatNetwork(
    genome.inputs,
    nodeCount,
    inputIndices,
    biasIndex,
    outputIndices,
    evalOrder,
    evalActivations,
    connOffsets,
    connSources,
    connWeights,
    connIsRecurrent,
  );
}

/** A compiled feed-forward + 1-tick recurrent NEAT network backed by typed arrays. */
class NeatNetwork implements Brain {
  private readonly values: Float64Array;
  private readonly prevValues: Float64Array;

  constructor(
    private readonly inputSize: number,
    nodeCount: number,
    private readonly inputIndices: Int32Array,
    private readonly biasIndex: number,
    private readonly outputIndices: Int32Array,
    private readonly evalOrder: Int32Array,
    private readonly evalActivations: Uint8Array,
    private readonly connOffsets: Int32Array,
    private readonly connSources: Int32Array,
    private readonly connWeights: Float64Array,
    private readonly connIsRecurrent: Uint8Array,
  ) {
    this.values = new Float64Array(nodeCount);
    this.prevValues = new Float64Array(nodeCount);
  }

  decide(inputs: number[]): number[] {
    if (inputs.length !== this.inputSize) {
      throw new Error(
        `NeatNetwork.decide: expected ${this.inputSize} inputs, got ${inputs.length}`,
      );
    }
    const vals = this.values;
    const prev = this.prevValues;
    vals.fill(0);

    const inIdx = this.inputIndices;
    for (let i = 0; i < inIdx.length; i++) {
      const slot = inIdx[i]!;
      if (slot >= 0) {
        vals[slot] = inputs[i]!;
      }
    }
    if (this.biasIndex >= 0) {
      vals[this.biasIndex] = BIAS_VALUE;
    }

    const order = this.evalOrder;
    const acts = this.evalActivations;
    const offsets = this.connOffsets;
    const sources = this.connSources;
    const weights = this.connWeights;
    const isRec = this.connIsRecurrent;
    for (let i = 0; i < order.length; i++) {
      let sum = 0;
      const start = offsets[i]!;
      const end = offsets[i + 1]!;
      for (let c = start; c < end; c++) {
        const src = sources[c]!;
        if (src >= 0) {
          sum += weights[c]! * (isRec[c] ? prev[src]! : vals[src]!);
        }
      }
      vals[order[i]!] = applyActivation(acts[i]!, sum);
    }

    prev.set(vals);

    const outIdx = this.outputIndices;
    const result = new Array<number>(outIdx.length);
    for (let i = 0; i < outIdx.length; i++) {
      const slot = outIdx[i]!;
      result[i] = slot >= 0 ? vals[slot]! : 0;
    }
    return result;
  }
}

function groupEnabledByTarget(
  connections: readonly ConnectionGene[],
  recurrentOnly: boolean,
): Map<number, ConnectionGene[]> {
  const incoming = new Map<number, ConnectionGene[]>();
  for (const conn of connections) {
    if (!conn.enabled || Boolean(conn.recurrent) !== recurrentOnly) {
      continue;
    }
    const list = incoming.get(conn.to);
    if (list) {
      list.push(conn);
    } else {
      incoming.set(conn.to, [conn]);
    }
  }
  return incoming;
}

/**
 * Kahn topological sort over enabled non-recurrent edges. Any node that has
 * incoming feed-forward OR recurrent edges is included in the returned order.
 * Throws if the feed-forward subgraph contains a cycle.
 */
function topologicalOrder(
  genome: NeatGenome,
  ffIncoming: ReadonlyMap<number, ConnectionGene[]>,
  recIncoming: ReadonlyMap<number, ConnectionGene[]>,
): number[] {
  const inDegree = new Map<number, number>();
  const dependents = new Map<number, number[]>();
  for (const node of genome.nodes) {
    inDegree.set(node.id, 0);
  }
  for (const [target, conns] of ffIncoming) {
    inDegree.set(target, conns.length);
    for (const conn of conns) {
      const list = dependents.get(conn.from);
      if (list) {
        list.push(target);
      } else {
        dependents.set(conn.from, [target]);
      }
    }
  }

  const computable = new Set<number>([...ffIncoming.keys(), ...recIncoming.keys()]);
  const ready = genome.nodes.map((n) => n.id).filter((id) => (inDegree.get(id) ?? 0) === 0);
  const computed: number[] = [];
  while (ready.length > 0) {
    const id = ready.shift() as number;
    if (computable.has(id)) {
      computed.push(id);
    }
    for (const target of dependents.get(id) ?? []) {
      const remaining = (inDegree.get(target) ?? 0) - 1;
      inDegree.set(target, remaining);
      if (remaining === 0) {
        ready.push(target);
      }
    }
  }

  if (computed.length !== computable.size) {
    throw new Error("expressNetwork: genome contains a cycle");
  }
  return computed;
}
