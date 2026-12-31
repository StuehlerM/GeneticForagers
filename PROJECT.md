# GeneticForagers — Project Vision & Architecture

A browser-based neuro-evolutionary predator–prey simulation: agents roam a
tileable biome world, forage across patchy vegetation groves, drink, hunt or
evade predators, mate biologically, and evolve both body traits and neural
network architectures over time via NEAT. This document is the **living source
of truth** for the project.

## Goals

- A watchable, real-time evolving predator–prey ecosystem in the browser.
- Emergent foraging, evasion, hunting, and architectural complexity without hand-coding behaviors.
- Clean, deterministic, testable domain logic; rendering, workers, and DOM kept at the edges.

## Non-Goals (for now)

- In-lifetime gradient/RL weight updates (kept possible via the `Brain` interface, not built).
- Multiplayer / networking / server backend.
- 3D rendering. This is a 2D top-down toroidal grid world.

## Tech Stack

- **Language:** TypeScript (strict).
- **Build/dev:** Vite (including ES-module Web Worker bundling).
- **Rendering:** HTML Canvas 2D behind a `Renderer` interface (`ImageData` tile blitting + shape-coded agents + hand-rolled charts and NN inspector).
- **Tests:** Vitest (31 test files, 226 tests). Domain logic is pure and unit-tested; DOM lives only in the render/main layer.
- **Zero runtime dependencies.**

## Architecture (layers)

```text
src/domain/       pure simulation: world, biomes, environment, agents, body, perception,
                  forager, genome, genomeIo, simulation, stats, and neat/ engine
src/app/          orchestration: fixed-timestep stepper, run state, headless training session
src/worker/       dedicated Web Worker running unthrottled timed headless training
src/render/       Renderer interface, Canvas2D renderer, charts, neural inspector, colors
src/main.ts       wiring: mount canvas, controls, inspector, charts, worker bridge
```

- **Determinism:** injectable mulberry32 seeded RNG (`getState()` snapshotable) so runs and Web Worker transfers are bit-for-bit reproducible.
- **Sim/Render split:** fixed simulation timestep (15 ticks/s base, scaled `0.05×`–`64×`), decoupled from render framerate and pausable during headless training.
- **Brain interface:** `Brain { decide(inputs): outputs }`, backed by compiled typed-array `NeatNetwork` evaluation with 1-tick recurrent memory.

## World Model

- **Grid:** discrete **128×128** toroidal grid (seamless wrapping in all directions).
- **Generation:** deterministic **periodic tileable Perlin fBm** with z-score `tanh` contrast normalization. Elevation + moisture fields drive a Whittaker-style lookup across 6 biomes (`water`, `desert`, `grassland`, `forest`, `jungle`, `mountains`).
- **Patchy Vegetation Groves:** a third high-frequency periodic patch field assigns per-tile `fertility` so fertile biomes form distinct lush groves (~62% of land) separated by sparse open clearings (~38% of land, capped below `MIN_PERCEIVABLE_FOOD`). Bare grazed tiles (`food < 1`) sprout more slowly (`0.5×`) than established patches, rewarding purposeful patch-to-patch foraging.
- **Environment Cycles:** deterministic day/night (modulating sight radius & visual lighting) and seasons (modulating plant regrowth rate).

## Agents & Ecological Physics

- **Needs:** `energy`, `hydration`, `health`, `age` (max age `3000`). Health regenerates when both energy and hydration are ≥ 80%, scaled by `metabolism`; starvation or dehydration drains health; `health <= 0` or `age >= 3000` causes death.
- **Grazing/Drinking Stance & Action Costs:**
  - Taking a meaningful plant bite (`eaten >= 1`) or drink (`drunk >= 2`) pauses movement for that tick (preventing sprint-grazing).
  - Whiffing `EAT` (`eaten < 1` — bare clearing, trace regrowth dust, or full stomach) or `DRINK` (`drunk < 2`) charges `actionEnergyCost` (`0.25`) and slows movement (`0.3×`).
  - Broadcasting `OUT_MATE` while ineligible (`!isMateReady`) charges `mateCallEnergyCost` (`0.04`); fertile adults call freely.
  - Attacking (`OUT_ATTACK`) always costs `attackEnergyCost` (`1.0`), hit or miss.
- **Locomotion & Passive Maintenance:** movement energy scales super-linearly with body mass and speed (`moveEnergyCost * size * (0.5 + 0.5 * maxSpeed)`). Passive per-tick upkeep charges for large `sightRadius`, `size`, `maxSpeed` muscle, and active neural tissue (`hiddenNodeCount` + `enabledConnectionCount`).

## Diet Specialization & Predator–Prey Ecology

