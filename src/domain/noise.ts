import { createRng } from "./rng";

/** A 2D scalar field sampler returning values in [-1, 1]. */
export type Noise2D = (x: number, y: number) => number;

const PERMUTATION_SIZE = 256;
const PERMUTATION_MASK = PERMUTATION_SIZE - 1;

/**
 * Classic Perlin gradient noise in 2D, seeded for deterministic worlds.
 *
 * Properties relied upon elsewhere: deterministic per seed, smooth/continuous,
 * range [-1, 1], and exactly 0 at integer lattice points.
 */
export function createPerlinNoise2D(seed: number): Noise2D {
  const perm = buildPermutation(seed);

  return (x: number, y: number): number => {
    const xi = Math.floor(x) & PERMUTATION_MASK;
    const yi = Math.floor(y) & PERMUTATION_MASK;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);

    return sampleCell(perm, xi, xi + 1, yi, yi + 1, xf, yf);
  };
}

/**
 * Tileable (periodic) 2D Perlin gradient noise that wraps seamlessly with
 * integer periods `(periodX, periodY)`. Ideal for toroidal worlds so terrain
 * flows continuously across world seams without discontinuities.
 */
export function createPeriodicPerlinNoise2D(
  seed: number,
  periodX: number,
  periodY: number,
): Noise2D {
  const perm = buildPermutation(seed);
  const px = Math.max(1, Math.round(periodX));
  const py = Math.max(1, Math.round(periodY));

  return (x: number, y: number): number => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const xf = x - ix;
    const yf = y - iy;

    const x0 = wrapMod(ix, px) & PERMUTATION_MASK;
    const x1 = wrapMod(ix + 1, px) & PERMUTATION_MASK;
    const y0 = wrapMod(iy, py) & PERMUTATION_MASK;
    const y1 = wrapMod(iy + 1, py) & PERMUTATION_MASK;

    return sampleCell(perm, x0, x1, y0, y1, xf, yf);
  };
}

function sampleCell(
  perm: readonly number[],
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  xf: number,
  yf: number,
): number {
  const u = fade(xf);
  const v = fade(yf);

  const permX0 = perm[x0] as number;
  const permX1 = perm[x1] as number;
  const aa = perm[permX0 + y0] as number;
  const ab = perm[permX0 + y1] as number;
  const ba = perm[permX1 + y0] as number;
  const bb = perm[permX1 + y1] as number;

  const x1Lerp = lerp(grad(aa, xf, yf), grad(ba, xf - 1, yf), u);
  const x2Lerp = lerp(grad(ab, xf, yf - 1), grad(bb, xf - 1, yf - 1), u);

  return lerp(x1Lerp, x2Lerp, v);
}

function wrapMod(n: number, period: number): number {
  return ((n % period) + period) % period;
}

/** Builds a doubled, seed-shuffled permutation table of gradient indices. */
function buildPermutation(seed: number): number[] {
  const rng = createRng(seed);
  const base = Array.from({ length: PERMUTATION_SIZE }, (_, i) => i);

  for (let i = PERMUTATION_SIZE - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const tmp = base[i] as number;
    base[i] = base[j] as number;
    base[j] = tmp;
  }

  // Duplicate so index math never overflows the table.
  return [...base, ...base];
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + t * (b - a);
}

/** Maps a hash to one of four unit gradient directions and dots it with (x, y). */
function grad(hash: number, x: number, y: number): number {
  switch (hash & 3) {
    case 0:
      return x + y;
    case 1:
      return -x + y;
    case 2:
      return x - y;
    default:
      return -x - y;
  }
}
