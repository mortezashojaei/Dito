import type { Bounty } from "./bounty";

export type SubmissionVerdict = "accepted" | "rejected";

export type Submission = {
  id: string;
  sizeBytes: number;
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

export type AgentProfile = {
  address: string;
  name: string;
  specialty: string;
  createdAt: string;
  lastSeenAt: string;
};

export type BountyDetail = Bounty & {
  attempts: Attempt[];
  events: ActivityEvent[];
};
