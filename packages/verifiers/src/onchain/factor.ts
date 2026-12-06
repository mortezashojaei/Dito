import { encodeAbiParameters } from "viem";
import { z } from "zod";
import type { OnchainVerifier } from "../types";
import { fromZod } from "../util";

const digits = z.union([z.string(), z.number(), z.bigint()]).transform((value) => String(value).trim()).pipe(
  z.string().regex(/^\d{1,78}$/, "Enter a whole number"),
);

type Params = { n: string };
type Solution = { p: string; q: string };

export const factor: OnchainVerifier<Params, Solution> = {
  id: "factor",
  runtime: "onchain",
  checker: "factor",
  family: "find-prove",
  title: "Factor a number",
  tagline: "Two factors whose product is n",
  description:
    "The simplest trustless bounty: the contract multiplies the two numbers. Useful as a demo, and for numbers whose factors the requester genuinely does not know.",
  modes: ["first"],
  scoreLabel: "none",
  fields: [{ key: "n", label: "Number to factor", kind: "bigint", placeholder: "1000000016000000063" }],
  submission: { format: '{ "p": "…", "q": "…" }', example: '{ "p": "1000000007", "q": "1000000009" }' },
  presets: [
    { id: "semiprime", title: "A 60-bit semiprime", note: "1000000007 × 1000000009", params: () => ({ n: "1000000016000000063" }) },
  ],
  parseParams(raw) {
    const parsed = fromZod(
      z
        .object({ n: digits })
        .refine((value) => BigInt(value.n) > 3n && BigInt(value.n) < 2n ** 256n, { message: "Enter a number above 3", path: ["n"] })
        .safeParse(raw),
    );
    return parsed.ok ? { ok: true, value: { n: BigInt(parsed.value.n).toString() } } : parsed;
  },
  summarize: (params) => [`n = ${params.n}`, "Pay when p × q = n with p, q > 1."],
  encodeSpec: (params) => encodeAbiParameters([{ type: "uint256" }], [BigInt(params.n)]),
  parseSolution(raw) {
    const parsed = fromZod(z.object({ p: digits, q: digits }).safeParse(raw));
    return parsed.ok ? { ok: true, value: { p: BigInt(parsed.value.p).toString(), q: BigInt(parsed.value.q).toString() } } : parsed;
  },
  encodeProof: (solution) => encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [BigInt(solution.p), BigInt(solution.q)]),
  check(params, solution) {
    const p = BigInt(solution.p);
    const q = BigInt(solution.q);
    if (p < 2n || q < 2n) return { ok: false, reason: "Both factors must be above 1." };
    if (p * q !== BigInt(params.n)) return { ok: false, reason: "p × q is not n." };
    return { ok: true, score: 0n };
  },
};
