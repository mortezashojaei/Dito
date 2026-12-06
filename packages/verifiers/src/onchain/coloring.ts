import { encodeAbiParameters, toHex } from "viem";
import { z } from "zod";
import type { OnchainVerifier } from "../types";
import { fail, fromZod, integerRows } from "../util";

type Params = { nodes: number; edges: Array<[number, number]>; maxColors: number };
type Solution = { colors: number[] };

export const coloring: OnchainVerifier<Params, Solution> = {
  id: "coloring",
  runtime: "onchain",
  checker: "coloring",
  family: "find-prove",
  title: "Colour a graph",
  tagline: "No edge joins two nodes of one colour",
  description:
    "Exam timetables, radio frequencies, register allocation: conflicts are edges, slots are colours. The contract checks every edge. Fewest colours wins in best-score mode.",
  modes: ["best", "first"],
  scoreLabel: "colours used",
  fields: [
    { key: "nodes", label: "Number of nodes", kind: "integer", min: 2, max: 1024 },
    { key: "edges", label: "Edges", kind: "textarea", rows: 8, help: "One edge per line as u v (nodes are numbered from 0).", placeholder: "0 1\n1 2\n2 0" },
    { key: "maxColors", label: "Most colours you will pay for", kind: "integer", min: 1, max: 256 },
  ],
  submission: { format: '{ "colors": [colour per node] }', example: '{ "colors": [0, 1, 2] }' },
  presets: [
    {
      id: "petersen",
      title: "Petersen graph",
      note: "10 nodes, needs 3 colours",
      params: () => ({
        nodes: 10,
        edges: "0 1\n1 2\n2 3\n3 4\n4 0\n0 5\n1 6\n2 7\n3 8\n4 9\n5 7\n7 9\n9 6\n6 8\n8 5",
        maxColors: 3,
      }),
    },
  ],
  parseParams(raw) {
    const parsed = fromZod(
      z
        .object({
          nodes: z.coerce.number().int().min(2, "At least 2 nodes").max(1024, "At most 1024 nodes"),
          edges: z.union([z.string(), z.array(z.tuple([z.number().int(), z.number().int()]))]),
          maxColors: z.coerce.number().int().min(1).max(256),
        })
        .safeParse(raw),
    );
    if (!parsed.ok) return parsed;
    const rows = typeof parsed.value.edges === "string" ? integerRows(parsed.value.edges) : parsed.value.edges.map((edge) => edge.map(BigInt));
    if (!rows || rows.some((row) => row.length !== 2)) return fail("edges", "Write each edge as two node numbers: u v");
    const edges = rows.map((row) => [Number(row[0]), Number(row[1])] as [number, number]);
    if (edges.length === 0 || edges.length > 8192) return fail("edges", "Give between 1 and 8192 edges");
    if (edges.some(([u, v]) => u < 0 || v < 0 || u >= parsed.value.nodes || v >= parsed.value.nodes || u === v)) {
      return fail("edges", "Edges must join two different existing nodes");
    }
    return { ok: true, value: { nodes: parsed.value.nodes, edges, maxColors: parsed.value.maxColors } };
  },
  summarize: (params) => [`${params.nodes} nodes, ${params.edges.length} edges`, `Use at most ${params.maxColors} colours.`],
  encodeSpec: (params) =>
    encodeAbiParameters(
      [{ type: "uint256" }, { type: "uint256[]" }, { type: "uint256" }],
      [BigInt(params.nodes), params.edges.flatMap(([u, v]) => [BigInt(u), BigInt(v)]), BigInt(params.maxColors)],
    ),
  parseSolution: (raw) => fromZod(z.object({ colors: z.array(z.number().int().min(0).max(255)).max(1024) }).safeParse(raw)),
  encodeProof: (solution) => encodeAbiParameters([{ type: "bytes" }], [toHex(Uint8Array.from(solution.colors))]),
  check(params, solution) {
    if (solution.colors.length !== params.nodes) return { ok: false, reason: `Colour all ${params.nodes} nodes.` };
    for (const [u, v] of params.edges) {
      if (solution.colors[u] === solution.colors[v]) return { ok: false, reason: `Nodes ${u} and ${v} share a colour.` };
    }
    const used = new Set(solution.colors).size;
    if (used > params.maxColors) return { ok: false, reason: `${used} colours used, above ${params.maxColors}.` };
    return { ok: true, score: BigInt(used) };
  },
};
