import { z } from "zod";

export const rewardNetworks = ["sepolia", "hedera-testnet"] as const;
export const bountyVerifiers = ["compression"] as const;

export type RewardNetwork = (typeof rewardNetworks)[number];
export type BountyVerifier = (typeof bountyVerifiers)[number];
export const bountyStatuses = ["draft", "published", "funded", "paid", "refunded"] as const;
export type BountyStatus = (typeof bountyStatuses)[number];
export const maxFileBytes = 65_536;
export const maxBountyJsonChars = 120_000;

export const rewardNetworkInfo: Record<RewardNetwork, { name: string; unit: string }> = {
  sepolia: { name: "Ethereum Sepolia", unit: "testnet ETH" },
  "hedera-testnet": { name: "Hedera testnet", unit: "testnet HBAR" },
};

export const bountyVerifierInfo: Record<BountyVerifier, { label: string; asks: string; check: string }> = {
  compression: {
    label: "Compression",
    asks: "Upload the file to compress, and set the largest gzip size you will pay for.",
    check: "Gunzip the submission. The bytes must match the uploaded file, and the gzip file must be at or under the target size.",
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

const offerShape = {
  title: z.string().trim().min(1, "Add a title").max(120, "Keep the title under 120 characters"),
  rewardAmount: z.string().trim().regex(rewardAmountPattern, "Enter a reward amount such as 0.05"),
  rewardNetwork: z.enum(rewardNetworks, { message: "Choose a network" }),
  verifier: z.enum(bountyVerifiers, { message: "Choose a verifier" }),
  fileName: z
    .string()
    .trim()
    .min(1, "Choose a file")
    .max(180, "Use a shorter file name")
    .refine((name) => !name.includes("/") && !name.includes("\\"), "Use the file name, not a folder"),
  targetBytes: z
    .number({ invalid_type_error: "Enter a target size in bytes" })
    .int("Enter a whole number of bytes")
    .positive("Enter a target size above zero")
    .max(1_000_000, "Keep the target under 1000000 bytes"),
  deadline: z.string().trim().min(1, "Choose a deadline").max(40, "Enter a valid deadline"),
};

const fileBase64 = z.string().trim().min(1, "Choose a file");

export const createBountySchema = z
  .object({ ...offerShape, fileBase64 })
  .superRefine((value, ctx) => {
    refineOffer(value, ctx);
    refineFile(value.fileBase64, ctx);
  });

export const updateBountySchema = z
  .object({ ...offerShape, fileBase64: fileBase64.optional() })
  .superRefine((value, ctx) => {
    refineOffer(value, ctx);
    if (value.fileBase64) refineFile(value.fileBase64, ctx);
  });

export const bountyDraftInputSchema = createBountySchema;

function refineOffer(value: { rewardAmount: string; deadline: string }, ctx: z.RefinementCtx) {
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
}

function refineFile(value: string, ctx: z.RefinementCtx) {
  const bytes = fileByteLength(value);
  if (bytes == null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["fileBase64"], message: "Choose a file" });
    return;
  }
  if (bytes === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["fileBase64"], message: "That file is empty" });
    return;
  }
  if (bytes > maxFileBytes) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["fileBase64"],
      message: `Keep the file under ${maxFileBytes} bytes`,
    });
  }
}

function fileByteLength(value: string): number | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  try {
    return atob(value).length;
  } catch {
    return null;
  }
}

export type BountyDraftInput = z.infer<typeof createBountySchema>;
export type BountyUpdateInput = z.infer<typeof updateBountySchema>;

export type CompressionTask = {
  fileName: string;
  byteLength: number;
  targetBytes: number;
};

export type Bounty = {
  id: string;
  title: string;
  rewardAmount: string;
  rewardNetwork: RewardNetwork;
  deadline: string;
  verifier: BountyVerifier;
  task: CompressionTask | null;
  status: BountyStatus;
  createdAt: string;
  updatedAt: string;
  verifierAddress: string | null;
  requesterAddress: string | null;
  fundTx: string | null;
  claimTx: string | null;
  refundTx: string | null;
};

export const bountyStatusInfo: Record<BountyStatus, { label: string; note: string }> = {
  draft: { label: "Unfunded draft", note: "Nothing has been published or paid." },
  published: { label: "Published", note: "The file and target size are fixed. The reward is not in escrow yet." },
  funded: { label: "Funded", note: "The reward is in escrow. The first valid solution is paid." },
  paid: { label: "Reward paid", note: "One solver was paid. The escrow will not pay again." },
  refunded: {
    label: "Refunded",
    note: "The deadline passed before a solution was paid, and the reward went back to the requester.",
  },
};

export const compressionVerifier = {
  name: bountyVerifierInfo.compression.label,
  details: bountyVerifierInfo.compression.check,
};

export function compressionTrust(address: string | null): string {
  if (!address) {
    return "A coded gzip check is meant to decide this bounty. No signing key is configured, so it cannot approve a payout yet.";
  }
  return `The gzip check signs approvals as ${address}. Escrow pays the solver named in that signature and will not pay twice. The signer does not hold the reward. This check is only as trustworthy as the Dito service running it.`;
}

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
