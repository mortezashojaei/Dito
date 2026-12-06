import { allowedAxioms, lean, leanSource } from "@dito/verifiers";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Module } from "../types";

function run(bin: string, file: string, timeoutMs: number): Promise<{ code: number | null; output: string; missing: boolean }> {
  return new Promise((resolve) => {
    let output = "";
    const child = spawn(bin, [file], { stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ code: null, output, missing: true });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output, missing: false });
    });
  });
}

/** Reads the axioms from `#print axioms dito_target` output. */
export function axiomsUsed(output: string): string[] | null {
  if (/'dito_target' does not depend on any axioms/.test(output)) return [];
  const match = /'dito_target' depends on axioms: \[([^\]]*)\]/.exec(output);
  if (!match) return null;
  return match[1]!.split(",").map((name) => name.trim()).filter(Boolean);
}

export const checkLean: Module = async (item, context) => {
  const params = lean.parseParams(item.params);
  const submission = lean.parseSubmission(item.data);
  if (!params.ok) return { abstain: "The bounty's settings do not parse." };
  if (!submission.ok) return { ok: false, reason: Object.values(submission.errors)[0] ?? "The proof does not parse." };
  const dir = await mkdtemp(join(tmpdir(), "dito-lean-"));
  try {
    const file = join(dir, "Target.lean");
    await writeFile(file, leanSource(params.value.statement, submission.value.proof));
    const result = await run(context.leanBin, file, 120_000);
    if (result.missing) return { abstain: "Lean is not installed on this machine." };
    if (result.code !== 0) return { ok: false, reason: `Lean rejected the proof: ${result.output.replaceAll(file, "Target.lean").trim().split("\n").slice(0, 3).join(" ").slice(0, 300)}` };
    const axioms = axiomsUsed(result.output);
    if (!axioms) return { ok: false, reason: "Could not read which axioms the proof uses." };
    const extra = axioms.filter((name) => !allowedAxioms.includes(name));
    if (extra.length) return { ok: false, reason: `The proof uses non-standard axioms: ${extra.join(", ")}.` };
    return { ok: true, score: 0n, note: `Kernel-checked; axioms: ${axioms.join(", ") || "none"}` };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};
