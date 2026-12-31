import { FixedStepper } from "./app/fixedStepper";
import {
  formatDuration,
  type HeadlessRunProgress,
  type HeadlessRunResult,
} from "./app/headlessTrainer";
import { RunState, SPEED_STEPS } from "./app/runState";
import type { Forager } from "./domain/forager";
import { deserializeGenome, serializeGenome } from "./domain/genomeIo";
import { createSimulation, Simulation } from "./domain/simulation";
import { StatsCollector } from "./domain/stats";
import { Canvas2DRenderer } from "./render/canvasRenderer";
import { type ChartSeries, drawChart } from "./render/chartRenderer";
import { pickNearestForager } from "./render/inspector";
import { drawInspector } from "./render/inspectorRenderer";
import type {
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from "./worker/trainWorker";

const WORLD_WIDTH = 128;
const WORLD_HEIGHT = 128;
const TILE_SIZE = 5;
const POPULATION = 150;
const CHART_WIDTH = 350;
const CHART_HEIGHT = 96;
const INSPECTOR_WIDTH = 350;
const INSPECTOR_HEIGHT = 430;
const FAST_FORWARD_TICKS = 1000;
const FAST_FORWARD_SAMPLE_EVERY = 25;

const GUILD_CHART_SERIES: ChartSeries[] = [
  { key: "herbivores", color: "#5ad15a", label: "herb" },
  { key: "carnivores", color: "#ff5555", label: "carn" },
  { key: "omnivores", color: "#f59e0b", label: "omni" },
  { key: "population", color: "#94a3b8", label: "total" },
];

const LEARNING_CHART_SERIES: ChartSeries[] = [
  { key: "avgAge", color: "#5a9ad1", label: "age" },
  { key: "avgFoodEaten", color: "#a3e635", label: "plant" },
  { key: "avgMeatEaten", color: "#fb7185", label: "meat" },
  { key: "naturalBirths", color: "#ff77cc", label: "nat brth" },
];

const ARCH_CHART_SERIES: ChartSeries[] = [
  { key: "species", color: "#d1a95a", label: "species" },
  { key: "avgHiddenNodes", color: "#c084fc", label: "hid" },
  { key: "avgRecurrentEdges", color: "#38bdf8", label: "rec" },
];

const runState = new RunState();
const stepper = new FixedStepper();
const stats = new StatsCollector();

let seed = 1;
let sim = createSimulation({
  seed,
  width: WORLD_WIDTH,
  height: WORLD_HEIGHT,
  population: POPULATION,
});
stats.record(sim);

const canvas = createCanvas();
const renderer = new Canvas2DRenderer(canvas.getContext("2d")!, TILE_SIZE);
const guildChartCanvas = createChartCanvas();
const guildChartCtx = guildChartCanvas.getContext("2d")!;
const learnChartCanvas = createChartCanvas();
const learnChartCtx = learnChartCanvas.getContext("2d")!;
const archChartCanvas = createChartCanvas();
const archChartCtx = archChartCanvas.getContext("2d")!;
const inspectorCanvas = createInspectorCanvas();
const inspectorCtx = inspectorCanvas.getContext("2d")!;

let selectedId: number | undefined;
let followChampion = false;
let headlessWorker: Worker | undefined;
let isHeadlessRunning = false;

const ui = mountUi();

let lastTime = performance.now();
requestAnimationFrame(frame);

function frame(now: number): void {
  const elapsed = now - lastTime;
  lastTime = now;

  if (!isHeadlessRunning) {
    const ticks = stepper.advance(elapsed, runState.effectiveSpeed());
    for (let i = 0; i < ticks; i++) {
      sim.tick();
    }
    if (ticks > 0) {
      stats.record(sim);
    }
    renderAll();
  }

  requestAnimationFrame(frame);
}

function renderAll(): void {
  const selected = activeInspectedForager();
  renderer.setSelectedId(selected?.agent.id);
  renderer.render(sim);
  drawChart(guildChartCtx, stats.history, GUILD_CHART_SERIES);
  drawChart(learnChartCtx, stats.history, LEARNING_CHART_SERIES);
  drawChart(archChartCtx, stats.history, ARCH_CHART_SERIES);
  drawInspector(
    inspectorCtx,
    selected,
    selected ? sim.speciesOf(selected.agent.id) : undefined,
  );
  updateReadout(ui.readout);
}

function regenerate(newSeed: number): void {
  if (isHeadlessRunning) {
    return;
  }
  seed = newSeed;
  sim = createSimulation({
    seed,
    width: WORLD_WIDTH,
    height: WORLD_HEIGHT,
    population: POPULATION,
  });
  stats.clear();
  stats.record(sim);
  selectedId = undefined;
  renderAll();
}

function fastForward(totalTicks: number): void {
  if (isHeadlessRunning) {
    return;
  }
  for (let i = 1; i <= totalTicks; i++) {
    sim.tick();
    if (i % FAST_FORWARD_SAMPLE_EVERY === 0 || i === totalTicks) {
      stats.record(sim);
    }
  }
  renderAll();
}

function startHeadless(minutes: number): void {
  if (isHeadlessRunning) {
    return;
  }
  const durationMs = Math.max(1000, Math.round(minutes * 60 * 1000));
  isHeadlessRunning = true;
  ui.setHeadlessUi(true);
  ui.updateOverlay({
    elapsedMs: 0,
    targetDurationMs: durationMs,
    ticksDone: 0,
    totalTicks: sim.tickCount,
    ticksPerSecond: 0,
    latest: stats.latest ?? {
      tick: sim.tickCount,
      population: sim.foragers.length,
      herbivores: 0,
      omnivores: 0,
      carnivores: 0,
      births: sim.totalBirths,
      naturalBirths: sim.naturalBirths,
      rescueBirths: sim.rescueBirths,
      deaths: sim.totalDeaths,
      kills: sim.totalKills,
      species: sim.speciesCount,
      avgEnergy: 0,
      avgHydration: 0,
      avgHealth: 0,
      avgAge: 0,
      avgFoodEaten: 0,
      avgMeatEaten: 0,
      avgWaterDrunk: 0,
      avgOffspring: 0,
      maxGeneration: 0,
      avgSpeed: 0,
      avgSize: 0,
      avgSightRadius: 0,
      avgMetabolism: 0,
      avgCarnivory: 0,
      avgHiddenNodes: 0,
      avgRecurrentEdges: 0,
    },
  });

  const worker = new Worker(new URL("./worker/trainWorker.ts", import.meta.url), {
    type: "module",
  });
  headlessWorker = worker;

  worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
    const msg = event.data;
    if (msg.type === "progress") {
      ui.updateOverlay(msg.progress);
    } else if (msg.type === "complete") {
      finishHeadless(msg.result);
    }
  };
  worker.onerror = (err) => {
    isHeadlessRunning = false;
    headlessWorker?.terminate();
    headlessWorker = undefined;
    ui.setHeadlessUi(false);
    // eslint-disable-next-line no-alert
    alert(`Headless worker error: ${err.message}`);
  };

  const payload: WorkerInboundMessage = {
    type: "start",
    snapshot: sim.toSnapshot(),
    initialHistory: stats.history,
    durationMs,
  };
  worker.postMessage(payload);
}

