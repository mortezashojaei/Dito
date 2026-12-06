import { contracts } from "@dito/chain";
import { encodeAbiParameters, encodeFunctionData, parseAbiItem, type AbiFunction, type Address, type Hex, type PublicClient } from "viem";

/**
 * Looks for a call sequence that breaks a contract's invariant. Every candidate is tried with eth_call against
 * the real BreakChecker, so the chain itself says whether it would be paid. Nothing is sent until one works.
 */
export async function findBreak(input: {
  read: PublicClient;
  checker: Address;
  bountyKey: Hex;
  spec: Hex;
  solver: Address;
  functions: string[];
  maxCandidates?: number;
}): Promise<Hex[] | null> {
  const abi = input.functions.map((signature) => {
    try {
      return parseAbiItem(`function ${signature.replace(/^function\s+/, "")}`) as AbiFunction;
    } catch {
      return null;
    }
  }).filter((item): item is AbiFunction => item?.type === "function");
  if (!abi.length) return null;

  const values = (type: string): unknown[] => {
    if (type === "address") return [input.checker, "0x000000000000000000000000000000000000dEaD"];
    if (type.startsWith("uint")) return [1n, 100n, 0n, 2n ** 255n];
    if (type.startsWith("int")) return [1n, -1n, 0n];
    if (type === "bool") return [true, false];
    return [];
  };
  const calls: Hex[] = [];
  for (const fn of abi) {
    const options = fn.inputs.map((param) => values(param.type));
    if (options.some((list) => list.length === 0)) continue;
    const combos = options.reduce<unknown[][]>((acc, list) => acc.flatMap((prefix) => list.map((value) => [...prefix, value])), [[]]);
    for (const args of combos.slice(0, 16)) calls.push(encodeFunctionData({ abi: [fn], functionName: fn.name, args }));
  }

  const sequences: Hex[][] = [];
  for (const a of calls) sequences.push([a]);
  for (const a of calls) for (const b of calls) sequences.push([a, b]);
  for (const sequence of sequences.slice(0, input.maxCandidates ?? 400)) {
    const proof = encodeAbiParameters([{ type: "bytes[]" }], [sequence]);
    try {
      const { result } = await input.read.simulateContract({
        address: input.checker,
        abi: contracts.BreakChecker.abi,
        functionName: "verify",
        args: [input.bountyKey, input.spec, input.solver, proof],
      });
      if (result[0]) return sequence;
    } catch {
      continue;
    }
  }
  return null;
}
