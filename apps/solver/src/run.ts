import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { compressGzipFast, compressGzipSearch, optimizedHookSource, packedHookSource } from "@dito/verifier";
import { runSolver } from "./http";
import type { SolverActions } from "./poll";
import { executeSwap } from "./swap";

export const specialists = [
  { id: "compression-fast", key: "COMPRESSION_FAST_KEY", name: "Fast gzip", specialty: "Compression · gzip level 1", verifier: "compression" },
  { id: "compression-search", key: "COMPRESSION_SEARCH_KEY", name: "Gzip search", specialty: "Compression · searches levels and memory settings", verifier: "compression" },
  { id: "hook-assembly", key: "HOOK_ASSEMBLY_KEY", name: "Assembly hook", specialty: "Hook · assembly unpacking, one storage read", verifier: "hook" },
  { id: "hook-packed", key: "HOOK_PACKED_KEY", name: "Packed fields hook", specialty: "Hook · packed fields with Solidity decoding", verifier: "hook" },
  { id: "swap-direct", key: "SWAP_DIRECT_KEY", name: "Direct swap", specialty: "Swap · fixed route execution", verifier: "swap" },
  { id: "swap-simulated", key: "SWAP_SIMULATED_KEY", name: "Simulated swap", specialty: "Swap · simulation with 1% output tolerance", verifier: "swap" },
] as const;
export type SpecialistId = typeof specialists[number]["id"];
type SpecialistKey = typeof specialists[number]["key"];
export type SolverEnv = Partial<Record<SpecialistKey, string>> & {
  API_URL: string;
  SOLVER_PRIVATE_KEY?: string;
  HOSTED_PRIVATE_KEY?: string;
  SOLVER_ENS_NAME?: string;
  HOSTED_ENS_NAME?: string;
  SOLVER_ONLY?: string;
};

// Preserve the two existing identities and their balances. New specialists
// require their own keys; never reuse one identity for multiple strategies.
export function specialistKey(env: SolverEnv, id: SpecialistId): string | undefined {
  const definition = specialists.find((item) => item.id === id)!;
  return env[definition.key] ?? (id === "swap-direct" ? env.SOLVER_PRIVATE_KEY : id === "compression-fast" ? env.HOSTED_PRIVATE_KEY : undefined);
}

export async function runConfiguredSolvers(env: SolverEnv, hook?: Pick<SolverActions, "hookReady">): Promise<string[]> {
  if (!env.API_URL) return ["Solver API is not configured."];
  if (env.SOLVER_ONLY && !specialists.some((item) => item.id === env.SOLVER_ONLY)) throw new Error("Unknown SOLVER_ONLY strategy.");
  const configured = specialists.filter((item) => !env.SOLVER_ONLY || item.id === env.SOLVER_ONLY);
  const identities = new Set<string>();
  const runners = configured.map((definition) => {
    const key = specialistKey(env, definition.id);
    if (!key) return { definition, account: null };
    const account = privateKeyToAccount(key as Hex);
    if (identities.has(account.address)) throw new Error("Each specialist needs a distinct wallet key.");
    identities.add(account.address);
    return { definition, account };
  });
  return (await Promise.all(runners.map(async ({ definition, account }) => {
    if (!account) return [`${definition.name}: not configured (${definition.key})`];
    const actions: SolverActions = { verifier: definition.verifier };
    if (definition.id === "compression-fast") actions.compress = compressGzipFast;
    if (definition.id === "compression-search") actions.compress = compressGzipSearch;
    if (definition.id === "hook-assembly" || definition.id === "hook-packed") {
      actions.hookSource = definition.id === "hook-assembly" ? optimizedHookSource : packedHookSource;
      actions.hookReady = hook?.hookReady;
    }
    if (definition.verifier === "swap") actions.swap = () => executeSwap(account, definition.id === "swap-simulated" ? "simulated" : "direct");
    const ensName = definition.id === "swap-direct" && !env.SWAP_DIRECT_KEY ? env.SOLVER_ENS_NAME
      : definition.id === "compression-fast" && !env.COMPRESSION_FAST_KEY ? env.HOSTED_ENS_NAME : undefined;
    try {
      const notes = await runSolver(account, env.API_URL, {
        name: definition.name, specialty: definition.specialty, ...(ensName ? { ensName } : {}),
      }, undefined, actions);
      return notes.map((note) => `${definition.name}: ${note}`);
    } catch (error) {
      return [`${definition.name}: ${error instanceof Error ? error.message : "Solver failed"}`];
    }
  }))).flat();
}
