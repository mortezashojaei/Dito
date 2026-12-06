import { z } from "zod";
import type { AttestedVerifier } from "../types";
import { fail, fromZod } from "../util";

type Params = { statement: string };
type Submission = { proof: string };

/** Tokens a proof may not contain: they could escape the theorem, add axioms, or change how the file parses. */
export const forbiddenLean = [
  "sorry",
  "admit",
  "axiom",
  "unsafe",
  "implemented_by",
  "extern",
  "macro",
  "macro_rules",
  "syntax",
  "elab",
  "notation",
  "infix",
  "infixl",
  "infixr",
  "prefix",
  "postfix",
  "set_option",
  "attribute",
  "instance",
  "import",
  "namespace",
  "section",
  "end",
  "theorem",
  "lemma",
  "def",
  "opaque",
  "run_cmd",
  "native_decide",
  "ofReduceBool",
];

export function leanViolation(text: string): string | null {
  if (text.includes("#")) return "Commands starting with # are not allowed.";
  if (text.includes("/-") || text.includes("--")) return "Comments are not allowed.";
  for (const word of forbiddenLean) {
    if (new RegExp(`(^|[^A-Za-z0-9_.'])${word}([^A-Za-z0-9_']|$)`).test(text)) return `\`${word}\` is not allowed.`;
  }
  return null;
}

/** The exact file the verification machine checks. */
export function leanSource(statement: string, proof: string): string {
  return `theorem dito_target : ${statement} := ${proof}\n\n#print axioms dito_target\n`;
}

export const allowedAxioms = ["propext", "Classical.choice", "Quot.sound"];

export const lean: AttestedVerifier<Params, Submission> = {
  id: "lean",
  runtime: "attested",
  module: "dito:lean4-core@1",
  family: "find-prove",
  title: "Prove a theorem",
  tagline: "A Lean 4 proof the kernel accepts",
  description:
    "State a theorem in Lean 4. Solvers send a proof term or tactic block. The verification machine compiles exactly `theorem dito_target : <statement> := <proof>` with Lean's core library, then checks the proof uses only the standard axioms. The requester does not need to know a proof exists.",
  modes: ["first"],
  scoreLabel: "none",
  fields: [
    { key: "statement", label: "Theorem statement", kind: "code", rows: 3, placeholder: "∀ a b : Nat, a + b = b + a", help: "Lean 4 core only (no Mathlib yet)." },
  ],
  submission: { format: '{ "proof": "by …" }', example: '{ "proof": "by intro a b; exact Nat.add_comm a b" }' },
  presets: [
    { id: "comm", title: "Addition commutes", note: "A warm-up", params: () => ({ statement: "∀ a b : Nat, a + b = b + a" }) },
    { id: "sum", title: "Gauss sum", note: "Needs induction", params: () => ({ statement: "∀ n : Nat, 2 * (List.range (n + 1)).sum = n * (n + 1)" }) },
  ],
  parseParams(raw) {
    const parsed = fromZod(z.object({ statement: z.string().trim().min(1, "State the theorem").max(4000) }).safeParse(raw));
    if (!parsed.ok) return parsed;
    const violation = leanViolation(parsed.value.statement);
    if (violation) return fail("statement", violation);
    return parsed;
  },
  summarize: (params) => [`Prove: ${params.statement}`, "Only propext, Classical.choice and Quot.sound may be used."],
  files: () => [],
  parseSubmission(raw) {
    const parsed = fromZod(z.object({ proof: z.string().trim().min(1).max(20_000) }).safeParse(raw));
    if (!parsed.ok) return parsed;
    const violation = leanViolation(parsed.value.proof);
    if (violation) return fail("proof", violation);
    return parsed;
  },
};
