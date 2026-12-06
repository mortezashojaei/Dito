import { encodeAbiParameters, encodeFunctionData, isHex, type Hex } from "viem";
import { z } from "zod";
import { contracts } from "@dito/chain";
import type { AttestedVerifier } from "../types";
import { fail, fromZod } from "../util";

export type EvmCase = { calldata: Hex; expected: Hex };
type Params = { constructorArgs: Hex; cases: EvmCase[]; metric: "gas" | "size"; maxScore: string | null; interface: string };
type Submission = { initcode: Hex };

const hookKey = { currency0: "0x0000000000000000000000000000000000000001", currency1: "0x0000000000000000000000000000000000000002", tickSpacing: 60, hooks: "0x0000000000000000000000000000000000000000" } as const;

/** Builds the "cheaper v4 fee hook" challenge from the reference hook: same answers, less gas. */
export function hookChallenge(maxScore: string | null): Record<string, unknown> {
  const abi = contracts.BaselineFeeHook.abi;
  const maxFee = 3000n;
  const extraFee = 100n;
  const cases = [10, 500, 2900, 2950, 3000, 9000].map((fee) => {
    const calldata = encodeFunctionData({
      abi,
      functionName: "beforeSwap",
      args: ["0x0000000000000000000000000000000000000000", { ...hookKey, fee }, { zeroForOne: true, amountSpecified: -1n, sqrtPriceLimitX96: 0n }, "0x"],
    });
    const capped = BigInt(fee) + extraFee > maxFee ? maxFee : BigInt(fee) + extraFee;
    const expected = encodeAbiParameters([{ type: "bytes4" }, { type: "int256" }, { type: "uint24" }], [calldata.slice(0, 10) as Hex, 0n, Number(capped | 0x400000n)]);
    return { calldata, expected };
  });
  return {
    constructorArgs: encodeAbiParameters([{ type: "uint128" }, { type: "uint128" }], [maxFee, extraFee]),
    cases,
    metric: "gas",
    maxScore: maxScore ?? "",
    interface: "constructor(uint128 maxFee, uint128 extraFee); beforeSwap(address, PoolKey, SwapParams, bytes) returns (bytes4, int256, uint24): fee = min(key.fee + extraFee, maxFee) | 0x400000",
  };
}

/** Gas the reference BaselineFeeHook uses on the hook challenge in the verification machine's EVM. Submissions must beat it. */
export const baselineHookGas = 31_458n;

export const evmChallenge: AttestedVerifier<Params, Submission> = {
  id: "evm",
  runtime: "attested",
  module: "dito:evm@1",
  family: "code",
  title: "EVM code challenge",
  tagline: "Pass every case, then win on gas or size",
  description:
    "Give calldata and the exact return data you expect. Solvers submit creation bytecode; the verification machine deploys it in a fresh EVM, runs every case, and measures real gas used or deployed size. Any compiler, any language.",
  modes: ["best", "first"],
  scoreLabel: "gas or bytes",
  fields: [
    { key: "interface", label: "What the contract must do", kind: "textarea", rows: 3 },
    { key: "constructorArgs", label: "Constructor arguments (ABI-encoded hex)", kind: "hex", optional: true, placeholder: "0x" },
    { key: "cases", label: "Cases (JSON)", kind: "code", rows: 8, help: '[{ "calldata": "0x…", "expected": "0x…" }]' },
    {
      key: "metric",
      label: "Score by",
      kind: "select",
      options: [
        { value: "gas", label: "Total gas over all cases" },
        { value: "size", label: "Deployed code size" },
      ],
    },
    { key: "maxScore", label: "Highest score you will pay for", kind: "bigint", optional: true },
  ],
  submission: { format: '{ "initcode": "0x creation bytecode, without constructor arguments" }', example: '{ "initcode": "0x6080…" }' },
  presets: [
    {
      id: "v4-hook",
      title: "Cheaper Uniswap v4 fee hook",
      note: `Same fees as the reference hook, under ${baselineHookGas} gas`,
      params: () => hookChallenge((baselineHookGas - 1n).toString()),
    },
  ],
  parseParams(raw) {
    const hex = z.string().trim().refine((value) => isHex(value), "Use 0x hex");
    const parsed = fromZod(
      z
        .object({
          interface: z.string().trim().max(2000).default(""),
          constructorArgs: z.union([hex, z.literal("")]).optional(),
          cases: z.union([z.string(), z.array(z.object({ calldata: hex, expected: hex }))]),
          metric: z.enum(["gas", "size"]),
          maxScore: z.union([z.coerce.string(), z.null()]).optional(),
        })
        .safeParse(raw),
    );
    if (!parsed.ok) return parsed;
    let cases: unknown = parsed.value.cases;
    if (typeof cases === "string") {
      try {
        cases = JSON.parse(cases);
      } catch {
        return fail("cases", "Cases must be JSON");
      }
    }
    const caseList = z.array(z.object({ calldata: hex, expected: hex })).min(1).max(64).safeParse(cases);
    if (!caseList.success) return fail("cases", "Give 1–64 cases with calldata and expected hex");
    const maxScore = parsed.value.maxScore?.trim() ?? "";
    if (maxScore && !/^\d+$/.test(maxScore)) return fail("maxScore", "Enter a whole number");
    return {
      ok: true,
      value: {
        interface: parsed.value.interface,
        constructorArgs: (parsed.value.constructorArgs || "0x").toLowerCase() as Hex,
        cases: caseList.data.map((item) => ({ calldata: item.calldata.toLowerCase() as Hex, expected: item.expected.toLowerCase() as Hex })),
        metric: parsed.value.metric,
        maxScore: maxScore ? BigInt(maxScore).toString() : null,
      },
    };
  },
  summarize: (params) => [
    `${params.cases.length} cases must return exactly the expected data.`,
    `Scored by ${params.metric === "gas" ? "total gas" : "deployed size"}${params.maxScore ? `, at most ${params.maxScore}` : ""}.`,
  ],
  files: () => [],
  parseSubmission: (raw) =>
    fromZod(z.object({ initcode: z.string().refine((value) => isHex(value) && value.length > 4 && value.length <= 98_306, "Send creation bytecode as hex, up to 48 KB") }).safeParse(raw)) as never,
};
