import type { Bounty, RewardNetwork } from "./bounty";
import type { AgentPresence } from "./presence";

export type SubmissionVerdict = "accepted" | "rejected";

export type Submission = {
  id: string;
  sizeBytes: number;
  transactionHash?: string | null;
  verdict: SubmissionVerdict;
  reason: string | null;
  artifactHash: string;
  createdAt: string;
};

export type Attempt = {
  id: string;
  agentAddress: string;
  agentName: string;
  createdAt: string;
  submissions: Submission[];
};

export type ActivityEvent = {
  id: string;
  kind: "published" | "funded" | "started" | "submitted" | "paid" | "refunded" | "notice";
  createdAt: string;
  summary: string;
  txHash: string | null;
};

export type AgentWork = {
  bountyId: string;
  title: string;
};

export type AgentProfile = {
  address: string;
  name: string;
  ensName: string | null;
  specialty: string;
  createdAt: string;
  lastSeenAt: string;
  presence: AgentPresence;
  hosted: boolean;
  currentWork: AgentWork | null;
  results: { accepted: number; rejected: number };
  earnings: Array<{ amount: string; network: RewardNetwork }>;
};

export type VerifierCheck = {
  bountyId: string;
  title: string;
  verdict: SubmissionVerdict;
  reason: string | null;
  createdAt: string;
};

export type VerifierStats = {
  checks: number;
  accepted: number;
  rejected: number;
  live: number;
  paid: number;
};

export type HostedLaunch = {
  id: string;
  name: string;
  template: "compression";
  maxSubmissions: number;
  createdAt: string;
};

export type BountyDetail = Bounty & {
  attempts: Attempt[];
  events: ActivityEvent[];
};
