import { dietGuild } from "../domain/body";
import { ACTION_LABELS } from "../domain/brain";
import type { Forager } from "../domain/forager";
import { type ActivationFn, biasNodeId, type NodeGene } from "../domain/neat/neatGenome";
import { PERCEPTION_LABELS } from "../domain/perception";
import { type LaidOutNode, layoutNetwork } from "./inspector";

const BACKGROUND = "#11151c";
const BORDER = "#2a3340";
const TEXT = "#cdd6e0";
const MUTED = "#7b8794";
const TEXT_FONT = "10.5px monospace";
const NODE_FONT = "8.5px monospace";
const LEGEND_FONT = "8.5px monospace";
const LINE_HEIGHT = 13;
const TEXT_TOP = 15;
const NODE_RADIUS = 2.8;
const NET_MARGIN_LEFT = 52;
const NET_MARGIN_RIGHT = 44;
const NET_MARGIN_BOTTOM = 18;
const NET_TOP_PX = 100;

const NODE_COLORS: Record<string, string> = {
  input: "#5a9ad1",
  bias: "#8a8f98",
  output: "#5ad15a",
  hidden: "#d1a95a",
};

const ACTIVATION_COLORS: Record<ActivationFn, string> = {
  tanh: "#d1a95a",
  sigmoid: "#38bdf8",
  relu: "#84cc16",
  sin: "#e879f9",
  abs: "#fb923c",
  linear: "#e2e8f0",
};

/** Draws the selected forager's diet, needs, traits, and rich recurrent NEAT graph. */
export function drawInspector(
  ctx: CanvasRenderingContext2D,
  forager: Forager | undefined,
  speciesId: number | undefined,
): void {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = BORDER;
  ctx.strokeRect(0.5, 0.5, width - 1, height - 1);

  if (!forager) {
    drawText(ctx, ["Click an agent (or Follow Champion) to inspect its NN"], 0);
    return;
  }

  const { agent, traits, genome } = forager;
  const hiddenNodes = genome.brain.nodes.filter((n) => n.type === "hidden");
  const ffCount = genome.brain.connections.filter((c) => c.enabled && !c.recurrent).length;
  const recCount = genome.brain.connections.filter((c) => c.enabled && c.recurrent).length;
  const guildTag = dietGuild(traits.carnivory).slice(0, 4).toUpperCase();
  const activeActs = describeOutputs(forager.lastOutputs);

  const netTop = NET_TOP_PX;
  const box = {
    width: Math.max(40, width - NET_MARGIN_LEFT - NET_MARGIN_RIGHT),
    height: Math.max(40, height - netTop - NET_MARGIN_BOTTOM),
  };
  const nodes = layoutNetwork(genome.brain, box);
  const distinctHiddenCols = new Set(
    nodes.filter((n) => n.type === "hidden").map((n) => Math.round(n.x)),
  ).size;

  drawText(
    ctx,
    [
      `id ${agent.id}  sp ${speciesId ?? "-"}  ${guildTag}(${traits.carnivory.toFixed(2)})  gen ${forager.generation}  age ${agent.age}`,
      `E ${agent.energy.toFixed(0)}  H ${agent.hydration.toFixed(0)}  HP ${agent.health.toFixed(0)}  cd ${forager.mateCooldown}`,
      `plant ${forager.foodEaten.toFixed(0)}  meat ${forager.meatEaten.toFixed(0)}  kills ${forager.kills}  kids ${forager.naturalOffspring}`,
      `spd ${traits.maxSpeed.toFixed(2)}  siz ${traits.size.toFixed(2)}  sgt ${traits.sightRadius.toFixed(1)}  met ${traits.metabolism.toFixed(2)}`,
      `NN ${hiddenNodes.length} hid (${distinctHiddenCols}L)  ${ffCount} ff / ${recCount} rec  act: ${activeActs}`,
    ],
    0,
  );

  drawNetwork(ctx, forager, nodes, netTop);
  drawActivationLegend(ctx, width, height);
}

function describeOutputs(outputs: readonly number[]): string {
  if (outputs.length < 6) {
    return "-";
  }
  const tags: string[] = [];
  if (Math.abs(outputs[0]!) > 0.25 || Math.abs(outputs[1]!) > 0.25) tags.push("MV");
  if (outputs[2]! > 0.35) tags.push("EAT");
  if (outputs[3]! > 0.35) tags.push("DRK");
  if (outputs[4]! > 0.2) tags.push("BRD");
  if (outputs[5]! > 0.35) tags.push("ATK");
  return tags.length > 0 ? tags.join(" ") : "idle";
}