function stopHeadless(): void {
  if (!isHeadlessRunning || !headlessWorker) {
    return;
  }
  const msg: WorkerInboundMessage = { type: "stop" };
  headlessWorker.postMessage(msg);
}

function finishHeadless(result: HeadlessRunResult): void {
  headlessWorker?.terminate();
  headlessWorker = undefined;
  sim = Simulation.fromSnapshot(result.snapshot);
  stats.replaceHistory(result.history);
  isHeadlessRunning = false;
  lastTime = performance.now();
  ui.setHeadlessUi(false);
  renderAll();
}

function createCanvas(): HTMLCanvasElement {
  const canvasEl = document.createElement("canvas");
  canvasEl.width = WORLD_WIDTH * TILE_SIZE;
  canvasEl.height = WORLD_HEIGHT * TILE_SIZE;
  canvasEl.style.cursor = "crosshair";
  return canvasEl;
}

function createChartCanvas(): HTMLCanvasElement {
  const canvasEl = document.createElement("canvas");
  canvasEl.width = CHART_WIDTH;
  canvasEl.height = CHART_HEIGHT;
  return canvasEl;
}

function createInspectorCanvas(): HTMLCanvasElement {
  const canvasEl = document.createElement("canvas");
  canvasEl.width = INSPECTOR_WIDTH;
  canvasEl.height = INSPECTOR_HEIGHT;
  return canvasEl;
}