- **Body Genome (5 heritable genes in `[0, 1]`):**
  1. `maxSpeed` (`0.5..2.5` tiles/tick)
  2. `sightRadius` (`3..12` tiles)
  3. `metabolism` (`0.6..1.6`× drain, eat rate, regen, cooldown speed)
  4. `size` (`0.5..1.5`, scales combat damage ratio `attackerSize / targetSize` and movement cost)
  5. `carnivory` (`0..1`), classifying agents into three guilds:
     - **Herbivore** (`< 0.35`, circles): high plant digestion (`75%–100%`), weak bite, low meat yield.
     - **Omnivore** (`0.35..0.65`, amber-rimmed diamonds): intermediate plant/meat trade-off.
     - **Obligate Carnivore** (`> 0.65`, crimson-rimmed triangles): `0%` plant digestion (must hunt prey), lethal fangs (up to `1.6×` damage), high meat yield (`1.8×`), extended 2-tile pounce range, kill carcass energy/hydration bonuses, well-fed friendly-fire guard, and defensive counter-injury (`0.35×`) when fighting other armed carnivores.

## Perception & Actions

- **27-Input Perception (`nearestKPerception`):**
  - `[0..3]` Own needs: `energy`, `hydr`, `health`, `age`
  - `[4..6]` Nearest edible food (`food >= 1`, richest-tile tie-breaking): `foodX`, `foodY`, `foodD`
  - `[7..9]` Nearest water: `waterX`, `waterY`, `waterD`
  - `[10..12]` Nearest other agent: `agentX`, `agentY`, `agentD`
  - `[13..15]` Local affordances: `foodHere`, `nearH2O`, `breedRdy`
  - `[16..18]` Nearest fertile, diet-compatible mate (`2.2×` scent range, `4.5×` for apex carnivores): `mateX`, `mateY`, `mateD`
  - `[19..20]` Nearest agent cues: `agRelSz`, `agDiet`
  - `[21..23]` Nearest edible prey (`1.35×` sight): `preyX`, `preyY`, `preyD`
  - `[24..26]` Nearest predator threat (`1.35×` sight): `predX`, `predY`, `predD`
- **6 Outputs (`tanh` in `[-1, 1]`):** `moveX`, `moveY`, `eat`, `drink`, `breed`, `attack`.

## NEAT Architectural Evolution

- **Starting Topology:** sparse 2-hidden-layer residual network (`27 → [5, 3] → 6`, `layerDensity: 0.35`, `skipDensity: 1.0`) so all sensory reflexes have a fair chance at gen-0 while pruning removes unused wires.
- **Evolvable Activations:** hidden nodes mutate across `tanh`, `sigmoid`, `relu`, `sin`, `abs`, and `linear` (outputs stay `tanh`).
- **1-Tick Recurrent Memory:** `addRecurrentConnection` creates self-loops, backward hidden loops, and output→hidden efference copies evaluated from `prevValues`.
- **Anti-Bloat Pruning:** `removeConnection` (disabled-first + weak-synapse tournament), `removeNode` (weakest-output bias + safe bypass restoration), and lossless `pruneDeadStructure` garbage collection keep brains lean, reinforced by per-tick brain metabolic cost.
- **Speciation & Reproduction:** dynamic compatibility threshold (including activation-mismatch term) with fitness sharing. **Biological agent-driven mating** (`OUT_MATE`, assortative diet compatibility, reserved predator carrying-capacity headroom) drives reproduction whenever healthy; an **extinction-floor rtNEAT rescue** (with guild floors and inverted-pyramid protection) prevents early dead-ends.

## UI, Analytics & Headless Training

- **Controls:** Pause/Resume, `+1` single-tick step, logarithmic speed slider (`0.05×`–`64×`), Seed + Regenerate, Follow Champion, Champion JSON Export / Import (backwards-compatible with v1 exports).
- **Inspector:** live neural graph with topological column layout, activation-color-coded hidden nodes, curved cyan/magenta recurrent arcs & self-loops, live output badges, and diet/kills/edge stats.
- **Live Charts:** Predator–Prey Guilds, Foraging & Reproduction, and Architecture & Species.
- **Headless Timed Training:** custom duration or presets (`1m`, `5m`, `15m`, `30m`, `1h`) run inside `src/worker/trainWorker.ts` using lossless `Simulation.toSnapshot()` / `fromSnapshot()` and bounded auto-compacting history (`HeadlessSession`).

## Roadmap / Milestones

- **Milestone A — Playable core loop:** Complete ✅
- **Milestone B — NEAT brains:** Complete ✅
- **Milestone C — rtNEAT + speciation:** Complete ✅
- **Milestone D — Richer ecosystem (predation, charts, inspector, export/import, day/night & seasons):** Complete ✅
- **Milestone E — Predator–prey ecology, richer architectural evolution, anti-exploit physics, anti-bloat pruning & headless training:** Complete ✅

## Parking Lot (Future Ideas)

- WebGL renderer if scaling to thousands of agents / larger maps.
- Full-world save/load (snapshot JSON export/import beyond single-champion genomes).
- Multi-seed batch experiment runner / automated evolutionary metrics dashboard.

## Conventions

- Clean code: KISS, DRY, YAGNI, SOLID; named constants/config over magic numbers.
- TDD for domain logic; keep `src/domain/` free of `app`/`render`/`worker`/DOM imports.
