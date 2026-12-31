# HANDOVER

## Current State

**Milestones A–E are COMPLETE.** See [PROJECT.md](PROJECT.md) for the full design,
[PLAN.md](PLAN.md) for the milestone history, and [docs/adr/](docs/adr/) for architecture
decisions (`0001`–`0003`).

- **Tests:** 31 test files, 226 Vitest tests passing (`npm test`).
- **Build:** `npm run build` (`tsc --noEmit && vite build`) clean — bundles main app (`~68 kB` / `~23 kB` gzip) and dedicated training worker (`~44 kB`).
- **Branch:** `main`, clean and synced with `origin/main` (`https://github.com/StuehlerM/GeneticForagers.git`).

## Architecture (as built)

- `src/domain/` — pure, DOM-free, fully unit-tested:
  - `rng.ts` snapshotable mulberry32 PRNG · `noise.ts` periodic tileable Perlin noise · `torus.ts` wrap helpers.
  - `biome.ts` 6 biomes + Whittaker classifier · `world.ts` 128×128 tileable world + patchy fertile groves/clearings + sprouting regrowth · `environment.ts` day/night + seasons.
  - `agent.ts` needs/metabolism/eat/drink/attack/death · `body.ts` 5-gene body traits + diet guilds (`herbivore`/`omnivore`/`carnivore`) + plant/bite/meat trade-offs · `perception.ts` 27-input predator–prey & mate perception.
  - `brain.ts` `Brain` interface + `DEFAULT_TOPOLOGY` (`27 → [5, 3] → 6`, `layerDensity: 0.35`, `skipDensity: 1`) · `genome.ts` body + NEAT reproduction · `genomeIo.ts` backwards-compatible champion JSON export/import.
  - `neat/` — `innovation.ts` (snapshotable), `neatGenome.ts` (6 activations, recurrent flag, seeded sparse/residual builder), `neatNetwork.ts` (compiled typed-array evaluator with 1-tick recurrent `prevValues`), `neatMutation.ts`, `neatStructure.ts` (`addNode`, `addConnection`, `addRecurrentConnection`, `toggleConnection`, `mutateActivation`, `removeConnection`, `removeNode`, `pruneDeadStructure`), `neatCrossover.ts` (cycle-safe), `neatDistance.ts` (activation-aware), `neatReproduce.ts`, `speciation.ts` (snapshotable).
  - `forager.ts` individual bundle with cached `hiddenNodeCount`/`enabledConnectionCount` · `fitness.ts` fitness + selection helpers · `simulation.ts` deterministic tick loop, spatial grid, grazing/whiff mechanics, biological mating + extinction-floor rescue, and lossless `toSnapshot()`/`fromSnapshot()` · `stats.ts` guild, foraging, reproduction, and architecture time series.
- `src/app/` — `runState.ts` (pause, logarithmic `0.05×`–`64×` speed), `fixedStepper.ts` (15 ticks/s base), `headlessTrainer.ts` (`HeadlessSession` with bounded auto-compacting history + `formatDuration`).
- `src/worker/` — `trainWorker.ts` (dedicated Vite ES-module Web Worker executing 120 ms tick bursts and streaming progress + final `SimulationSnapshot`).
- `src/render/` — `renderer.ts` interface, `colors.ts`, `canvasRenderer.ts` (`ImageData` tiles + guild-shaped agents + halos), `chart.ts` / `chartRenderer.ts` (3 live charts), `inspector.ts` / `inspectorRenderer.ts` (layered graph with activation colors and curved recurrent arcs).
- `src/main.ts` — DOM controls, live loop, Follow Champion, click-to-inspect, export/import, and Web Worker headless training overlay.

## How to Run

```bash
npm install
npm run dev        # Vite dev server at http://localhost:5173
npm test           # Run all 226 Vitest tests
npm run test:watch # Watch mode
npm run typecheck  # Strict TypeScript check
npm run build      # Typecheck + production bundle
```

## Key Design Decisions

- **No ML dependencies:** hand-rolled typed-array NEAT evaluator runs ~600–800+ ticks/sec in Node and Chrome Web Workers (~2.2–2.6M ticks/hour).
- **Hybrid reproduction (ADR 0003):** biological spatial mating (`OUT_MATE`) with assortative diet matching and reserved predator headroom handles normal population growth; extinction-floor rtNEAT rescue (with guild floors and an inverted-pyramid guard) prevents early collapse.
- **Anti-exploit & anti-bloat (ADR 0003):** real bites/drinks pause movement, whiffs slow movement (`0.3×`) and burn energy, permanent fertile groves vs. sparse clearings reward food steering, and NEAT pruning + O(1) brain metabolic cost keep evolved networks lean (0%–14% unused hidden nodes vs. 67% prior).
- **Strict layer boundary:** `src/domain/` must never import from `app/`, `worker/`, `render/`, or the DOM.
