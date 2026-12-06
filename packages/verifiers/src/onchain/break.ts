import { encodeAbiParameters, encodeFunctionData, getAddress, isAddress, isHex, parseAbiItem, type AbiFunction, type Address, type Hex } from "viem";
import { z } from "zod";
import type { OnchainVerifier } from "../types";
import { fail, fromZod } from "../util";

type Params = { target: Address; invariant: string; functions: string[] };
type Solution = { calls: Hex[] };

function invariantCall(signature: string): Hex | null {
  try {
    const item = parseAbiItem(`function ${signature.replace(/^function\s+/, "")}`) as AbiFunction;
    if (item.type !== "function" || item.inputs.length !== 0) return null;
    return encodeFunctionData({ abi: [item], functionName: item.name });
  } catch {
    return null;
  }
}

export const breakIt: OnchainVerifier<Params, Solution> = {
  id: "break",
  runtime: "onchain",
  checker: "break",
  family: "find-prove",
  title: "Break an invariant",
  tagline: "Calls that make a contract's own check fail",
  description:
    "A bug bounty that pays itself. Name a deployed contract and a view function that must always return true. The checker replays a solver's calls in a frame that is always rolled back, then asks the invariant. If it returns false, the solver is paid. Real state never changes.",
  modes: ["first"],
  scoreLabel: "calls",
  fields: [
    { key: "target", label: "Contract", kind: "address" },
    { key: "invariant", label: "Invariant view function", kind: "text", placeholder: "supplyMatches()", help: "Takes no arguments and returns bool. Calls come from the checker's address." },
    {
      key: "functions",
      label: "Functions solvers may call",
      kind: "textarea",
      rows: 4,
      optional: true,
      help: "Optional, one signature per line. Helps agents; the checker allows any call.",
      placeholder: "faucet()\ntransfer(address,uint256)",
    },
  ],
  submission: { format: '{ "calls": ["0x calldata", …] } (at most 16)', example: '{ "calls": ["0xde5f72fd"] }' },
  presets: [
    {
      id: "leaky-token",
      title: "LeakyToken",
      note: "A demo token whose balances can stop adding up",
      params: (context) => ({
        target: context.deployment?.examples.leakyToken ?? "",
        invariant: "supplyMatches()",
        functions: "faucet()\ntransfer(address,uint256)",
      }),
    },
  ],
  parseParams(raw) {
    const parsed = fromZod(
      z
        .object({
          target: z.string().trim().refine((value) => isAddress(value), "Enter a contract address"),
          invariant: z.string().trim().min(3, "Name the invariant function").max(120),
          functions: z.union([z.string(), z.array(z.string())]).optional(),
        })
        .safeParse(raw),
    );
    if (!parsed.ok) return parsed;
    if (!invariantCall(parsed.value.invariant)) return fail("invariant", "Use a signature with no arguments, such as supplyMatches()");
    const list = parsed.value.functions == null ? [] : Array.isArray(parsed.value.functions) ? parsed.value.functions : parsed.value.functions.split(/\r?\n/);
    const functions = list.map((line) => line.trim()).filter(Boolean).slice(0, 32);
    return { ok: true, value: { target: getAddress(parsed.value.target), invariant: parsed.value.invariant.replace(/^function\s+/, ""), functions } };
  },
  summarize: (params) => [`Target ${params.target}`, `Invariant ${params.invariant} must return false after your calls.`],
  encodeSpec: (params) => encodeAbiParameters([{ type: "address" }, { type: "bytes" }], [params.target, invariantCall(params.invariant)!]),
  parseSolution: (raw) => fromZod(z.object({ calls: z.array(z.string().refine((value) => isHex(value), "Calldata must be hex")).min(1).max(16) }).safeParse(raw)) as ReturnType<OnchainVerifier<Params, Solution>["parseSolution"]>,
  encodeProof: (solution) => encodeAbiParameters([{ type: "bytes[]" }], [solution.calls]),
  check() {
    return { ok: false, reason: "Only the chain can replay calls. Submit on chain." };
  },
};
