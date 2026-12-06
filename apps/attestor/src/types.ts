import type { CheckResult } from "@dito/verifiers";
import type { Hex } from "viem";

/** One piece of pending work, as GET /api/attestors/:address/work returns it. */
export type WorkItem = {
  submissionId: string;
  bountyId: string;
  bountyKey: Hex;
  spec: Hex;
  escrow: Hex | null;
  chainMode: "memory" | "live";
  verifierId: string;
  module: string;
  moduleHash: Hex;
  paramsHash: Hex;
  params: unknown;
  data: unknown;
  agentAddress: Hex;
  payee: Hex;
  submissionHash: Hex;
  submittedAt: string;
  bountyCreatedAt: string;
  deadline: string;
  network: "sepolia" | "hedera-testnet";
  chainId: number;
  attestorSet: Hex;
};

export type Abstain = { abstain: string };
export type Judgement = CheckResult | Abstain;

export type ModuleContext = {
  /** Downloads a corpus file and checks its hash. */
  blob(sha256: string): Promise<Uint8Array>;
  /** Downloads a community verifier's WASM. */
  wasm(verifierId: string): Promise<Uint8Array>;
  rpcUrl(network: "sepolia" | "hedera-testnet"): string;
  leanBin: string;
};

export type Module = (item: WorkItem, context: ModuleContext) => Promise<Judgement>;
