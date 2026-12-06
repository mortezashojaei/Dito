import { contracts } from "@dito/chain";
import { Common, Hardfork, Mainnet } from "@ethereumjs/common";
import { createEVM } from "@ethereumjs/evm";
import { bytesToHex, createAddressFromString, hexToBytes } from "@ethereumjs/util";
import { decodeFunctionResult, encodeFunctionData, zeroAddress, zeroHash, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { breakIt, coloring, factor, sat, tour, type OnchainVerifier } from "./index";

const caller = createAddressFromString("0x0000000000000000000000000000000000001234");

async function deploy(evm: Awaited<ReturnType<typeof createEVM>>, bytecode: Hex) {
  const result = await evm.runCall({ caller, data: hexToBytes(bytecode), gasLimit: 10_000_000n });
  if (!result.createdAddress) throw new Error("deploy failed");
  return result.createdAddress;
}

/** Runs the real checker contract, so the TypeScript mirror cannot drift from Solidity. */
async function onChain(verifier: OnchainVerifier, bytecode: Hex, params: unknown, solution: unknown) {
  const evm = await createEVM({ common: new Common({ chain: Mainnet, hardfork: Hardfork.Cancun }) });
  const address = await deploy(evm, bytecode);
  const data = encodeFunctionData({
    abi: contracts.FactorChecker.abi,
    functionName: "verify",
    args: [zeroHash, verifier.encodeSpec(params), zeroAddress, verifier.encodeProof(solution)],
  });
  const result = await evm.runCall({ caller, to: address, data: hexToBytes(data), gasLimit: 30_000_000n });
  const [ok, score] = decodeFunctionResult({ abi: contracts.FactorChecker.abi, functionName: "verify", data: bytesToHex(result.execResult.returnValue) });
  return { ok, score };
}

function parse<T>(verifier: OnchainVerifier, raw: unknown, solutionRaw: unknown): { params: T; solution: unknown } {
  const params = verifier.parseParams(raw);
  if (!params.ok) throw new Error(JSON.stringify(params.errors));
  const solution = verifier.parseSolution(solutionRaw);
  if (!solution.ok) throw new Error(JSON.stringify(solution.errors));
  return { params: params.value, solution: solution.value };
}

const cases: Array<[string, OnchainVerifier, Hex, unknown, unknown[]]> = [
  ["factor", factor, contracts.FactorChecker.bytecode, { n: "1000000016000000063" }, [{ p: "1000000007", q: "1000000009" }, { p: "1", q: "1000000016000000063" }]],
  [
    "tour",
    tour,
    contracts.TourChecker.bytecode,
    { points: "0 0\n10 0\n10 10\n0 10\n-7 3", maxLength: "" },
    [{ order: [0, 1, 2, 3, 4] }, { order: [0, 2, 1, 3, 4] }, { order: [0, 0, 1, 2, 3] }],
  ],
  [
    "sat",
    sat,
    contracts.SatChecker.bytecode,
    { cnf: "p cnf 3 4\n1 2 0\n-1 3 0\n-2 -3 0\n1 -3 0", maxUnsatisfied: 1 },
    [{ assignment: [true, false, true] }, { assignment: [true, true, true] }, { assignment: [false, false, false] }],
  ],
  [
    "coloring",
    coloring,
    contracts.ColoringChecker.bytecode,
    { nodes: 4, edges: "0 1\n1 2\n2 0\n2 3", maxColors: 3 },
    [{ colors: [0, 1, 2, 0] }, { colors: [0, 1, 1, 0] }, { colors: [0, 1, 2] }],
  ],
];

describe("on-chain checkers match their TypeScript mirrors", () => {
  for (const [name, verifier, bytecode, rawParams, solutions] of cases) {
    it(name, async () => {
      for (const rawSolution of solutions) {
        const { params, solution } = parse(verifier, rawParams, rawSolution);
        const mirror = verifier.check(params, solution);
        const chain = await onChain(verifier, bytecode, params, solution);
        expect(chain.ok, JSON.stringify(rawSolution)).toBe(mirror.ok);
        if (mirror.ok) expect(chain.score).toBe(mirror.score);
      }
    });
  }
});

describe("parsing", () => {
  it("reads DIMACS and form text", () => {
    const parsed = sat.parseParams({ cnf: "c demo\np cnf 2 2\n1 -2 0\n2 0", maxUnsatisfied: "0" });
    expect(parsed.ok && parsed.value.clauses).toEqual([[1, -2], [2]]);
  });

  it("is idempotent, so stored params hash the same when re-parsed", () => {
    const once = tour.parseParams({ points: "1 2\n3 4\n5 6", maxLength: "100" });
    if (!once.ok) throw new Error("parse");
    const twice = tour.parseParams(once.value);
    expect(twice.ok && twice.value).toEqual(once.value);
  });

  it("refuses an invariant with arguments", () => {
    const parsed = breakIt.parseParams({ target: "0x0000000000000000000000000000000000000001", invariant: "balanceOf(address)" });
    expect(parsed.ok).toBe(false);
  });
});
