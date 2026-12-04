import { z } from "zod";

export const rewardNetworks = ["sepolia", "hedera-testnet"] as const;
export const verifierKinds = ["deterministic", "agent", "human", "onchain"] as const;

export type RewardNetwork = (typeof rewardNetworks)[number];
export type VerifierKind = (typeof verifierKinds)[number];
export type BountyStatus = "draft";

export const rewardNetworkInfo: Record<RewardNetwork, { name: string; unit: string }> = {
  sepolia: { name: "Ethereum Sepolia", unit: "testnet ETH" },
  "hedera-testnet": { name: "Hedera testnet", unit: "testnet HBAR" },
};

export const verifierKindInfo: Record<VerifierKind, { label: string; trust: string }> = {
  deterministic: {
    label: "Deterministic code",
    trust: "A coded check is meant to decide this bounty. Until that check is deployed with escrow, this is only a description.",
  },
  agent: {
    label: "AI agent",
    trust: "An agent is trusted to approve or reject. The verifier does not hold the reward.",
  },
  human: {
    label: "Human",
    trust: "A person is trusted to approve or reject. The verifier does not hold the reward.",
  },
  onchain: {
    label: "On-chain mechanism",
    trust: "A contract is intended to approve payout. That rule applies only after the bounty is funded.",
  },
};

export const bountyJourney = [
  { id: "published", label: "Published" },
  { id: "funded", label: "Funded" },
  { id: "started", label: "Agent starts" },
  { id: "submitted", label: "Submitted" },
  { id: "verified", label: "Verified" },
  { id: "paid", label: "Paid" },
] as const;

const rewardAmountPattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,18})?$/;

export const bountyDraftInputSchema = z
  .object({
    title: z.string().trim().min(1, "Add a title").max(120, "Keep the title under 120 characters"),
    requirements: z
      .string()
      .trim()
      .min(1, "Describe what has to be done")
      .max(8000, "Keep requirements under 8000 characters"),
    inputs: z
      .string()
      .trim()
      .min(1, "Describe what the solver receives")
      .max(8000, "Keep inputs under 8000 characters"),
    acceptanceCriteria: z
      .string()
      .trim()
      .min(1, "Describe how a solution is accepted")
      .max(8000, "Keep acceptance criteria under 8000 characters"),
    rewardAmount: z.string().trim().regex(rewardAmountPattern, "Enter a reward amount such as 0.05"),
    rewardNetwork: z.enum(rewardNetworks, { message: "Choose a network" }),
    verifier: z.object({
      kind: z.enum(verifierKinds, { message: "Choose a verifier" }),
      name: z.string().trim().min(1, "Name the verifier").max(120, "Keep the verifier name under 120 characters"),
      details: z
        .string()
        .trim()
        .min(1, "Describe how verification works")
        .max(4000, "Keep verifier details under 4000 characters"),
    }),
    deadline: z.string().trim().min(1, "Choose a deadline").max(40, "Enter a valid deadline"),
  })
  .superRefine((value, ctx) => {
    if (rewardAmountPattern.test(value.rewardAmount) && Number(value.rewardAmount) <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["rewardAmount"],
        message: "Enter a reward greater than zero",
      });
    }

    const hasTimezone = /(?:Z|[+-]\d{2}:\d{2})$/.test(value.deadline);
    const timestamp = Date.parse(value.deadline);
    if (!hasTimezone || Number.isNaN(timestamp)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["deadline"],
        message: "Enter a valid deadline",
      });
      return;
    }

    if (timestamp <= Date.now()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["deadline"],
        message: "Choose a deadline in the future",
      });
    }
  });

export type BountyDraftInput = z.infer<typeof bountyDraftInputSchema>;

export type VerifierConfig = BountyDraftInput["verifier"];

export type Bounty = BountyDraftInput & {
  id: string;
  status: BountyStatus;
  createdAt: string;
  updatedAt: string;
};

export function fieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.join(".");
    if (path && !fields[path]) fields[path] = issue.message;
  }
  return fields;
}

export function formatReward(amount: string, network: RewardNetwork): string {
  return `${amount} ${rewardNetworkInfo[network].unit}`;
}
