export const MIN_SPEED = 0.05;
export const MAX_SPEED = 64;
export const DEFAULT_SPEED = 1;

/** Logarithmic speed stops giving fine control at slow viewing speeds and fast training. */
export const SPEED_STEPS: readonly number[] = [
  0.05, 0.1, 0.2, 0.35, 0.5, 0.75, 1, 1.5, 2, 4, 8, 16, 32, 64,
];

const PAUSED_SPEED = 0;

/**
 * UI-facing run state (pause + speed). Kept out of the DOM layer so it is
 * unit-testable; the browser layer only reads/toggles it.
 */
export class RunState {
  private paused = false;
  private currentSpeed = DEFAULT_SPEED;

  get isPaused(): boolean {
    return this.paused;
  }

  get speed(): number {
    return this.currentSpeed;
  }

  togglePause(): void {
    this.paused = !this.paused;
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  setSpeed(value: number): void {
    this.currentSpeed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, value));
  }

  /** Speed applied to the clock, i.e. zero while paused. */
  effectiveSpeed(): number {
    return this.paused ? PAUSED_SPEED : this.currentSpeed;
  }
}
