import { getBiomeConfig } from "../domain/biome";
import { dietGuild } from "../domain/body";
import type { Simulation } from "../domain/simulation";
import { speciesColor, tileRgb } from "./colors";
import type { Renderer } from "./renderer";

const MIN_FORAGER_PX = 2.5;
const MIN_LIGHT_BRIGHTNESS = 0.72;

/**
 * Renders the world tiles via a fast ImageData buffer (blitted crisply at
 * `tileSize` scale) and draws species-coloured foragers whose shape encodes
 * their diet guild (circle = herbivore, diamond = omnivore, arrow = carnivore).
 */
export class Canvas2DRenderer implements Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tileSize: number;
  private selectedId: number | undefined;
  private tileCanvas: HTMLCanvasElement | undefined;
  private tileCtx: CanvasRenderingContext2D | undefined;
  private tileImage: ImageData | undefined;

  constructor(ctx: CanvasRenderingContext2D, tileSize: number) {
    this.ctx = ctx;
    this.tileSize = tileSize;
  }

  /** Highlights the inspected agent and shows its current sight radius. */
  setSelectedId(id: number | undefined): void {
    this.selectedId = id;
  }

  render(sim: Simulation): void {
    this.drawTiles(sim);
    this.drawForagers(sim);
  }

  private drawTiles(sim: Simulation): void {
    const { world } = sim;
    const width = world.width;
    const height = world.height;
    const light = MIN_LIGHT_BRIGHTNESS + (1 - MIN_LIGHT_BRIGHTNESS) * sim.environment.light;

    this.ensureTileBuffer(width, height);
    if (this.tileCanvas && this.tileCtx && this.tileImage) {
      const data = this.tileImage.data;
      const tiles = world.tiles;
      for (let i = 0; i < tiles.length; i++) {
        const tile = tiles[i]!;
        const cap = getBiomeConfig(tile.biome).maxFood;
        const ratio = cap > 0 ? tile.food / cap : 0;
        const [r, g, b] = tileRgb(tile.biome, ratio, light);
        const offset = i * 4;
        data[offset] = r;
        data[offset + 1] = g;
        data[offset + 2] = b;
        data[offset + 3] = 255;
      }
      this.tileCtx.putImageData(this.tileImage, 0, 0);
      this.ctx.imageSmoothingEnabled = false;
      this.ctx.drawImage(
        this.tileCanvas,
        0,
        0,
        width * this.tileSize,
        height * this.tileSize,
      );
      return;
    }

    const tileSize = this.tileSize;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const tile = world.tileAt(x, y);
        const cap = getBiomeConfig(tile.biome).maxFood;
        const ratio = cap > 0 ? tile.food / cap : 0;
        const [r, g, b] = tileRgb(tile.biome, ratio, light);
        this.ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
        this.ctx.fillRect(x * tileSize, y * tileSize, tileSize, tileSize);
      }
    }
  }

  private ensureTileBuffer(width: number, height: number): void {
    if (
      this.tileCanvas &&
      this.tileCanvas.width === width &&
      this.tileCanvas.height === height
    ) {
      return;
    }
    if (typeof document === "undefined") {
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }
    this.tileCanvas = canvas;
    this.tileCtx = ctx;
    this.tileImage = ctx.createImageData(width, height);
  }

  private drawForagers(sim: Simulation): void {
    const ctx = this.ctx;
    const tileSize = this.tileSize;

    for (const forager of sim.foragers) {
      const size = Math.max(MIN_FORAGER_PX, forager.traits.size * tileSize);
      const cx = (forager.agent.x + 0.5) * tileSize;
      const cy = (forager.agent.y + 0.5) * tileSize;
      const radius = size / 2;
      const guild = dietGuild(forager.traits.carnivory);

      if (forager.bredThisTick) {
        ctx.strokeStyle = "#ff77cc";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx, cy, radius + 3.5, 0, Math.PI * 2);
        ctx.stroke();
      } else if (forager.attackedThisTick) {
        ctx.strokeStyle = "#ff3b22";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(cx, cy, radius + 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = speciesColor(sim.speciesOf(forager.agent.id));
      if (guild === "carnivore") {
        // Directional sharp triangle with crimson rim for dedicated predators.
        const mx = forager.lastOutputs[0] ?? 1;
        const my = forager.lastOutputs[1] ?? 0;
        const angle = Math.abs(mx) + Math.abs(my) > 0.05 ? Math.atan2(my, mx) : 0;
        const r = radius * 1.25;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
        ctx.lineTo(cx + Math.cos(angle + 2.35) * r, cy + Math.sin(angle + 2.35) * r);
        ctx.lineTo(cx + Math.cos(angle - 2.35) * r, cy + Math.sin(angle - 2.35) * r);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "#ff3838";
        ctx.lineWidth = 1.2;
        ctx.stroke();
      } else if (guild === "omnivore") {
        // Diamond with amber rim for omnivores.
        const r = radius * 1.1;
        ctx.beginPath();
        ctx.moveTo(cx, cy - r);
        ctx.lineTo(cx + r, cy);
        ctx.lineTo(cx, cy + r);
        ctx.lineTo(cx - r, cy);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "#f59e0b";
        ctx.lineWidth = 0.9;
        ctx.stroke();
      } else {
        // Smooth circle for herbivores.
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
        ctx.lineWidth = 0.75;
        ctx.stroke();
      }

      if (forager.agent.id === this.selectedId) {
        const sightPx =
          forager.traits.sightRadius * sim.environment.sightMultiplier * tileSize;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, sightPx, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, radius + 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }
}
