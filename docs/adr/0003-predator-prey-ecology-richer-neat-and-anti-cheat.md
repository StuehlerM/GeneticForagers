# ADR 0003: Predator–prey ecology, richer NEAT evolution, anti-exploit physics, and headless training

- Status: Accepted
- Date: 2026-12-31
- Amends: [ADR 0001](0001-system-driven-rtneat-reproduction.md), [ADR 0002](0002-evolved-carnivory-predation.md)

## Context

After Milestone D.6, diagnosing long runs and exported champions exposed four structural bottlenecks that kept evolution from achieving genuine predator–prey co-evolution and rich architectural diversity:

1. **System-only reproduction removed mating selection:** retiring `OUT_MATE` (ADR 0001) prevented agents from learning courtship or mate-seeking, and a flat global carrying capacity allowed grazing herds to crowd out emerging predators.
2. **Predation lacked ecological trade-offs and predator–prey senses:** without a diet specialization gene, agents could graze plants at 100% efficiency *and* hunt at full lethality, preventing true Lotka–Volterra feedback. With a single undifferentiated "nearest agent" sensor, prey could not separate approaching predators from mates or peers.
3. **NEAT topology evolution was narrow and bloated monotonically:** networks used only `tanh` feed-forward nodes with no pruning operators and zero metabolic brain cost. By ~146k ticks, champions accumulated 24 hidden nodes (16 functionally unused) and 382 connections (58% disabled).
4. **The "max-speed lawnmower" exploit dominated:** because eating/drinking did not slow movement, `world.regrow()` left trace food dust on every land tile (bypassing `eaten === 0`), 100% of land tiles were uniform food carpet, `maxSpeed` had no upkeep, and a deterministic `skipDensity: 0.4` mask excluded core sensory skips (`foodHere→eat`, `nearH2O→drink`, `breedRdy→breed`, `pred/prey`), agents evolved to pin `maxSpeed = 2.5` and hold `eat`/`drink`/`breed` permanently ON instead of navigating to food/water.
5. **Long runs required leaving the browser rendering continuously**, which browser tab throttling slowed to a crawl.

## Decisions

### 1. Hybrid Reproduction (Amends ADR 0001)
- Restore **biological agent-driven spatial mating** (`OUT_MATE`) with assortative diet compatibility (`maxMateDietDiff = 0.45`) and reserved predator carrying-capacity headroom (~20% of `carryingCapacity`) so grazing herds cannot lock predators out of breeding slots.
- Retain system-driven rtNEAT strictly as an **extinction-floor rescue** (`minPopulation`, `minCarnivores`, symmetric herbivore refuge floor, and an inverted-pyramid guard so rescue replenishes non-carnivores whenever predators outnumber herbivores).

### 2. Diet Specialization Gene & 27-Input Perception (Amends ADR 0002)
- Add a 5th heritable body gene, **`carnivory`** (`0..1`), classifying agents into **Herbivores** (`< 0.35`, circles), **Omnivores** (`0.35..0.65`, amber diamonds), and **Obligate Carnivores** (`> 0.65`, crimson triangles).
- Enforce real ecological trade-offs: `plantEfficiency` stays `0.75..1.00` for herbivores and drops to **`0.00`** for obligate carnivores (`>= 0.65`), while `attackDamageMultiplier` (`0.45..1.60`), `meatEnergyMultiplier` (`0.25..1.80`), 2-tile carnivore pounce range, kill carcass energy/hydration bonuses, well-fed friendly-fire protection, and armed-carnivore defensive counter-injury (`0.35×`) reward hunting unarmed prey.
- Expand perception from 19 to **27 inputs** (`PERCEPTION_SIZE = 27`), preserving indices `0..18` and adding `agRelSz`, `agDiet`, `preyX/Y/D`, and `predX/Y/D` (`1.35×` sight range), plus extended mate scent (`2.2×`, `4.5×` for apex carnivores) backed by zero-churn spatial-grid entity queries.

