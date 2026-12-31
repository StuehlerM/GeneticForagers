import { type Agent, createAgent } from "./agent";
import { type BodyTraits, expressBody } from "./body";
import type { Brain } from "./brain";
import type { Genome } from "./genome";
import { expressNetwork } from "./neat/neatNetwork";

/**
 * A living individual: its mutable {@link Agent} state bundled with the
 * genome-derived body traits and brain that drive it.
 */
export interface Forager {
  readonly agent: Agent;
  readonly genome: Genome;
  readonly traits: BodyTraits;
  readonly brain: Brain;
  /** Cached active hidden neuron count (O(1) brain metabolic maintenance). */
  readonly hiddenNodeCount: number;
  /** Cached active enabled synapse count (O(1) brain metabolic maintenance). */
  readonly enabledConnectionCount: number;
  /** Accumulates fractional movement so `maxSpeed` yields whole tile steps. */
  moveAccumulator: number;
  /** Ticks remaining before this forager can biologically breed again. */
  mateCooldown: number;
  /** Total plant energy eaten over this forager's life. */
  foodEaten: number;
  /** Total meat energy gained from predation over this forager's life. */
  meatEaten: number;
  /** Total prey kills scored by this forager. */
  kills: number;
  /** Total hydration drunk over this forager's life. */
  waterDrunk: number;
  /** Number of children this forager has parented (natural + rescue). */
  offspring: number;
  /** Number of children conceived via agent-driven mating. */
  naturalOffspring: number;
  /** Lineage depth: 0 for initial/reseeded random brains, max(parent)+1 for offspring. */
  generation: number;
  /** Last tick's brain outputs (for visual state cues and inspector). */
  lastOutputs: readonly number[];
  /** True on the tick this forager bred (for visual cues). */
  bredThisTick: boolean;
  /** True on the tick this forager landed an attack (for visual cues). */
  attackedThisTick: boolean;
}

export interface ForagerInit {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly genome: Genome;
  readonly energy?: number;
  readonly hydration?: number;
  readonly generation?: number;
}

export function createForager(init: ForagerInit): Forager {
  const traits = expressBody(init.genome.body);
  const brain = expressNetwork(init.genome.brain);
  const hiddenNodeCount = init.genome.brain.nodes.reduce(
    (sum, n) => sum + (n.type === "hidden" ? 1 : 0),
    0,
  );
  const enabledConnectionCount = init.genome.brain.connections.reduce(
    (sum, c) => sum + (c.enabled ? 1 : 0),
    0,
  );
  const agent = createAgent({
    id: init.id,
    x: init.x,
    y: init.y,
    metabolism: traits.metabolism,
    ...(init.energy !== undefined ? { energy: init.energy } : {}),
    ...(init.hydration !== undefined ? { hydration: init.hydration } : {}),
  });
  return {
    agent,
    genome: init.genome,
    traits,
    brain,
    hiddenNodeCount,
    enabledConnectionCount,
    moveAccumulator: 0,
    mateCooldown: 0,
    foodEaten: 0,
    meatEaten: 0,
    kills: 0,
    waterDrunk: 0,
    offspring: 0,
    naturalOffspring: 0,
    generation: init.generation ?? 0,
    lastOutputs: [],
    bredThisTick: false,
    attackedThisTick: false,
  };
}
