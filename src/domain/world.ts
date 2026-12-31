import { type BiomeType, classifyBiome, getBiomeConfig } from "./biome";
import { createPeriodicPerlinNoise2D, type Noise2D } from "./noise";

export interface Tile {
  biome: BiomeType;
  /** Current plant food scalar, in [0, biome.maxFood]. */
  food: number;
}

export interface WorldOptions {
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  /** Spatial frequency of the terrain noise; larger = smaller features. */
  readonly noiseScale?: number;
  /** Number of fractal noise octaves layered for detail. */
  readonly octaves?: number;
}

const DEFAULT_NOISE_SCALE = 0.05;
const DEFAULT_OCTAVES = 4;
const FBM_PERSISTENCE = 0.5;
const FBM_LACUNARITY = 2;
const MOISTURE_SEED_OFFSET = 0x9e3779b9;
const OCTAVE_SEED_STEP = 0x85ebca6b;
const CONTRAST_GAIN = 0.8;

/**
 * The tile grid the simulation runs on. Holds biome + food per tile and offers
 * the queries (tileAt/isPassable) and commands (regrow/consumeFood) the sim needs.
 */
export class World {
  readonly width: number;
  readonly height: number;
  readonly tiles: readonly Tile[];

  constructor(width: number, height: number, tiles: Tile[]) {
    this.width = width;
    this.height = height;
    this.tiles = tiles;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  /** Wraps a horizontal coordinate into [0, width) (the world is a torus). */
  wrapX(x: number): number {
    return ((x % this.width) + this.width) % this.width;
  }

  /** Wraps a vertical coordinate into [0, height). */
  wrapY(y: number): number {
    return ((y % this.height) + this.height) % this.height;
  }

  /** Wraps an (x, y) pair onto the torus. Single source of truth for wrapping. */
  wrap(x: number, y: number): { x: number; y: number } {
    return { x: this.wrapX(x), y: this.wrapY(y) };
  }

  tileAt(x: number, y: number): Tile {
    const wx = this.wrapX(x);
    const wy = this.wrapY(y);
    return this.tiles[wy * this.width + wx] as Tile;
  }

  isPassable(x: number, y: number): boolean {
    return getBiomeConfig(this.tileAt(x, y).biome).passable;
  }

  /**
   * Advances plant growth on every tile by one tick, capped per biome. The
   * optional `multiplier` scales growth (e.g. seasonal fertility).
   */
  regrow(multiplier = 1): void {
    for (const tile of this.tiles) {
      const config = getBiomeConfig(tile.biome);
      if (config.regrowPerTick <= 0) {
        continue;
      }
      tile.food = Math.min(config.maxFood, tile.food + config.regrowPerTick * multiplier);
    }
  }

  /** Eats up to `amount` food at a tile; returns the amount actually eaten. */
  consumeFood(x: number, y: number, amount: number): number {
    const tile = this.tileAt(x, y);
    const eaten = Math.min(tile.food, Math.max(0, amount));
    tile.food -= eaten;
    return eaten;
  }
}

/**
 * Builds a deterministic, seamlessly tileable toroidal world from a seed using
 * periodic fractal Perlin terrain with z-score contrast normalization so every
 * biome (water, desert, grassland, forest, jungle, mountains) emerges reliably.
 */
export function generateWorld(options: WorldOptions): World {
  const { seed, width, height } = options;
  const noiseScale = options.noiseScale ?? DEFAULT_NOISE_SCALE;
  const octaves = options.octaves ?? DEFAULT_OCTAVES;

  const basePeriodX = Math.max(2, Math.round(width * noiseScale));
  const basePeriodY = Math.max(2, Math.round(height * noiseScale));

  const elevationField = generatePeriodicFbmField(
    seed,
    width,
    height,
    basePeriodX,
    basePeriodY,
    octaves,
  );
  const moistureField = generatePeriodicFbmField(
    (seed ^ MOISTURE_SEED_OFFSET) >>> 0,
    width,
    height,
    basePeriodX,
    basePeriodY,
    octaves,
  );

  const tiles: Tile[] = new Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const biome = classifyBiome(elevationField[i] as number, moistureField[i] as number);
    tiles[i] = { biome, food: getBiomeConfig(biome).maxFood };
  }

  return new World(width, height, tiles);
}

/**
 * Generates a tileable fBm scalar field normalized smoothly onto (0, 1) via
 * standard-score tanh mapping, countering the variance compression of raw fBm.
 */
function generatePeriodicFbmField(
  seed: number,
  width: number,
  height: number,
  basePeriodX: number,
  basePeriodY: number,
  octaves: number,
): Float64Array {
  const layers: { noise: Noise2D; periodX: number; periodY: number; amplitude: number }[] = [];
  let amplitude = 1;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    const px = basePeriodX * freq;
    const py = basePeriodY * freq;
    const layerSeed = (seed + Math.imul(i + 1, OCTAVE_SEED_STEP)) >>> 0;
    layers.push({
      noise: createPeriodicPerlinNoise2D(layerSeed, px, py),
      periodX: px,
      periodY: py,
      amplitude,
    });
    amplitude *= FBM_PERSISTENCE;
    freq *= FBM_LACUNARITY;
  }

  const raw = new Float64Array(width * height);
  let sum = 0;
  for (let y = 0; y < height; y++) {
    const ny = y / height;
    for (let x = 0; x < width; x++) {
      const nx = x / width;
      let val = 0;
      for (const layer of layers) {
        val += layer.amplitude * layer.noise(nx * layer.periodX, ny * layer.periodY);
      }
      raw[y * width + x] = val;
      sum += val;
    }
  }

  const count = width * height;
  const mean = sum / count;
  let varSum = 0;
  for (let i = 0; i < count; i++) {
    const d = (raw[i] as number) - mean;
    varSum += d * d;
  }
  const std = Math.sqrt(varSum / count);

  const normalized = new Float64Array(count);
  if (std < 1e-9) {
    normalized.fill(0.5);
    return normalized;
  }
  for (let i = 0; i < count; i++) {
    const z = ((raw[i] as number) - mean) / std;
    normalized[i] = 0.5 + 0.5 * Math.tanh(CONTRAST_GAIN * z);
  }
  return normalized;
}
