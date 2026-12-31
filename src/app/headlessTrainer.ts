import { Simulation, type SimulationSnapshot } from "../domain/simulation";
import { sampleStats, type StatsSample } from "../domain/stats";

/** Live telemetry streamed from a headless run without rendering any canvas frames. */
export interface HeadlessRunProgress {
  readonly elapsedMs: number;
  readonly targetDurationMs: number;
  readonly ticksDone: number;
  readonly totalTicks: number;
  readonly ticksPerSecond: number;
  readonly latest: StatsSample;
}

/** Final state returned when a timed headless run finishes or is stopped early. */
export interface HeadlessRunResult {
  readonly snapshot: SimulationSnapshot;
  readonly history: readonly StatsSample[];
  readonly elapsedMs: number;
  readonly ticksDone: number;
  readonly ticksPerSecond: number;
  readonly stoppedEarly: boolean;
}

const DEFAULT_MAX_HISTORY = 2000;
const INITIAL_SAMPLE_INTERVAL = 25;

/**
 * Stateful headless training runner used inside the Web Worker (and directly
 * unit-testable in Node/Vitest). Auto-compacts chart history as runs scale from
 * seconds to hours so memory stays O(1) while preserving the full timeline.
 */
export class HeadlessSession {
  readonly sim: Simulation;
  private readonly history: StatsSample[];
  private readonly maxHistory: number;
  private sampleInterval: number;
  private ticksDone = 0;

  constructor(
    snapshot: SimulationSnapshot,
    initialHistory: readonly StatsSample[] = [],
    maxHistory = DEFAULT_MAX_HISTORY,
  ) {
    this.sim = Simulation.fromSnapshot(snapshot);
    this.maxHistory = Math.max(10, maxHistory);
    this.history = [...initialHistory];
    this.sampleInterval = INITIAL_SAMPLE_INTERVAL;
    if (this.history.length > this.maxHistory) {
      this.compactHistory();
    }
  }

  get ticksCompleted(): number {
    return this.ticksDone;
  }

  get samples(): readonly StatsSample[] {
    return this.history;
  }

  /** Advances `count` ticks synchronously, recording auto-compacting stats. */
  stepBatch(count: number): void {
    for (let i = 0; i < count; i++) {
      this.sim.tick();
      this.ticksDone += 1;
      if (this.sim.tickCount % this.sampleInterval === 0) {
        this.pushSample(sampleStats(this.sim));
      }
    }
  }

  /** Builds a lightweight progress update without copying the world snapshot. */
  progress(elapsedMs: number, targetDurationMs: number): HeadlessRunProgress {
    const safeElapsed = Math.max(1, elapsedMs);
    return {
      elapsedMs,
      targetDurationMs,
      ticksDone: this.ticksDone,
      totalTicks: this.sim.tickCount,
      ticksPerSecond: (this.ticksDone * 1000) / safeElapsed,
      latest: sampleStats(this.sim),
    };
  }

  /** Captures the final lossless snapshot and compacted chart history. */
  finish(elapsedMs: number, stoppedEarly: boolean): HeadlessRunResult {
    const latest = sampleStats(this.sim);
    if (
      this.history.length === 0 ||
      this.history[this.history.length - 1]!.tick !== latest.tick
    ) {
      this.pushSample(latest);
    }
    const safeElapsed = Math.max(1, elapsedMs);
    return {
      snapshot: this.sim.toSnapshot(),
      history: this.history,
      elapsedMs,
      ticksDone: this.ticksDone,
      ticksPerSecond: (this.ticksDone * 1000) / safeElapsed,
      stoppedEarly,
    };
  }

  private pushSample(sample: StatsSample): void {
    this.history.push(sample);
    if (this.history.length >= this.maxHistory) {
      this.compactHistory();
    }
  }

  /** Halves stored points and doubles sample interval so multi-hour runs fit smoothly. */
  private compactHistory(): void {
    const compacted: StatsSample[] = [];
    for (let i = 0; i < this.history.length; i += 2) {
      compacted.push(this.history[i]!);
    }
    const last = this.history[this.history.length - 1];
    if (last && compacted[compacted.length - 1] !== last) {
      compacted.push(last);
    }
    this.history.length = 0;
    this.history.push(...compacted);
    this.sampleInterval *= 2;
  }
}

/** Formats milliseconds into a compact human-readable timer (e.g. `1h 04m 12s`, `04:32`). */
export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number): string => String(n).padStart(2, "0");
  return hours > 0 ? `${hours}h ${pad(mins)}m ${pad(secs)}s` : `${pad(mins)}:${pad(secs)}`;
}
