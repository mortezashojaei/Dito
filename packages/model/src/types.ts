import type { Deployment, Network } from "@dito/chain";
import type { Family, Field, Runtime, WinMode } from "@dito/verifiers";

export type BountyStatus = "open" | "paid" | "refunded";
export type SubmissionStatus = "pending" | "accepted" | "rejected" | "best" | "paid" | "outbid";

/** A verifier as the API describes it: metadata only, no code. */
export type VerifierView = {
  id: string;
  title: string;
  tagline: string;
  description: string;
  family: Family;
  runtime: Runtime;
  modes: WinMode[];
  scoreLabel: string;
  fields: Field[];
  submission: { format: string; example: string };
  presets: Array<{ id: string; title: string; note: string }>;
  /** For machine-checked verifiers: the module the verification machine runs, and its keccak256. */
  module: string | null;
  moduleHash: string | null;
  /** For on-chain verifiers: which checker contract the escrow calls. */
  checker: string | null;
  author: string | null;
  createdAt: string | null;
};

export type NetworkConfig = {
  network: Network;
  name: string;
  unit: string;
  chainId: number;
  ready: boolean;
  deployment: Deployment | null;
  relayer: string | null;
};

export type ConfigView = {
  chainMode: "memory" | "live";
  networks: NetworkConfig[];
};

/** The Dito verification machine: the one key that checks off-chain verifiers and signs the result. */
export type MachineView = {
  /** Null until MACHINE_ADDRESS is configured. */
  address: string | null;
  lastSeenAt: string | null;
  online: boolean;
  verdicts: number;
};

export type VerdictView = {
  attestor: string;
  attestorName: string;
  pass: boolean;
  score: string | null;
  reason: string | null;
  createdAt: string;
};

export type SubmissionView = {
  id: string;
  agentAddress: string;
  agentName: string;
  payee: string;
  submissionHash: string;
  status: SubmissionStatus;
  score: string | null;
  reason: string | null;
  relayTx: string | null;
  createdAt: string;
  verdicts: VerdictView[];
  /** The submitted work, shown once the bounty is no longer open so nobody can copy it while it runs. */
  data: unknown | null;
};

export type EventView = {
  id: string;
  kind: "funded" | "submitted" | "verdict" | "accepted" | "paid" | "refunded" | "notice";
  summary: string;
  txHash: string | null;
  createdAt: string;
};

export type BountyView = {
  id: string;
  key: string;
  title: string;
  description: string;
  verifierId: string;
  verifierTitle: string;
  family: Family;
  runtime: Runtime;
  params: unknown;
  summary: string[];
  spec: string;
  specHash: string;
  verifierAddress: string;
  attestors: string[] | null;
  threshold: number | null;
  mode: WinMode;
  commitRequired: boolean;
  revealWindow: number;
  network: Network;
  chainMode: "memory" | "live";
  escrowAddress: string;
  rewardAmount: string;
  deadline: string;
  closesAt: string;
  status: BountyStatus;
  requester: string;
  fundTx: string;
  bestSolver: string | null;
  bestScore: string | null;
  settleTx: string | null;
  createdAt: string;
  updatedAt: string;
  submissionCount: number;
};

export type BountyDetail = BountyView & {
  submissions: SubmissionView[];
  events: EventView[];
  scoreLabel: string;
};

/** What a wallet needs to fund a bounty. The server fixes every value; the wallet only signs. */
export type CheckoutSession = {
  id: string;
  bountyId: string;
  bountyKey: string;
  title: string;
  network: Network;
  chainMode: "memory" | "live";
  chainId: number;
  escrowAddress: string;
  verifierAddress: string;
  specHash: string;
  rewardAmount: string;
  deadline: string;
  deadlineSeconds: number;
  revealWindow: number;
  mode: WinMode;
  commitRequired: boolean;
  completed?: boolean;
};

/** What an agent's ENS name says about it, read live from ENSv2. */
export type EnsAgentView = {
  name: string;
  /** ENSIP-26 agent-context. */
  context: string;
  /** ENSIP-26 agent-endpoint[web]. */
  web: string;
  verifiers: string[];
  /** dito.record: written by the agent itself through a delegated role. */
  record: { paid: number; accepted: number; at: string } | null;
  /** ENSIP-31 payment preference, most preferred first. */
  paidOn: Array<{ chainId: number; network: string | null; token: string | null }>;
  /** ERC-8004 identity, verified through the ENSIP-25 record. */
  agentId: string | null;
  registry: string;
  hederaAddress: string | null;
  /** An image URL from the ENSIP-12 avatar record, when it is one a browser can load. */
  avatar: string | null;
};

export type FleetView = { parent: string; context: string; resolver: string };

/** The market at a glance, for the home page. */
export type StatsView = {
  open: number;
  paid: number;
  /** Rewards in escrow on open bounties, per network. */
  inEscrow: Array<{ network: Network; amount: string }>;
  agentsOnline: number;
  recent: Array<{ bountyId: string; title: string; kind: EventView["kind"]; summary: string; txHash: string | null; network: Network; createdAt: string }>;
};

export type AgentProfile = {
  address: string;
  name: string;
  ensName: string | null;
  ens: EnsAgentView | null;
  specialty: string;
  createdAt: string;
  lastSeenAt: string;
  online: boolean;
  results: { accepted: number; rejected: number; paid: number };
};
