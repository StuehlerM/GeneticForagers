/** Serializable snapshot of an {@link InnovationTracker} for worker handoffs. */
export interface InnovationSnapshot {
  readonly nextInnovation: number;
  readonly nextNodeId: number;
  readonly connectionHistory: readonly (readonly [string, number])[];
  readonly splitHistory: readonly (readonly [number, number])[];
}

/**
 * Hands out the global historical markings (innovation numbers) NEAT uses to
 * align genes across genomes. Within one reproduction batch, identical
 * structural mutations receive identical numbers so they line up at crossover;
 * `resetBatch` starts a fresh history for the next batch (classic per-generation
 * reset), while the underlying counters only ever grow.
 */
export interface InnovationTracker {
  /** Stable innovation number for a connection (from -> to) within the batch. */
  connectionInnovation(from: number, to: number): number;
  /** Stable new node id created by splitting the given connection, per batch. */
  nodeIdForSplit(splitConnectionInnovation: number): number;
  /** Clears the per-batch dedup history; counters keep growing. */
  resetBatch(): void;
  /** Captures tracker state for lossless snapshot/worker transfer. */
  snapshot(): InnovationSnapshot;
}

/**
 * @param firstNodeId first id available for new (hidden) nodes; must be past the
 *   ids already reserved for input/bias/output nodes.
 * @param firstInnovation first connection innovation number to hand out.
 */
export function createInnovationTracker(
  firstNodeId: number,
  firstInnovation = 0,
): InnovationTracker {
  return buildTracker(firstNodeId, firstInnovation, new Map(), new Map());
}

/** Restores an {@link InnovationTracker} from a previously saved snapshot. */
export function restoreInnovationTracker(snap: InnovationSnapshot): InnovationTracker {
  return buildTracker(
    snap.nextNodeId,
    snap.nextInnovation,
    new Map(snap.connectionHistory),
    new Map(snap.splitHistory),
  );
}

function buildTracker(
  initialNodeId: number,
  initialInnovation: number,
  initialConnections: Map<string, number>,
  initialSplits: Map<number, number>,
): InnovationTracker {
  let nextInnovation = initialInnovation;
  let nextNodeId = initialNodeId;
  let connectionHistory = initialConnections;
  let splitHistory = initialSplits;

  return {
    connectionInnovation(from: number, to: number): number {
      const key = `${from}->${to}`;
      const existing = connectionHistory.get(key);
      if (existing !== undefined) {
        return existing;
      }
      const innovation = nextInnovation++;
      connectionHistory.set(key, innovation);
      return innovation;
    },

    nodeIdForSplit(splitConnectionInnovation: number): number {
      const existing = splitHistory.get(splitConnectionInnovation);
      if (existing !== undefined) {
        return existing;
      }
      const nodeId = nextNodeId++;
      splitHistory.set(splitConnectionInnovation, nodeId);
      return nodeId;
    },

    resetBatch(): void {
      connectionHistory = new Map<string, number>();
      splitHistory = new Map<number, number>();
    },

    snapshot(): InnovationSnapshot {
      return {
        nextInnovation,
        nextNodeId,
        connectionHistory: [...connectionHistory.entries()],
        splitHistory: [...splitHistory.entries()],
      };
    },
  };
}
