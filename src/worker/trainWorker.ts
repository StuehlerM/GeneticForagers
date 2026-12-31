import {
  type HeadlessRunProgress,
  type HeadlessRunResult,
  HeadlessSession,
} from "../app/headlessTrainer";
import type { SimulationSnapshot } from "../domain/simulation";
import type { StatsSample } from "../domain/stats";

export type WorkerInboundMessage =
  | {
      readonly type: "start";
      readonly snapshot: SimulationSnapshot;
      readonly initialHistory: readonly StatsSample[];
      readonly durationMs: number;
    }
  | { readonly type: "stop" };

export type WorkerOutboundMessage =
  | { readonly type: "progress"; readonly progress: HeadlessRunProgress }
  | { readonly type: "complete"; readonly result: HeadlessRunResult };

const BATCH_BUDGET_MS = 120;
const CHUNK_TICKS = 20;
const PROGRESS_INTERVAL_MS = 350;

let running = false;
let stopRequested = false;
let session: HeadlessSession | undefined;
let startTime = 0;
let targetDurationMs = 0;
let lastProgressTime = 0;

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerInboundMessage>) => void) | null;
  postMessage(message: WorkerOutboundMessage): void;
}

const workerScope = self as unknown as WorkerScope;

workerScope.onmessage = (event: MessageEvent<WorkerInboundMessage>): void => {
  const msg = event.data;
  if (msg.type === "stop") {
    stopRequested = true;
    return;
  }
  if (msg.type === "start") {
    if (running) {
      return;
    }
    session = new HeadlessSession(msg.snapshot, msg.initialHistory);
    startTime = performance.now();
    lastProgressTime = startTime;
    targetDurationMs = Math.max(100, msg.durationMs);
    running = true;
    stopRequested = false;
    runSlice();
  }
};

function runSlice(): void {
  if (!session || !running) {
    return;
  }

  const sliceStart = performance.now();
  while (!stopRequested) {
    const now = performance.now();
    const elapsed = now - startTime;
    if (elapsed >= targetDurationMs) {
      finish(elapsed, false);
      return;
    }
    session.stepBatch(CHUNK_TICKS);
    if (now - sliceStart >= BATCH_BUDGET_MS) {
      break;
    }
  }

  const now = performance.now();
  const elapsed = now - startTime;
  if (stopRequested || elapsed >= targetDurationMs) {
    finish(elapsed, stopRequested);
    return;
  }

  if (now - lastProgressTime >= PROGRESS_INTERVAL_MS) {
    lastProgressTime = now;
    const outbound: WorkerOutboundMessage = {
      type: "progress",
      progress: session.progress(elapsed, targetDurationMs),
    };
    workerScope.postMessage(outbound);
  }

  // Yield briefly so incoming "stop" messages are always handled promptly.
  setTimeout(runSlice, 0);
}

function finish(elapsedMs: number, stoppedEarly: boolean): void {
  if (!session) {
    return;
  }
  const result = session.finish(elapsedMs, stoppedEarly);
  running = false;
  stopRequested = false;
  session = undefined;
  const outbound: WorkerOutboundMessage = { type: "complete", result };
  workerScope.postMessage(outbound);
}
