import { encodeAbiParameters, maxUint256 } from "viem";
import { z } from "zod";
import type { OnchainVerifier } from "../types";
import { fail, fromZod, integerRows, isqrt } from "../util";

type Params = { points: Array<[string, string]>; maxLength: string | null };
type Solution = { order: number[] };

const maxPoints = 512;
const maxCoord = 1n << 40n;

export function legLength(ax: bigint, ay: bigint, bx: bigint, by: bigint): bigint {
  const dx = ax - bx;
  const dy = ay - by;
  return isqrt(dx * dx + dy * dy);
}

export function tourLength(points: Array<[bigint, bigint]>, order: number[]): bigint {
  let total = 0n;
  for (let index = 0; index < order.length; index += 1) {
    const a = points[order[index]!]!;
    const b = points[order[(index + 1) % order.length]!]!;
    total += legLength(a[0], a[1], b[0], b[1]);
  }
  return total;
}

function asPoints(params: Params): Array<[bigint, bigint]> {
  return params.points.map(([x, y]) => [BigInt(x), BigInt(y)]);
}

export const tour: OnchainVerifier<Params, Solution> = {
  id: "tour",
  runtime: "onchain",
  checker: "tour",
  family: "find-prove",
  title: "Shortest route",
  tagline: "Visit every point, shortest loop wins",
  description:
    "A travelling-salesman instance: delivery stops, drill holes, warehouse picks. Nobody needs to know the optimum. The contract adds up the legs of a proposed loop, so the shortest one by the deadline is paid, or the first under your target.",
  modes: ["best", "first"],
  scoreLabel: "route length",
  fields: [
    { key: "points", label: "Points", kind: "textarea", rows: 8, help: "One point per line as x y (integers).", placeholder: "0 0\n10 0\n10 10\n0 10" },
    { key: "maxLength", label: "Longest route you will pay for", kind: "bigint", optional: true, help: "Leave empty to pay the shortest route by the deadline." },
  ],
  submission: { format: '{ "order": [point indexes] }', example: '{ "order": [0, 1, 2, 3] }' },
  presets: [
    {
      id: "random-24",
      title: "24 random stops",
      note: "A fresh random instance on a 1000 × 1000 grid",
      params: () => ({
        points: Array.from({ length: 24 }, () => `${Math.floor(Math.random() * 1000)} ${Math.floor(Math.random() * 1000)}`).join("\n"),
        maxLength: "",
      }),
    },
  ],
  parseParams(raw) {
    const shape = z.object({ points: z.union([z.string(), z.array(z.tuple([z.coerce.string(), z.coerce.string()]))]), maxLength: z.union([z.string(), z.number(), z.null()]).optional() });
    const parsed = fromZod(shape.safeParse(raw));
    if (!parsed.ok) return parsed;
    const rows = typeof parsed.value.points === "string" ? integerRows(parsed.value.points) : parsed.value.points.map((pair) => pair.map((part) => (/^-?\d+$/.test(part) ? BigInt(part) : null)));
    if (!rows || rows.some((row) => row.length !== 2 || row.some((part) => part == null))) return fail("points", "Write each point as two integers: x y");
    if (rows.length < 3 || rows.length > maxPoints) return fail("points", `Give between 3 and ${maxPoints} points`);
    const points = rows.map((row) => [row[0]!.toString(), row[1]!.toString()] as [string, string]);
    if (points.some(([x, y]) => BigInt(x) > maxCoord || BigInt(x) < -maxCoord || BigInt(y) > maxCoord || BigInt(y) < -maxCoord)) {
      return fail("points", "Keep coordinates within ±2^40");
    }
    const rawMax = parsed.value.maxLength == null ? "" : String(parsed.value.maxLength).trim();
    if (rawMax && !/^\d+$/.test(rawMax)) return fail("maxLength", "Enter a whole number");
    return { ok: true, value: { points, maxLength: rawMax ? BigInt(rawMax).toString() : null } };
  },
  summarize: (params) => [
    `${params.points.length} points`,
    params.maxLength ? `Pay a loop of length ≤ ${params.maxLength}.` : "Pay the shortest loop.",
    "Each leg is ⌊√(dx² + dy²)⌋.",
  ],
  encodeSpec: (params) =>
    encodeAbiParameters(
      [{ type: "int256[]" }, { type: "int256[]" }, { type: "uint256" }],
      [params.points.map((point) => BigInt(point[0])), params.points.map((point) => BigInt(point[1])), params.maxLength ? BigInt(params.maxLength) : maxUint256],
    ),
  parseSolution: (raw) => fromZod(z.object({ order: z.array(z.number().int().min(0)).max(maxPoints) }).safeParse(raw)),
  encodeProof: (solution) => encodeAbiParameters([{ type: "uint256[]" }], [solution.order.map(BigInt)]),
  check(params, solution) {
    const n = params.points.length;
    if (solution.order.length !== n) return { ok: false, reason: `Visit all ${n} points.` };
    const seen = new Set<number>();
    for (const city of solution.order) {
      if (city >= n || seen.has(city)) return { ok: false, reason: "Visit each point exactly once." };
      seen.add(city);
    }
    const length = tourLength(asPoints(params), solution.order);
    if (params.maxLength && length > BigInt(params.maxLength)) return { ok: false, reason: `The route is ${length}, above ${params.maxLength}.` };
    return { ok: true, score: length };
  },
};

export function pointsOf(params: Params): Array<[bigint, bigint]> {
  return asPoints(params);
}
