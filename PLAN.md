# PLAN — Milestone Tracker

All planned core milestones (**A through E**) are **COMPLETE ✅** — 31 test files, 226 tests green, strict typecheck + Vite production build (including Web Worker bundle) clean.

See [PROJECT.md](PROJECT.md) for the living architecture specification and [docs/adr/](docs/adr/) for key architectural decisions.

---

## Completed Milestones

### Milestone A — Playable Core Loop ✅
- Vite + strict TypeScript + Vitest scaffold (`src/domain`, `src/app`, `src/render`, `src/main.ts`).
- Deterministic seeded PRNG (`mulberry32`), Perlin noise, 6 biomes (`water`, `desert`, `grassland`, `forest`, `jungle`, `mountains`), toroidal `World`.
- Agents with energy/hydration/health/age needs, body traits, nearest-k perception, fixed-topology brain, fixed-timestep loop, Canvas2D renderer, and basic stats.

### Milestone B — NEAT Brains ✅
- Innovation-tracked NEAT genomes (`NodeGene`, `ConnectionGene`), innovation-aligned crossover, weight & structural (`addNode`, `addConnection`) mutations, and topological graph evaluation.

### Milestone C — rtNEAT + Speciation ✅
- Compatibility distance, dynamic speciation threshold, fitness sharing, and rtNEAT birth management (initially system-driven per ADR 0001).

### Milestone D — Ecosystem, Analytics & Tooling ✅
- Movement energy cost and passive trait maintenance.
- Live canvas charts panel (`src/render/chart.ts`, `src/render/chartRenderer.ts`).
- Agent & neural network inspector (`src/render/inspector.ts`, `src/render/inspectorRenderer.ts`).
- Champion genome JSON export / import (`src/domain/genomeIo.ts`).
- Initial evolved predation via `OUT_ATTACK` (ADR 0002).
- Day/night cycle and seasonal fertility (`src/domain/environment.ts`).

### Milestone E — Predator–Prey Co-Evolution, Richer NEAT, Anti-Cheat & Headless Mode ✅
- **Terrain & Performance:** seamless periodic tileable Perlin noise with z-score contrast normalization, permanent patchy fertile groves vs. sparse clearings, spatial grid queries, compiled typed-array `NeatNetwork`, and `ImageData` tile blitting.
- **Biological Reproduction & Ecology (ADR 0003):** restored agent-driven spatial mating (`OUT_MATE`) with assortative diet compatibility and reserved predator carrying-capacity headroom, backed by extinction-floor rescue and inverted-pyramid protection.
- **Diet Specialization & 27-Input Perception:** 5th body gene (`carnivory`) separating Herbivores, Omnivores, and Obligate Carnivores (with distinct shapes & ecological trade-offs); expanded perception to 27 inputs (`agRelSz`, `agDiet`, `preyX/Y/D`, `predX/Y/D`, extended mate scent).
- **Richer NEAT & Anti-Bloat:** evolvable hidden activations (`tanh`, `sigmoid`, `relu`, `sin`, `abs`, `linear`), 1-tick recurrent working-memory connections, synaptic/node pruning (`removeConnection`, `removeNode`, lossless `pruneDeadStructure`), O(1) brain metabolic maintenance, and sparse `[5, 3]` + full sensory skip initial topology.
- **Anti-Lawnmower Physics:** grazing/drinking stance pausing movement on real bites/drinks, whiffed eat/drink energy cost & `0.3×` slowdown (closing the trace-regrowth-dust loophole), ineligible mate-call cost, and super-linear speed/size movement cost.
- **UX & Headless Training:** logarithmic slow-motion speed slider (`0.05×`–`64×`) + single-tick step; lossless deterministic `SimulationSnapshot` + dedicated Web Worker timed training (`src/app/headlessTrainer.ts`, `src/worker/trainWorker.ts`) with bounded auto-compacting history and live progress overlay.
