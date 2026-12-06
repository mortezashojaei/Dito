import { compression } from "./attested/compression";
import { evmChallenge } from "./attested/evm";
import { lean } from "./attested/lean";
import { outcome } from "./attested/outcome";
import { breakIt } from "./onchain/break";
import { coloring } from "./onchain/coloring";
import { factor } from "./onchain/factor";
import { sat } from "./onchain/sat";
import { tour } from "./onchain/tour";
import type { Family, VerifierDefinition } from "./types";

export * from "./types";
export * from "./util";
export { compression, compressionFormats } from "./attested/compression";
export type { CompressionFormat } from "./attested/compression";
export { evmChallenge, hookChallenge, baselineHookGas } from "./attested/evm";
export { lean, leanSource, leanViolation, allowedAxioms, forbiddenLean } from "./attested/lean";
export { outcome, sauceToken } from "./attested/outcome";
export { customVerifier, manifestSchema, parseByFields, wasmAbi } from "./attested/custom";
export type { CustomManifest } from "./attested/custom";
export { breakIt } from "./onchain/break";
export { coloring } from "./onchain/coloring";
export { factor } from "./onchain/factor";
export { sat, parseDimacs, unsatisfiedClauses } from "./onchain/sat";
export { tour, tourLength, legLength, pointsOf } from "./onchain/tour";

/** Every verifier Dito ships. Custom WASM verifiers from the registry join this list at runtime. */
export const builtinVerifiers: VerifierDefinition[] = [tour, sat, coloring, breakIt, factor, lean, compression, outcome, evmChallenge];

export const families: Record<Family, { title: string; line: string }> = {
  "find-prove": { title: "Find & prove", line: "Hard to find, cheap to check. The answer is the proof." },
  reproduce: { title: "Reproduce bytes", line: "Smaller encodings of exactly your data." },
  outcome: { title: "On-chain outcome", line: "Pay for a result on chain, by any route." },
  code: { title: "Code challenge", line: "Code that passes your cases, ranked by cost." },
  custom: { title: "Community verifiers", line: "Published as WASM by anyone; run by the Dito verification machine." },
};

export const trustLevels = {
  onchain: {
    label: "Trustless",
    line: "The escrow calls the checker contract itself. No key, server or person can approve or block a payout.",
  },
  attested: {
    label: "Dito machine",
    line: "The Dito verification machine runs the verifier and signs the verdict. The escrow holds the reward and pays only on that signature.",
  },
} as const;

export function findBuiltin(id: string): VerifierDefinition | null {
  return builtinVerifiers.find((verifier) => verifier.id === id) ?? null;
}
