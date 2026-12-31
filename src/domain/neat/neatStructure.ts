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

/**
 * Structural synaptic-pruning mutation: removes dead disabled connections first
 * (75% priority when disabled genes exist, preventing unbounded dead-gene bloat),
 * or prunes an enabled connection biased toward smaller `|weight|` (biological
 * use-it-or-lose-it synaptic pruning) while keeping at least one enabled edge.
 */
export function removeConnection(rng: Rng, genome: NeatGenome): NeatGenome {
  const copy = cloneGenome(genome);
  if (copy.connections.length === 0) {
    return copy;
  }
  const disabledIndices: number[] = [];
  const enabledIndices: number[] = [];
  for (let i = 0; i < copy.connections.length; i++) {
    if (copy.connections[i]!.enabled) {
      enabledIndices.push(i);
    } else {
      disabledIndices.push(i);
    }
  }

  let removeIdx = -1;
  if (disabledIndices.length > 0 && (enabledIndices.length <= 1 || rng.next() < 0.75)) {
    removeIdx = rng.pick(disabledIndices);
  } else if (enabledIndices.length > 1) {
    // 2-candidate tournament: bias pruning toward weaker, near-zero synapses.
    const a = rng.pick(enabledIndices);
    const b = rng.pick(enabledIndices);
    removeIdx =
      Math.abs(copy.connections[a]!.weight) <= Math.abs(copy.connections[b]!.weight) ? a : b;
  }
  if (removeIdx >= 0) {
    copy.connections.splice(removeIdx, 1);
  }
  return copy;
}

/**
 * Structural neuron-pruning mutation: removes a hidden node (biased toward
 * nodes with the weakest total enabled outgoing weight so vestigial neurons
 * are shed before load-bearing interneurons) together with its incident edges.
 * If the removed node had a disabled direct bypass edge between its sole
 * feed-forward predecessor and successor, re-enables that bypass safely.
 */
export function removeNode(rng: Rng, genome: NeatGenome): NeatGenome {
  const copy = cloneGenome(genome);
  const hidden = copy.nodes.filter((n) => n.type === "hidden");
  if (hidden.length === 0) {
    return copy;
  }

  const outStrength = new Map<number, number>();
  for (const h of hidden) {
    outStrength.set(h.id, 0);
  }
  for (const c of copy.connections) {
    if (c.enabled && outStrength.has(c.from)) {
      outStrength.set(c.from, (outStrength.get(c.from) ?? 0) + Math.abs(c.weight));
    }
  }

  // Prefer zero-output dead nodes immediately; otherwise 2-way tournament on weakest output.
  const dead = hidden.filter((h) => (outStrength.get(h.id) ?? 0) === 0);
  let victim: NodeGene;
  if (dead.length > 0) {
    victim = rng.pick(dead);
  } else {
    const a = rng.pick(hidden);
    const b = rng.pick(hidden);
    victim = (outStrength.get(a.id) ?? 0) <= (outStrength.get(b.id) ?? 0) ? a : b;
  }

  // If victim was a 1-in / 1-out relay from an earlier split, restore its disabled bypass if acyclic.
  const ffIn = copy.connections.filter((c) => c.enabled && !c.recurrent && c.to === victim.id);
  const ffOut = copy.connections.filter((c) => c.enabled && !c.recurrent && c.from === victim.id);
  if (ffIn.length === 1 && ffOut.length === 1) {
    const bypass = copy.connections.find(
      (c) => !c.enabled && !c.recurrent && c.from === ffIn[0]!.from && c.to === ffOut[0]!.to,
    );
    if (bypass && !createsEnabledFeedForwardCycle(copy, bypass.from, bypass.to)) {
      bypass.enabled = true;
    }
  }

  const remainingNodes = copy.nodes.filter((n) => n.id !== victim.id);
  const remainingConns = copy.connections.filter(
    (c) => c.from !== victim.id && c.to !== victim.id,
  );
  return {
    inputs: copy.inputs,
    outputs: copy.outputs,
    nodes: remainingNodes,
    connections: remainingConns,
  };
}

/**
 * Lossless dead-structure garbage collection: removes hidden nodes that can
 * mathematically never affect any output (no enabled path to any output, or no
 * enabled path from any input/bias/output/sigmoid source), along with edges
 * attached to removed nodes. Preserves network outputs identically.
 */
export function pruneDeadStructure(genome: NeatGenome): NeatGenome {
  const hiddenIds = new Set(
    genome.nodes.filter((n) => n.type === "hidden").map((n) => n.id),
  );
  if (hiddenIds.size === 0) {
    return cloneGenome(genome);
  }

  const forwardAdj = new Map<number, number[]>();
  const reverseAdj = new Map<number, number[]>();
  for (const c of genome.connections) {
    if (!c.enabled) {
      continue;
    }
    let f = forwardAdj.get(c.from);
    if (!f) {
      f = [];
      forwardAdj.set(c.from, f);
    }
    f.push(c.to);

    let r = reverseAdj.get(c.to);
    if (!r) {
      r = [];
      reverseAdj.set(c.to, r);
    }
    r.push(c.from);
  }

  // Backward reachability: every node with an enabled path to at least one output.
  const canReachOutput = new Set<number>();
  const backStack: number[] = [];
  for (const n of genome.nodes) {
    if (n.type === "output") {
      canReachOutput.add(n.id);
      backStack.push(n.id);
    }
  }
  while (backStack.length > 0) {
    const cur = backStack.pop()!;
    for (const prev of reverseAdj.get(cur) ?? []) {
      if (!canReachOutput.has(prev)) {
        canReachOutput.add(prev);
        backStack.push(prev);
      }
    }
  }

  // Forward reachability: every node reachable from inputs, bias, outputs (efference),
  // or non-zero-at-0 activations (`sigmoid(0) = 0.5`).
  const hasSignal = new Set<number>();
  const fwdStack: number[] = [];
  for (const n of genome.nodes) {
    if (n.type !== "hidden" || n.activation === "sigmoid") {
      hasSignal.add(n.id);
      fwdStack.push(n.id);
    }
  }
  while (fwdStack.length > 0) {
    const cur = fwdStack.pop()!;
    for (const next of forwardAdj.get(cur) ?? []) {
      if (!hasSignal.has(next)) {
        hasSignal.add(next);
        fwdStack.push(next);
      }
    }
  }

  const keepNode = new Set<number>();
  for (const n of genome.nodes) {
    if (n.type !== "hidden" || (canReachOutput.has(n.id) && hasSignal.has(n.id))) {
      keepNode.add(n.id);
    }
  }

  return {
    inputs: genome.inputs,
    outputs: genome.outputs,
    nodes: genome.nodes.filter((n) => keepNode.has(n.id)).map((n) => ({ ...n })),
    connections: genome.connections
      .filter((c) => keepNode.has(c.from) && keepNode.has(c.to))
      .map((c) => ({ ...c })),
  };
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