### 3. Richer NEAT Architecture & Anti-Bloat Pruning
- Support **6 evolvable hidden-node activations** (`tanh`, `sigmoid`, `relu`, `sin`, `abs`, `linear`; outputs stay `tanh`), reflected in activation-aware speciation distance and color-coded inspector nodes.
- Support **1-tick recurrent working-memory connections** (`recurrent: true`) via compiled typed-array `prevValues` (self-loops, backward hidden loops, output→hidden efference copies), rendered as curved cyan/magenta arcs in the inspector.
- Break the one-way growth ratchet with **`removeConnection`** (75% priority on disabled edges, otherwise 2-way `|weight|` tournament on enabled edges), **`removeNode`** (weakest-output bias + safe bypass restoration on 1-in/1-out relays), and lossless **`pruneDeadStructure`** garbage collection at the end of `mutateNeat`.
- Charge O(1) **brain metabolic maintenance** (`hiddenNodeCount` + `enabledConnectionCount`, cached on `Forager`) so unused neurons and redundant synapses carry real selective cost.
- Seed initial genomes with sparse `[5, 3]` hidden layers (`layerDensity: 0.35`) and full sensory skip availability (`skipDensity: 1.0`) so no gen-0 reflex is masked out while pruning eliminates unneeded wires.

### 4. Anti-Lawnmower Ecological Physics & Patchy Groves
- **Grazing/drinking stance:** taking a meaningful bite (`eaten >= 1`) or drink (`drunk >= 2`) pauses movement for that tick (preventing sprint-grazing). Whiffed eat/drink attempts (bare ground, trace regrowth dust `< 1`, or full stomach/hydration) pay `actionEnergyCost` (`0.25`) and slow movement (`0.3×`).
- **Ineligible mate-call cost:** broadcasting `OUT_MATE` while `!isMateReady` pays `mateCallEnergyCost` (`0.04`), while fertile adults call freely.
- **Speed trade-offs:** add passive fast-twitch muscle maintenance (`SPEED_MAINTENANCE_PER_UNIT`) and super-linear movement cost (`moveEnergyCost * size * (0.5 + 0.5 * maxSpeed)`).
- **Permanent patchy groves:** add per-tile `fertility` via high-frequency periodic patch noise so fertile groves (~62% of land) remain separated by sparse clearings (~38%, capped below `MIN_PERCEIVABLE_FOOD`), with slower bare-dirt sprouting (`0.5×`) and richest-tile equidistant food tie-breaking.

### 5. Lossless Snapshots & Web Worker Headless Training
- Add snapshot/restore support to `Rng` (`getState()`), `InnovationTracker`, `SpeciesRegistry`, and `Simulation` (`toSnapshot()` / `fromSnapshot()`, preserving per-tile `fertility`), verified bit-for-bit deterministic in unit tests.
- Run timed headless training (`1m`–`1h` presets or custom minutes) in a dedicated Web Worker (`src/worker/trainWorker.ts`) driven by a pure `HeadlessSession` (`src/app/headlessTrainer.ts`) with bounded auto-compacting history for O(1) multi-hour memory.

## Consequences

### Positive
- Genuine predator–prey co-evolution (Lotka–Volterra oscillations, strong herbivore fleeing and carnivore chasing) and purposeful food steering + action gating emerge without hand-coded behaviors.
- Evolved champions use active multi-activation and recurrent working-memory circuits while keeping dead hidden-neuron bloat near zero and disabled edges low.
- Background Web Worker training reaches ~600–800+ ticks/sec (~2.2–2.6M ticks/hour) without UI lag or background-tab throttling.
- Champion JSON import remains backwards-compatible with earlier v1 genomes (defaulting missing `activation` to `"tanh"` and `recurrent` to `false`).

### Negative
- Pre-27-input genomes are incompatible with the 27-input perception vector on live import (validation rejects mismatched input/output counts cleanly).
- Multi-trophic ecology introduces additional balance parameters (`carnivory` curves, whiff penalties, grove fertility, brain upkeep) that must remain tuned together.
