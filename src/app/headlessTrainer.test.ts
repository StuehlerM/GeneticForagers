import { describe, expect, it } from "vitest";
import { createSimulation, Simulation } from "../domain/simulation";
import { formatDuration, HeadlessSession } from "./headlessTrainer";

describe("HeadlessSession", () => {
  it("advances simulation identically to direct ticks and returns a valid snapshot", () => {
    const baseline = createSimulation({
      seed: 12,
      width: 32,
      height: 32,
      population: 20,
      config: { carryingCapacity: 40, minPopulation: 15, minCarnivores: 4 },
    });
    const session = new HeadlessSession(structuredClone(baseline.toSnapshot()));

    session.stepBatch(50);
    for (let i = 0; i < 50; i++) {
      baseline.tick();
    }

    const result = session.finish(100, false);
    const restored = Simulation.fromSnapshot(result.snapshot);
    expect(result.ticksDone).toBe(50);
    expect(restored.tickCount).toBe(baseline.tickCount);
    expect(restored.foragers.map((f) => [f.agent.id, f.agent.x, f.agent.y])).toEqual(
      baseline.foragers.map((f) => [f.agent.id, f.agent.x, f.agent.y]),
    );
  });

  it("auto-compacts history so multi-hour runs stay bounded in memory", () => {
    const sim = createSimulation({
      seed: 5,
      width: 24,
      height: 24,
      population: 10,
      config: { carryingCapacity: 20, minPopulation: 10, minCarnivores: 0 },
    });
    const session = new HeadlessSession(sim.toSnapshot(), [], 12);
    session.stepBatch(500);
    const result = session.finish(500, false);
    expect(result.history.length).toBeLessThanOrEqual(12);
    expect(result.history[result.history.length - 1]?.tick).toBe(500);
  });
});

describe("formatDuration", () => {
  it("formats minutes/seconds and hours/minutes/seconds cleanly", () => {
    expect(formatDuration(0)).toBe("00:00");
    expect(formatDuration(65_000)).toBe("01:05");
    expect(formatDuration(3_661_000)).toBe("1h 01m 01s");
  });
});