function activeInspectedForager(): Forager | undefined {
  if (followChampion) {
    const champ = sim.champion;
    selectedId = champ?.agent.id;
    return champ;
  }
  return selectedId === undefined
    ? undefined
    : sim.foragers.find((f) => f.agent.id === selectedId);
}

function mountUi(): {
  readout: HTMLPreElement;
  setHeadlessUi(active: boolean): void;
  updateOverlay(p: HeadlessRunProgress): void;
} {
  const app = document.querySelector<HTMLDivElement>("#app");
  if (!app) {
    throw new Error("missing #app container");
  }
  app.textContent = "";

  // Left column: world canvas + headless overlay + visual legend.
  const worldCol = document.createElement("div");
  worldCol.className = "world-col";

  const canvasWrap = document.createElement("div");
  canvasWrap.className = "canvas-wrap";

  const overlay = document.createElement("div");
  overlay.className = "headless-overlay hidden";

  const overlayTitle = document.createElement("div");
  overlayTitle.className = "overlay-title";
  overlayTitle.textContent = "Headless Training (Visuals Off)";

  const progressTrack = document.createElement("div");
  progressTrack.className = "progress-track";
  const progressFill = document.createElement("div");
  progressFill.className = "progress-fill";
  progressTrack.appendChild(progressFill);

  const overlayStats = document.createElement("pre");
  overlayStats.className = "overlay-stats";

  const overlayStopBtn = document.createElement("button");
  overlayStopBtn.className = "danger";
  overlayStopBtn.textContent = "Stop & Return to Visuals";
  overlayStopBtn.addEventListener("click", stopHeadless);

  overlay.append(overlayTitle, progressTrack, overlayStats, overlayStopBtn);
  canvasWrap.append(canvas, overlay);

  const legend = document.createElement("div");
  legend.className = "legend";
  legend.textContent =
    "● Herbivore   ◆ Omnivore   ▶ Carnivore (red rim)   ◯ Pink: breeding   ◯ Red: attack";

  worldCol.append(canvasWrap, legend);

  // Right sidebar: controls, headless training box, readout, charts, NN inspector.
  const panel = document.createElement("div");
  panel.className = "sidebar";

  const row1 = document.createElement("div");
  row1.className = "controls-row";

  const pauseButton = document.createElement("button");
  pauseButton.textContent = "Pause";
  pauseButton.addEventListener("click", () => {
    runState.togglePause();
    pauseButton.textContent = runState.isPaused ? "Resume" : "Pause";
  });

  const stepButton = document.createElement("button");
  stepButton.textContent = "+1 tick";
  stepButton.title = "Advance a single simulation tick";
  stepButton.addEventListener("click", () => {
    if (isHeadlessRunning) return;
    sim.tick();
    stats.record(sim);
    renderAll();
  });

  const ffButton = document.createElement("button");
  ffButton.textContent = `+${FAST_FORWARD_TICKS} ticks`;
  ffButton.title = "Run 1000 ticks immediately";
  ffButton.addEventListener("click", () => fastForward(FAST_FORWARD_TICKS));

  const formatSpeed = (value: number): string =>
    value < 1 ? `${value}x` : `${Number.isInteger(value) ? value : value.toFixed(1)}x`;

  const speedLabel = document.createElement("span");
  speedLabel.className = "speed-label";
  speedLabel.textContent = formatSpeed(runState.speed);

  const defaultIdx = Math.max(0, SPEED_STEPS.indexOf(runState.speed));
  const speed = document.createElement("input");
  speed.type = "range";
  speed.min = "0";
  speed.max = String(SPEED_STEPS.length - 1);
  speed.step = "1";
  speed.value = String(defaultIdx);
  speed.addEventListener("input", () => {
    const selectedSpeed = SPEED_STEPS[Number(speed.value)] ?? 1;
    runState.setSpeed(selectedSpeed);
    speedLabel.textContent = formatSpeed(runState.speed);
  });

  row1.append(pauseButton, stepButton, ffButton, speed, speedLabel);

  const row2 = document.createElement("div");
  row2.className = "controls-row";

  const seedInput = document.createElement("input");
  seedInput.type = "number";
  seedInput.value = String(seed);
  seedInput.style.width = "5em";

  const regenButton = document.createElement("button");
  regenButton.textContent = "Regenerate";
  regenButton.addEventListener("click", () => regenerate(Number(seedInput.value) || 0));

  const followButton = document.createElement("button");
  followButton.textContent = "Follow Champion";
  followButton.addEventListener("click", () => {
    followChampion = !followChampion;
    followButton.classList.toggle("active", followChampion);
    if (!isHeadlessRunning) renderAll();
  });

  row2.append(seedInput, regenButton, followButton);

  // Headless timed training box ("no visual run for X time").
  const headlessBox = document.createElement("div");
  headlessBox.className = "headless-box";

  const headlessHeader = document.createElement("div");
  headlessHeader.className = "controls-row";

  const headlessLabel = document.createElement("span");
  headlessLabel.textContent = "Headless train (min):";

  const minutesInput = document.createElement("input");
  minutesInput.type = "number";
  minutesInput.min = "0.1";
  minutesInput.step = "0.5";
  minutesInput.value = "5";
  minutesInput.style.width = "4.2em";

  const headlessBtn = document.createElement("button");
  headlessBtn.className = "primary";
  headlessBtn.textContent = "Run Headless";
  headlessBtn.addEventListener("click", () => {
    if (isHeadlessRunning) {
      stopHeadless();
    } else {
      const mins = Math.max(0.1, Number(minutesInput.value) || 1);
      startHeadless(mins);
    }
  });

  headlessHeader.append(headlessLabel, minutesInput, headlessBtn);

  const presetRow = document.createElement("div");
  presetRow.className = "controls-row";
  for (const mins of [1, 5, 15, 30, 60]) {
    const btn = document.createElement("button");
    btn.textContent = mins === 60 ? "1h" : `${mins}m`;
    btn.addEventListener("click", () => {
      minutesInput.value = String(mins);
    });
    presetRow.appendChild(btn);
  }
  headlessBox.append(headlessHeader, presetRow);

  const row3 = document.createElement("div");
  row3.className = "controls-row";

  const exportButton = document.createElement("button");
  exportButton.textContent = "Export champion";
  exportButton.addEventListener("click", exportChampion);

  const importInput = document.createElement("input");
  importInput.type = "file";
  importInput.accept = "application/json";
  importInput.addEventListener("change", () => importGenome(importInput));

  row3.append(exportButton, importInput);

  const readout = document.createElement("pre");
  readout.className = "readout";

  canvas.addEventListener("click", (event) => {
    if (isHeadlessRunning) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const tileX = ((event.clientX - rect.left) * scaleX) / TILE_SIZE;
    const tileY = ((event.clientY - rect.top) * scaleY) / TILE_SIZE;
    followChampion = false;
    followButton.classList.remove("active");
    selectedId = pickNearestForager(sim.foragers, tileX, tileY, 2.5)?.agent.id;
    renderAll();
  });

  panel.append(
    row1,
    row2,
    headlessBox,
    row3,
    readout,
    guildChartCanvas,
    learnChartCanvas,
    archChartCanvas,
    inspectorCanvas,
  );
  app.append(worldCol, panel);

  const lockable = [stepButton, ffButton, regenButton, exportButton, importInput, minutesInput];

  return {
    readout,
    setHeadlessUi(active: boolean): void {
      overlay.classList.toggle("hidden", !active);
      headlessBtn.textContent = active ? "Stop & View" : "Run Headless";
      headlessBtn.classList.toggle("danger", active);
      headlessBtn.classList.toggle("primary", !active);
      for (const el of lockable) {
        el.disabled = active;
      }
    },
    updateOverlay(p: HeadlessRunProgress): void {
      const pct = Math.min(100, (p.elapsedMs / Math.max(1, p.targetDurationMs)) * 100);
      progressFill.style.width = `${pct.toFixed(1)}%`;
      const remaining = Math.max(0, p.targetDurationMs - p.elapsedMs);
      const s = p.latest;
      overlayStats.textContent = [
        `Elapsed    ${formatDuration(p.elapsedMs)}   Remaining  ${formatDuration(remaining)}  (${pct.toFixed(0)}%)`,
        `Ticks      +${p.ticksDone.toLocaleString()} (total ${p.totalTicks.toLocaleString()})`,
        `Throughput ${Math.round(p.ticksPerSecond).toLocaleString()} ticks/sec`,
        `Population ${s.population}  [Herb ${s.herbivores} | Omni ${s.omnivores} | Carn ${s.carnivores}]`,
        `Evolution  gen ${s.maxGeneration}  species ${s.species}  natBirths ${s.naturalBirths.toLocaleString()}  kills ${s.kills.toLocaleString()}`,
        `Brain Arch avg ${s.avgHiddenNodes.toFixed(1)} hidden / ${s.avgRecurrentEdges.toFixed(1)} recurrent loops`,
      ].join("\n");
    },
  };
}

