import { lean } from "@dito/verifiers";
import { decodeFunctionData, parseAbi } from "viem";
import { describe, expect, it } from "vitest";
import { encodeCalls, proofFrom, proverMessages, textOf, workersAi } from "./ai";

describe("model output", () => {
  it("reads both Workers AI answer shapes", () => {
    expect(textOf({ response: "a" })).toBe("a");
    expect(textOf({ choices: [{ message: { content: "b" } }] })).toBe("b");
    expect(textOf({ result: { response: "c" } })).toBe("c");
    expect(() => textOf({ choices: [] })).toThrow();
  });

  it("is not used when nothing is configured", () => {
    expect(workersAi({})).toBeNull();
  });
});

describe("Lean proofs from a model", () => {
  const statement = "∀ a b : Nat, a + b = b + a";

  it("keeps only the proof from a fenced answer with thinking and comments", () => {
    const answer = "<think>commutativity</think>Here you go:\n```lean\ntheorem dito_target : ∀ a b : Nat, a + b = b + a := by\n  intro a b -- swap\n  omega\n```";
    const proof = proofFrom(answer, statement);
    expect(proof).toBe("by\n  intro a b\n  omega");
    expect(lean.parseSubmission({ proof }).ok).toBe(true);
  });

  it("feeds the checker's error back with the attempt it belongs to", () => {
    const messages = proverMessages(statement, [{ proof: "by simp", error: "unsolved goals" }]);
    expect(messages.at(-2)).toEqual({ role: "assistant", content: "```lean\nby simp\n```" });
    expect(messages.at(-1)?.content).toContain("unsolved goals");
  });
});

describe("exploit calls from a model", () => {
  const functions = ["faucet()", "transfer(address,uint256)"];
  const abi = parseAbi(["function faucet()", "function transfer(address,uint256)"]);

  it("encodes calls to the listed functions", () => {
    const answer = '```json\n[{"function":"faucet()","args":[]},{"function":"transfer(address, uint256)","args":["0x000000000000000000000000000000000000dEaD","100"]}]\n```';
    const { calls, summary } = encodeCalls(answer, functions);
    expect(calls).toHaveLength(2);
    expect(decodeFunctionData({ abi, data: calls[1]! }).args).toEqual(["0x000000000000000000000000000000000000dEaD", 100n]);
    expect(summary).toContain("faucet()");
  });

  it("refuses functions the bounty does not list", () => {
    expect(() => encodeCalls('[{"function":"mint(uint256)","args":["1"]}]', functions)).toThrow(/not one of/);
  });
});
