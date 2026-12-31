# GeneticForagers

A browser-based real-time neuro-evolutionary predator–prey ecosystem built in strict TypeScript with zero runtime dependencies. Agents navigate a seamlessly tileable 128×128 biome world, manage energy, hydration, and health, forage across patchy vegetation groves, hunt or flee predators, mate biologically, and evolve both their bodies and neural network architectures via NEAT.

## Highlights

- **Periodic 6-Biome Toroidal World:** Deterministic tileable Perlin fBm terrain with z-score contrast normalization generating water, desert, grassland, forest, jungle, and mountains. Permanent patchy fertile groves vs. open clearings (with slower bare-dirt sprouting) plus day/night and seasonal cycles.
- **Diet Specialization & Predator–Prey Ecology:** 5 heritable body genes (`maxSpeed`, `sightRadius`, `metabolism`, `size`, `carnivory`) differentiate agents into **Herbivores** (circles), **Omnivores** (amber-rimmed diamonds), and **Obligate Carnivores** (crimson-rimmed directional triangles) with plant-vs-meat trade-offs, carnivore pounce range, kill carcass bonuses, defensive carnivore counter-injury, and assortative diet mating.
- **27-Input Predator–Prey Perception:** Own needs, nearest food/water/agent/mate bearings, local affordances (`foodHere`, `nearH2O`, `breedRdy`), nearest agent relative size & diet, and dedicated edible-prey (`preyX/Y/D`) and predator-threat (`predX/Y/D`) channels with extended predator–prey sight and territorial mate scent.
- **Richer NEAT Architectural Evolution:** Compiled typed-array neural networks supporting evolvable hidden-node activations (`tanh`, `sigmoid`, `relu`, `sin`, `abs`, `linear`), 1-tick recurrent working-memory connections (self-loops, backward loops, output→hidden efference copies), structural synaptic/node pruning (`removeConnection`, `removeNode`, lossless `pruneDeadStructure`), O(1) brain metabolic maintenance, and activation-aware speciation.
- **Anti-Exploit Ecological Physics:** Real bites/drinks pause locomotion (no sprint-grazing); whiffed eat/drink attempts on bare ground, trace regrowth dust, or a full stomach/hydration drain energy and slow movement; ineligible mating calls carry a small cost; movement energy scales super-linearly with body size and speed.
- **Interactive Controls, Inspector & Headless Web Worker Training:**
  - Logarithmic speed control (`0.05×`–`64×`), Pause/Resume, `+1 tick` stepping, Seed/Regenerate, Follow Champion, click-to-inspect neural graph (color-coded activations + curved recurrent arcs), 3 live canvas charts, and Champion JSON export/import.
  - **Headless Timed Training Mode** (`1m`, `5m`, `15m`, `30m`, `1h`, or custom duration): transfers a lossless deterministic simulation snapshot to a dedicated Web Worker (`~600–800+ ticks/sec`, unthrottled in background tabs) with bounded auto-compacting history and live progress overlay.

## Quick Start

```bash
npm install
npm run dev        # Start Vite dev server (http://localhost:5173)
npm test           # Run Vitest unit & integration suite (226 tests)
npm run typecheck  # Strict TypeScript check (tsc --noEmit)
npm run build      # Typecheck + production bundle (dist/)
```

## Project Layout

```text
src/
  domain/       Pure, DOM-free simulation (world, biomes, agents, body, perception,
                simulation, stats, genome I/O, and neat/ neuro-evolution engine)
  app/          Testable orchestration (fixed-timestep stepper, runState, headlessTrainer)
  worker/       Dedicated Web Worker for background headless training
  render/       Canvas2D world renderer, charts, neural inspector, color palettes
  main.ts       DOM wiring and animation loop
docs/adr/       Architecture Decision Records (0001–0003)
```

## Documentation

- [PROJECT.md](PROJECT.md) — Living architecture, world/agent/NEAT design, and milestone status.
- [HANDOVER.md](HANDOVER.md) — Current codebase map, commands, and developer notes.
- [PLAN.md](PLAN.md) — Milestone progress history (Milestones A–E).
- [docs/adr/](docs/adr/) — Architectural decisions for reproduction, predation, richer NEAT, and anti-cheat ecology.
