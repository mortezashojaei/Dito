import type { CheckerName, Deployment, Network } from "@dito/chain";
import type { Hex } from "viem";

export type Runtime = "onchain" | "attested";
export type Family = "find-prove" | "reproduce" | "outcome" | "code" | "custom";
export type WinMode = "first" | "best";

export type FieldKind =
  | "text"
  | "textarea"
  | "code"
  | "integer"
  | "bigint"
  | "address"
  | "hex"
  | "select"
  | "multiselect"
  | "file"
  | "files";

/** Describes one requester setting. The web form is generated from these. */
export type Field = {
  key: string;
  label: string;
  kind: FieldKind;
  help?: string;
  placeholder?: string;
  optional?: boolean;
  options?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
  rows?: number;
};

export type FileRef = { name: string; sha256: string; size: number };

export type CheckResult = { ok: true; score: bigint; note?: string } | { ok: false; reason: string };
export type Parsed<T> = { ok: true; value: T } | { ok: false; errors: Record<string, string> };

export type PresetContext = { network: Network | "memory"; deployment: Deployment | null; requester: string | null };
export type Preset = { id: string; title: string; note: string; params: (context: PresetContext) => Record<string, unknown> };

type Base<P> = {
  id: string;
  title: string;
  tagline: string;
  description: string;
  family: Family;
  modes: WinMode[];
  /** What the score measures. Lower always wins. */
  scoreLabel: string;
  fields: Field[];
  submission: { format: string; example: string };
  parseParams(raw: unknown): Parsed<P>;
  summarize(params: P): string[];
  presets?: Preset[];
};

/** Checked by a contract the escrow calls directly. No signer, no operator. */
export type OnchainVerifier<P = any, S = any> = Base<P> & {
  runtime: "onchain";
  checker: CheckerName;
  encodeSpec(params: P): Hex;
  parseSolution(raw: unknown): Parsed<S>;
  encodeProof(solution: S): Hex;
  /** Mirrors the checker contract exactly, for previews, local mode and solvers. */
  check(params: P, solution: S): CheckResult;
};

/** Checked off chain by the Dito verification machine, which signs the verdict. */
export type AttestedVerifier<P = any, S = any> = Base<P> & {
  runtime: "attested";
  /** Names the code the verification machine must run. Its keccak256 is committed in the spec. */
  module: string;
  parseSubmission(raw: unknown): Parsed<S>;
  /** Files the params reference, which the verification machine downloads. */
  files(params: P): FileRef[];
};

export type VerifierDefinition = OnchainVerifier | AttestedVerifier;