function exportChampion(): void {
  const champion = sim.champion;
  if (!champion) {
    return;
  }
  const blob = new Blob([serializeGenome(champion.genome)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `champion-seed${seed}-tick${sim.tickCount}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

function importGenome(input: HTMLInputElement): void {
  const file = input.files?.[0];
  if (!file) {
    return;
  }
  file.text().then((json) => {
    try {
      sim.inject(deserializeGenome(json));
      renderAll();
    } catch (error) {
      // eslint-disable-next-line no-alert
      alert(String(error));
    }
    input.value = "";
  });
}

function updateReadout(readout: HTMLPreElement): void {
  const s = stats.latest;
  const line = (label: string, value: string): string => `${label.padEnd(11)} ${value}`;
  const natRatio =
    sim.totalBirths > 0
      ? `${Math.round((100 * sim.naturalBirths) / sim.totalBirths)}%`
      : "0%";
  readout.textContent = [
    line("tick", `${sim.tickCount}   gen ${s ? s.maxGeneration : 0}   speed ${runState.speed.toFixed(2)}x`),
    line(
      "guilds",
      s
        ? `H:${s.herbivores}  O:${s.omnivores}  C:${s.carnivores}  (tot ${sim.foragers.length}, sp ${sim.speciesCount})`
        : String(sim.foragers.length),
    ),
    line("births", `${sim.naturalBirths} natural (${natRatio}) / ${sim.rescueBirths} rescue`),
    line("combat", `kills ${sim.totalKills}   deaths ${sim.totalDeaths}`),
    line(
      "world",
      `${sim.environment.isDay ? "day" : "night"} (light ${sim.environment.light.toFixed(2)}, regrow ${sim.environment.regrowMultiplier.toFixed(2)}x)`,
    ),
    line(
      "foraging",
      s
        ? `plant ${s.avgFoodEaten.toFixed(0)}  meat ${s.avgMeatEaten.toFixed(0)}  age ${s.avgAge.toFixed(0)}  kids ${s.avgOffspring.toFixed(2)}`
        : "-",
    ),
    line(
      "arch",
      s
        ? `hid ${s.avgHiddenNodes.toFixed(1)}  rec ${s.avgRecurrentEdges.toFixed(1)}  diet ${s.avgCarnivory.toFixed(2)}`
        : "-",
    ),
  ].join("\n");
}