function drawNetwork(
  ctx: CanvasRenderingContext2D,
  forager: Forager,
  nodes: readonly LaidOutNode[],
  netTop: number,
): void {
  const position = new Map(nodes.map((n) => [n.id, n] as const));
  const nodeMeta = new Map<number, NodeGene>(
    forager.genome.brain.nodes.map((n) => [n.id, n] as const),
  );
  const offsetX = NET_MARGIN_LEFT;
  const offsetY = netTop;
  const bias = biasNodeId(forager.genome.brain.inputs);
  const firstOutputId = forager.genome.brain.inputs + 1;

  // Draw feed-forward edges first, then recurrent memory loops prominently on top.
  for (const conn of forager.genome.brain.connections) {
    if (!conn.enabled || conn.recurrent) {
      continue;
    }
    const from = position.get(conn.from);
    const to = position.get(conn.to);
    if (!from || !to) {
      continue;
    }
    const strength = Math.min(1, Math.abs(conn.weight) / 2.2);
    const alpha = 0.04 + 0.78 * Math.pow(strength, 1.35);
    ctx.strokeStyle =
      conn.weight >= 0
        ? `rgba(90, 220, 115, ${alpha.toFixed(2)})`
        : `rgba(235, 90, 90, ${alpha.toFixed(2)})`;
    ctx.lineWidth = 0.5 + strength * 1.5;
    ctx.beginPath();
    ctx.moveTo(offsetX + from.x, offsetY + from.y);
    ctx.lineTo(offsetX + to.x, offsetY + to.y);
    ctx.stroke();
  }

  // Recurrent (1-tick memory) connections rendered as bright curved cyan/magenta arcs.
  for (const conn of forager.genome.brain.connections) {
    if (!conn.enabled || !conn.recurrent) {
      continue;
    }
    const from = position.get(conn.from);
    const to = position.get(conn.to);
    if (!from || !to) {
      continue;
    }
    const fx = offsetX + from.x;
    const fy = offsetY + from.y;
    const tx = offsetX + to.x;
    const ty = offsetY + to.y;
    const strength = Math.min(1, Math.abs(conn.weight) / 1.8);
    ctx.strokeStyle =
      conn.weight >= 0
        ? `rgba(56, 189, 248, ${(0.45 + 0.5 * strength).toFixed(2)})`
        : `rgba(232, 121, 249, ${(0.45 + 0.5 * strength).toFixed(2)})`;
    ctx.lineWidth = 1.1 + strength * 1.1;
    ctx.beginPath();
    if (conn.from === conn.to) {
      // Self-loop memory cell drawn as a tight loop above the node.
      ctx.arc(fx, fy - 7, 5.5, 0, Math.PI * 2);
    } else {
      const mx = (fx + tx) / 2;
      const my = (fy + ty) / 2 - 18;
      ctx.moveTo(fx, fy);
      ctx.quadraticCurveTo(mx, my, tx, ty);
    }
    ctx.stroke();
  }

  ctx.font = NODE_FONT;
  for (const node of nodes) {
    drawNode(
      ctx,
      node,
      nodeMeta.get(node.id),
      offsetX,
      offsetY,
      bias,
      firstOutputId,
      forager.lastOutputs,
    );
  }
}

function drawNode(
  ctx: CanvasRenderingContext2D,
  node: LaidOutNode,
  gene: NodeGene | undefined,
  offsetX: number,
  offsetY: number,
  biasId: number,
  firstOutputId: number,
  lastOutputs: readonly number[],
): void {
  const x = offsetX + node.x;
  const y = offsetY + node.y;
  const radius =
    node.type === "hidden" || node.type === "output" ? NODE_RADIUS + 0.9 : NODE_RADIUS;

  let fill = NODE_COLORS[node.type] ?? TEXT;
  if (node.type === "hidden") {
    fill = ACTIVATION_COLORS[gene?.activation ?? "tanh"];
  } else if (node.type === "output") {
    const outIdx = node.id - firstOutputId;
    const val = lastOutputs[outIdx] ?? 0;
    if (val > 0.35) {
      fill = "#7bff7b";
    } else if (val < -0.35) {
      fill = "#d96b6b";
    }
  }

  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = BACKGROUND;
  ctx.lineWidth = 0.8;
  ctx.stroke();

  if (node.type === "input") {
    const label = PERCEPTION_LABELS[node.id] ?? `in${node.id}`;
    ctx.fillStyle = MUTED;
    ctx.textAlign = "right";
    ctx.fillText(label, x - 5, y + 3);
  } else if (node.id === biasId) {
    ctx.fillStyle = MUTED;
    ctx.textAlign = "right";
    ctx.fillText("bias", x - 5, y + 3);
  } else if (node.type === "output") {
    const outIdx = node.id - firstOutputId;
    const label = ACTION_LABELS[outIdx] ?? `out${outIdx}`;
    ctx.fillStyle = TEXT;
    ctx.textAlign = "left";
    ctx.fillText(label, x + 6, y + 3);
  }
  ctx.textAlign = "left";
}

function drawActivationLegend(
  ctx: CanvasRenderingContext2D,
  _width: number,
  height: number,
): void {
  const entries: readonly [ActivationFn, string][] = [
    ["tanh", "tanh"],
    ["sigmoid", "sig"],
    ["relu", "relu"],
    ["sin", "sin"],
    ["abs", "abs"],
    ["linear", "lin"],
  ];
  ctx.font = LEGEND_FONT;
  let x = 8;
  const y = height - 5;
  for (const [fn, tag] of entries) {
    ctx.fillStyle = ACTIVATION_COLORS[fn];
    ctx.beginPath();
    ctx.arc(x + 3, y - 3, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = MUTED;
    ctx.fillText(tag, x + 8, y);
    x += 40;
  }
  ctx.fillStyle = "#38bdf8";
  ctx.fillText("rec", x + 4, y);
}

function drawText(ctx: CanvasRenderingContext2D, lines: string[], startIndex: number): void {
  ctx.fillStyle = TEXT;
  ctx.font = TEXT_FONT;
  lines.forEach((line, i) => {
    ctx.fillText(line, 8, TEXT_TOP + LINE_HEIGHT * (startIndex + i));
  });
}
