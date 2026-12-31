import { describe, expect, it } from "vitest";
import type { NeatGenome } from "./neatGenome";
import { expressNetwork } from "./neatNetwork";

/** input(0) + bias(1) -> output(2), weights given. */
function singleOutputGenome(
  inWeight: number,
  biasWeight: number,
  inputEnabled = true,
): NeatGenome {
  return {
    inputs: 1,
    outputs: 1,
    nodes: [
      { id: 0, type: "input" },
      { id: 1, type: "bias" },
      { id: 2, type: "output" },
    ],
    connections: [
      { innovation: 0, from: 0, to: 2, weight: inWeight, enabled: inputEnabled },
      { innovation: 1, from: 1, to: 2, weight: biasWeight, enabled: true },
    ],
  };
}

describe("expressNetwork", () => {
  it("returns one value per output node", () => {
    const net = expressNetwork(singleOutputGenome(0.5, 0.2));
    expect(net.decide([1])).toHaveLength(1);
  });

  it("computes tanh of the weighted sum including the bias", () => {
    const net = expressNetwork(singleOutputGenome(0.5, 0.2));
    expect(net.decide([1])[0]).toBeCloseTo(Math.tanh(0.5 * 1 + 0.2 * 1));
    expect(net.decide([2])[0]).toBeCloseTo(Math.tanh(0.5 * 2 + 0.2 * 1));
  });

  it("still contributes the bias when the input weight path is disabled", () => {
    const net = expressNetwork(singleOutputGenome(999, 0.3, false));
    expect(net.decide([1])[0]).toBeCloseTo(Math.tanh(0.3)); // disabled input ignored
  });

  it("evaluates hidden nodes in dependency order (composed activations)", () => {
    const genome: NeatGenome = {
      inputs: 1,
      outputs: 1,
      nodes: [
        { id: 0, type: "input" },
        { id: 1, type: "bias" },
        { id: 2, type: "output" },
        { id: 3, type: "hidden" },
      ],
      connections: [
        { innovation: 0, from: 0, to: 3, weight: 1, enabled: true },
        { innovation: 1, from: 3, to: 2, weight: 1, enabled: true },
      ],
    };
    const net = expressNetwork(genome);
    expect(net.decide([0.5])[0]).toBeCloseTo(Math.tanh(Math.tanh(0.5)));
  });

  it("orders outputs by ascending node id", () => {
    const genome: NeatGenome = {
      inputs: 1,
      outputs: 2,
      nodes: [
        { id: 0, type: "input" },
        { id: 1, type: "bias" },
        { id: 2, type: "output" },
        { id: 3, type: "output" },
      ],
      connections: [
        { innovation: 0, from: 0, to: 2, weight: 1, enabled: true },
        { innovation: 1, from: 0, to: 3, weight: -1, enabled: true },
      ],
    };
    const out = expressNetwork(genome).decide([0.4]);
    expect(out[0]).toBeCloseTo(Math.tanh(0.4)); // node 2
    expect(out[1]).toBeCloseTo(Math.tanh(-0.4)); // node 3
  });

  it("throws when the input vector length does not match", () => {
    const net = expressNetwork(singleOutputGenome(0.5, 0.2));
    expect(() => net.decide([1, 2])).toThrow();
  });

  it("carries 1-tick working memory across calls via recurrent connections", () => {
    const genome: NeatGenome = {
      inputs: 1,
      outputs: 1,
      nodes: [
        { id: 0, type: "input" },
        { id: 1, type: "bias" },
        { id: 2, type: "output" },
        { id: 3, type: "hidden", activation: "tanh" },
      ],
      connections: [
        { innovation: 0, from: 0, to: 3, weight: 1, enabled: true },
        { innovation: 1, from: 3, to: 3, weight: 1, enabled: true, recurrent: true },
        { innovation: 2, from: 3, to: 2, weight: 1, enabled: true },
      ],
    };
    const net = expressNetwork(genome);
    // Tick 1: pulse input=1 -> hidden = tanh(1), output = tanh(tanh(1))
    const t1 = net.decide([1])[0]!;
    expect(t1).toBeCloseTo(Math.tanh(Math.tanh(1)));
    // Tick 2: input drops to 0, yet self-loop memory keeps hidden > 0!
    const t2 = net.decide([0])[0]!;
    expect(t2).toBeCloseTo(Math.tanh(Math.tanh(Math.tanh(1))));
    expect(t2).toBeGreaterThan(0.5);
  });

  it("evaluates evolvable hidden activation functions safely (relu, sigmoid, sin, abs, linear)", () => {
    const run = (activation: "relu" | "sigmoid" | "sin" | "abs" | "linear", x: number) => {
      const g: NeatGenome = {
        inputs: 1,
        outputs: 1,
        nodes: [
          { id: 0, type: "input" },
          { id: 1, type: "bias" },
          { id: 2, type: "output" },
          { id: 3, type: "hidden", activation },
        ],
        connections: [
          { innovation: 0, from: 0, to: 3, weight: 1, enabled: true },
          { innovation: 1, from: 3, to: 2, weight: 1, enabled: true },
        ],
      };
      return expressNetwork(g).decide([x])[0]!;
    };
    expect(run("relu", -2)).toBeCloseTo(0);
    expect(run("relu", 1.5)).toBeCloseTo(Math.tanh(1.5));
    expect(run("sigmoid", 0)).toBeCloseTo(Math.tanh(0.5));
    expect(run("abs", -1.2)).toBeCloseTo(Math.tanh(1.2));
    expect(run("sin", Math.PI / 2)).toBeCloseTo(Math.tanh(1));
    expect(Number.isFinite(run("linear", 1e6))).toBe(true);
  });
});
