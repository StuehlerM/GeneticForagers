import type { Rng } from "../rng";
import type { InnovationTracker } from "./innovation";
import {
  ACTIVATION_FNS,
  cloneGenome,
  type ConnectionGene,
  INITIAL_WEIGHT_RANGE,
  type NeatGenome,
  type NodeGene,
} from "./neatGenome";

const SPLIT_INBOUND_WEIGHT = 1; // classic NEAT: in->new keeps signal, new->out keeps old weight
const RECURRENT_WEIGHT_RANGE = 0.8;

/**
 * Add-node mutation: pick an enabled non-recurrent connection, disable it, and
 * route it through a fresh hidden node (in->new weight 1, new->out old weight).
 * Preserves the network's function at birth while creating room for deeper
 * features to evolve.
 */
export function addNode(
  rng: Rng,
  tracker: InnovationTracker,
  genome: NeatGenome,
): NeatGenome {
  const copy = cloneGenome(genome);
  const enabled = copy.connections.filter((c) => c.enabled && !c.recurrent);
  if (enabled.length === 0) {
    return copy;
  }
  const split = rng.pick(enabled);
  const candidateNodeId = tracker.nodeIdForSplit(split.innovation);
  if (copy.nodes.some((n) => n.id === candidateNodeId)) {
    return copy;
  }
  split.enabled = false;

  const newNode: NodeGene = {
    id: candidateNodeId,
    type: "hidden",
    activation: "tanh",
  };
  copy.nodes.push(newNode);
  copy.connections.push(
    connection(tracker, split.from, newNode.id, SPLIT_INBOUND_WEIGHT),
    connection(tracker, newNode.id, split.to, split.weight),
  );
  return copy;
}

/**
 * Add-connection mutation: wire two currently-unconnected nodes with a random
 * weight, respecting the feed-forward rule (source is never an output, target is
 * never an input/bias, and the non-recurrent edge must not close a cycle).
 */
export function addConnection(
  rng: Rng,
  tracker: InnovationTracker,
  genome: NeatGenome,
): NeatGenome {
  const copy = cloneGenome(genome);
  const candidate = pickFeedForwardCandidate(rng, copy);
  if (!candidate) {
    return copy;
  }
  copy.connections.push(
    connection(
      tracker,
      candidate.from,
      candidate.to,
      rng.range(-INITIAL_WEIGHT_RANGE, INITIAL_WEIGHT_RANGE),
    ),
  );
  return copy;
}

/**
 * Add-recurrent-connection mutation: adds a 1-tick memory edge (`recurrent: true`)
 * from any hidden or output node to any hidden or output node (self-loops,
 * feedback between hidden layers, or output->hidden efference copy).
 */
export function addRecurrentConnection(
  rng: Rng,
  tracker: InnovationTracker,
  genome: NeatGenome,
): NeatGenome {
  const copy = cloneGenome(genome);
  const memoryNodes = copy.nodes
    .filter((n) => n.type === "hidden" || n.type === "output")
    .map((n) => n.id);
  if (memoryNodes.length === 0) {
    return copy;
  }
  const existing = new Set(copy.connections.map((c) => `${c.from}->${c.to}`));
  const candidates: { from: number; to: number }[] = [];
  for (const from of memoryNodes) {
    for (const to of memoryNodes) {
      if (existing.has(`${from}->${to}`)) {
        continue;
      }
      // Prefer genuine recurrent topologies: self-loops, backward loops, or output->hidden.
      if (from === to || createsFeedForwardCycle(copy, from, to) || isOutputNode(copy, from)) {
        candidates.push({ from, to });
      }
    }
  }
  if (candidates.length === 0) {
    return copy;
  }
  const chosen = rng.pick(candidates);
  copy.connections.push(
    connection(
      tracker,
      chosen.from,
      chosen.to,
      rng.range(-RECURRENT_WEIGHT_RANGE, RECURRENT_WEIGHT_RANGE),
      true,
    ),
  );
  return copy;
}

/**
 * Explicit structural toggle mutation: flips a random connection's `enabled`
 * flag so NEAT can actively prune dead edges or re-awaken silenced pathways.
 * Guarantees re-enabling a non-recurrent edge never introduces a cycle.
 */
export function toggleConnection(rng: Rng, genome: NeatGenome): NeatGenome {
  const copy = cloneGenome(genome);
  if (copy.connections.length === 0) {
    return copy;
  }
  const enabledCount = copy.connections.reduce((s, c) => s + (c.enabled ? 1 : 0), 0);
  const target = rng.pick(copy.connections);
  if (target.enabled) {
    if (enabledCount > 1) {
      target.enabled = false;
    }
  } else if (
    target.recurrent ||
    !createsEnabledFeedForwardCycle(copy, target.from, target.to)
  ) {
    target.enabled = true;
  }
  return copy;
}

/**
 * Mutates one random hidden node's activation function (e.g. `tanh` -> `sigmoid`,
 * `relu`, `sin`, `abs`, `linear`) so nonlinear gating and oscillatory circuits
 * can evolve natively. Output nodes remain `tanh`.
 */
export function mutateActivation(rng: Rng, genome: NeatGenome): NeatGenome {
  const copy = cloneGenome(genome);
  const hidden = copy.nodes.filter((n) => n.type === "hidden");
  if (hidden.length === 0) {
    return copy;
  }
  const node = rng.pick(hidden);
  const current = node.activation ?? "tanh";
  const others = ACTIVATION_FNS.filter((fn) => fn !== current);
  node.activation = rng.pick(others);
  return copy;
}

function isOutputNode(genome: NeatGenome, id: number): boolean {
  return genome.nodes.some((n) => n.id === id && n.type === "output");
}

function pickFeedForwardCandidate(
  rng: Rng,
  genome: NeatGenome,
): { from: number; to: number } | null {
  const sources = genome.nodes.filter((n) => n.type !== "output").map((n) => n.id);
  const targets = genome.nodes
    .filter((n) => n.type !== "input" && n.type !== "bias")
    .map((n) => n.id);
  const existing = new Set(genome.connections.map((c) => `${c.from}->${c.to}`));

  const candidates: { from: number; to: number }[] = [];
  for (const from of sources) {
    for (const to of targets) {
      if (
        from === to ||
        existing.has(`${from}->${to}`) ||
        createsFeedForwardCycle(genome, from, to)
      ) {
        continue;
      }
      candidates.push({ from, to });
    }
  }
  return candidates.length === 0 ? null : rng.pick(candidates);
}

/** True if adding non-recurrent from->to would close a feed-forward loop. */
function createsFeedForwardCycle(genome: NeatGenome, from: number, to: number): boolean {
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
    for (const conn of genome.connections) {
      if (!conn.recurrent && conn.from === node) {
        stack.push(conn.to);
      }
    }
  }
  return false;
}

function createsEnabledFeedForwardCycle(
  genome: NeatGenome,
  from: number,
  to: number,
): boolean {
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
    for (const conn of genome.connections) {
      if (conn.enabled && !conn.recurrent && conn.from === node) {
        stack.push(conn.to);
      }
    }
  }
  return false;
}

function connection(
  tracker: InnovationTracker,
  from: number,
  to: number,
  weight: number,
  recurrent = false,
): ConnectionGene {
  return recurrent
    ? {
        innovation: tracker.connectionInnovation(from, to),
        from,
        to,
        weight,
        enabled: true,
        recurrent: true,
      }
    : {
        innovation: tracker.connectionInnovation(from, to),
        from,
        to,
        weight,
        enabled: true,
      };
}
