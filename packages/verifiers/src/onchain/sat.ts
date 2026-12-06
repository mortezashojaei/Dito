import { encodeAbiParameters, toHex } from "viem";
import { z } from "zod";
import type { OnchainVerifier } from "../types";
import { fail, fromZod } from "../util";

type Params = { numVars: number; clauses: number[][]; maxUnsatisfied: number };
type Solution = { assignment: boolean[] };

/** Reads DIMACS CNF ("p cnf <vars> <clauses>" then 0-terminated clauses). */
export function parseDimacs(text: string): { numVars: number; clauses: number[][] } | null {
  let numVars = 0;
  const clauses: number[][] = [];
  let current: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean || clean.startsWith("c") || clean.startsWith("%")) continue;
    if (clean.startsWith("p")) {
      const match = /^p\s+cnf\s+(\d+)\s+(\d+)/.exec(clean);
      if (!match) return null;
      numVars = Number(match[1]);
      continue;
    }
    for (const token of clean.split(/\s+/)) {
      if (!/^-?\d+$/.test(token)) return null;
      const literal = Number(token);
      if (literal === 0) {
        if (current.length) clauses.push(current);
        current = [];
      } else {
        current.push(literal);
      }
    }
  }
  if (current.length) clauses.push(current);
  if (!numVars) numVars = Math.max(0, ...clauses.flat().map(Math.abs));
  return { numVars, clauses };
}

export function unsatisfiedClauses(params: { clauses: number[][] }, assignment: boolean[]): number {
  let count = 0;
  for (const clause of params.clauses) {
    if (!clause.some((literal) => assignment[Math.abs(literal) - 1] === literal > 0)) count += 1;
  }
  return count;
}

function packAssignment(assignment: boolean[]): Uint8Array {
  const bytes = new Uint8Array(Math.ceil(assignment.length / 8));
  assignment.forEach((value, index) => {
    if (value) bytes[index >> 3]! |= 1 << (index & 7);
  });
  return bytes;
}

export const sat: OnchainVerifier<Params, Solution> = {
  id: "sat",
  runtime: "onchain",
  checker: "sat",
  family: "find-prove",
  title: "Satisfy a formula",
  tagline: "SAT, or Max-SAT with a score",
  description:
    "Scheduling, configuration and hardware checks all reduce to SAT. Post the CNF; the contract checks the assignment clause by clause. Allow some unsatisfied clauses to run it as Max-SAT, where fewest unsatisfied wins.",
  modes: ["first", "best"],
  scoreLabel: "unsatisfied clauses",
  fields: [
    { key: "cnf", label: "Formula (DIMACS CNF)", kind: "code", rows: 10, placeholder: "p cnf 3 3\n1 2 0\n-1 3 0\n-2 -3 0" },
    { key: "maxUnsatisfied", label: "Unsatisfied clauses allowed", kind: "integer", min: 0, help: "0 asks for a full solution." },
  ],
  submission: { format: '{ "assignment": [true, false, …] } (variable 1 first)', example: '{ "assignment": [true, false, true] }' },
  presets: [
    {
      id: "small",
      title: "A small puzzle",
      note: "Three variables, four clauses",
      params: () => ({ cnf: "p cnf 3 4\n1 2 0\n-1 3 0\n-2 -3 0\n1 -3 0", maxUnsatisfied: 0 }),
    },
  ],
  parseParams(raw) {
    const parsed = fromZod(
      z
        .object({
          cnf: z.string().optional(),
          numVars: z.number().int().optional(),
          clauses: z.array(z.array(z.number().int())).optional(),
          maxUnsatisfied: z.coerce.number().int().min(0).default(0),
        })
        .safeParse(raw),
    );
    if (!parsed.ok) return parsed;
    const formula = parsed.value.cnf != null ? parseDimacs(parsed.value.cnf) : parsed.value.clauses ? { numVars: parsed.value.numVars ?? 0, clauses: parsed.value.clauses } : null;
    if (!formula) return fail("cnf", "Write the formula in DIMACS CNF");
    if (formula.clauses.length === 0) return fail("cnf", "Add at least one clause");
    if (formula.numVars > 4096 || formula.clauses.length > 4096) return fail("cnf", "Keep it under 4096 variables and clauses");
    if (formula.clauses.flat().some((literal) => Math.abs(literal) > formula.numVars)) return fail("cnf", "A literal names a variable above the header count");
    return { ok: true, value: { numVars: formula.numVars, clauses: formula.clauses, maxUnsatisfied: parsed.value.maxUnsatisfied } };
  },
  summarize: (params) => [
    `${params.numVars} variables, ${params.clauses.length} clauses`,
    params.maxUnsatisfied === 0 ? "Every clause must be satisfied." : `At most ${params.maxUnsatisfied} clauses may stay unsatisfied.`,
  ],
  encodeSpec: (params) =>
    encodeAbiParameters(
      [{ type: "uint256" }, { type: "int256[]" }, { type: "uint256" }],
      [BigInt(params.numVars), params.clauses.flatMap((clause) => [...clause.map(BigInt), 0n]), BigInt(params.maxUnsatisfied)],
    ),
  parseSolution(raw) {
    const parsed = fromZod(z.object({ assignment: z.array(z.union([z.boolean(), z.literal(0), z.literal(1)])).max(4096) }).safeParse(raw));
    return parsed.ok ? { ok: true, value: { assignment: parsed.value.assignment.map((value) => value === true || value === 1) } } : parsed;
  },
  encodeProof: (solution) => encodeAbiParameters([{ type: "bytes" }], [toHex(packAssignment(solution.assignment))]),
  check(params, solution) {
    if (solution.assignment.length < params.numVars) return { ok: false, reason: `Assign all ${params.numVars} variables.` };
    const unsatisfied = unsatisfiedClauses(params, solution.assignment);
    if (unsatisfied > params.maxUnsatisfied) return { ok: false, reason: `${unsatisfied} clauses are unsatisfied.` };
    return { ok: true, score: BigInt(unsatisfied) };
  },
};
