import type { World } from "./world";

export const MAX_ENERGY = 100;
export const MAX_HYDRATION = 100;
export const MAX_HEALTH = 100;
export const MAX_AGE = 3000;
export const EAT_RATE = 10;

const BASE_ENERGY_DRAIN = 0.3;
const BASE_HYDRATION_DRAIN = 0.22;
const STARVATION_HEALTH_DRAIN = 1;
const HEALTH_REGEN = 0.25;
const SATISFACTION_THRESHOLD = 0.8;
const DEFAULT_METABOLISM = 1;
const DRINK_RATE = 15;

const NEIGHBOUR_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export interface Agent {
  readonly id: number;
  x: number;
  y: number;
  energy: number;
  hydration: number;
  health: number;
  age: number;
  /** Multiplier on energy drain; part of the body genome (Step 5). */
  metabolism: number;
}

export interface AgentInit {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly energy?: number;
  readonly hydration?: number;
  readonly health?: number;
  readonly age?: number;
  readonly metabolism?: number;
}

export function createAgent(init: AgentInit): Agent {
  return {
    id: init.id,
    x: init.x,
    y: init.y,
    energy: init.energy ?? MAX_ENERGY,
    hydration: init.hydration ?? MAX_HYDRATION,
    health: init.health ?? MAX_HEALTH,
    age: init.age ?? 0,
    metabolism: init.metabolism ?? DEFAULT_METABOLISM,
  };
}

export function isDead(agent: Agent): boolean {
  return agent.health <= 0 || agent.age >= MAX_AGE;
}

/** Spends up to `amount` energy (e.g. the cost of moving or acting). */
export function spendEnergy(agent: Agent, amount: number): void {
  agent.energy = clampLow(agent.energy - amount);
}

export interface AttackParams {
  /** Damage at equal body size; scaled by the attacker/target size ratio. */
  readonly baseDamage: number;
  /** Fraction of damage dealt returned to the attacker as energy. */
  readonly energyGain: number;
  /** Energy the attacker spends to make the attack, hit or miss. */
  readonly energyCost: number;
}

/**
 * Resolves one attack: damage scales with attacker-vs-target size (so bigger
 * bodies both hit harder and tank better), the target loses that health, and the
 * attacker converts part of it to energy after paying the attack cost. Returns
 * the damage dealt.
 */
export function attack(
  attacker: Agent,
  attackerSize: number,
  target: Agent,
  targetSize: number,
  params: AttackParams,
): number {
  const rawDamage = params.baseDamage * (attackerSize / targetSize);
  const damage = Math.min(target.health, rawDamage);
  target.health = clampLow(target.health - damage);
  attacker.energy = Math.min(MAX_ENERGY, attacker.energy + damage * params.energyGain);
  spendEnergy(attacker, params.energyCost);
  return damage;
}

/** Advances an agent's passive needs by one tick (drain, health, ageing). */
export function metabolize(agent: Agent): void {
  agent.energy = clampLow(agent.energy - BASE_ENERGY_DRAIN * agent.metabolism);
  agent.hydration = clampLow(agent.hydration - BASE_HYDRATION_DRAIN);
  agent.age += 1;
  updateHealth(agent);
}

/**
 * Eats food at the agent's tile, converting it to energy; returns energy gained.
 * `digestEfficiency` models herbivore-vs-carnivore plant digestion trade-offs.
 */
export function eat(
  agent: Agent,
  world: World,
  rateMultiplier = 1,
  digestEfficiency = 1,
): number {
  const room = MAX_ENERGY - agent.energy;
  if (room <= 0 || digestEfficiency <= 0) {
    return 0;
  }
  const maxBite = Math.min(EAT_RATE * rateMultiplier, room / digestEfficiency);
  const consumed = world.consumeFood(agent.x, agent.y, maxBite);
  const gained = Math.min(room, consumed * digestEfficiency);
  agent.energy += gained;
  return gained;
}

/** Drinks if the agent is on or next to water; returns hydration gained. */
export function drink(agent: Agent, world: World): number {
  if (!isNearWater(agent, world)) {
    return 0;
  }
  const amount = Math.min(DRINK_RATE, MAX_HYDRATION - agent.hydration);
  agent.hydration += amount;
  return amount;
}

function updateHealth(agent: Agent): void {
  if (agent.energy <= 0 || agent.hydration <= 0) {
    agent.health = clampLow(agent.health - STARVATION_HEALTH_DRAIN);
    return;
  }
  if (isSatisfied(agent)) {
    agent.health = Math.min(MAX_HEALTH, agent.health + HEALTH_REGEN * agent.metabolism);
  }
}

function isSatisfied(agent: Agent): boolean {
  return (
    agent.energy >= MAX_ENERGY * SATISFACTION_THRESHOLD &&
    agent.hydration >= MAX_HYDRATION * SATISFACTION_THRESHOLD
  );
}

export function isNearWater(agent: Agent, world: World): boolean {
  for (const [dx, dy] of NEIGHBOUR_OFFSETS) {
    // tileAt wraps, so water across the seam is reachable on the torus.
    if (world.tileAt(agent.x + dx, agent.y + dy).biome === "water") {
      return true;
    }
  }
  return false;
}

function clampLow(value: number): number {
  return value < 0 ? 0 : value;
}
