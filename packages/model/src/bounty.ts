import { networks } from "@dito/chain";
import { z } from "zod";

export const maxBountyJsonChars = 400_000;
export const maxBlobBytes = 262_144;
export const maxRevealWindow = 30 * 24 * 3600;

const rewardAmountPattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,18})?$/;

/** The terms a requester chooses around a verifier's own settings. */
export const checkoutSchema = z
  .object({
    title: z.string().trim().min(1, "Add a title").max(120, "Keep the title under 120 characters"),
    description: z.string().trim().max(4000, "Keep the description under 4000 characters").default(""),
    verifierId: z.string().trim().min(1, "Choose a verifier").max(100),
    params: z.unknown(),
    network: z.enum(networks, { message: "Choose a network" }),
    rewardAmount: z.string().trim().regex(rewardAmountPattern, "Enter a reward amount such as 0.05"),
    deadline: z.string().trim().min(1, "Choose a deadline").max(40),
    mode: z.enum(["first", "best"]),
    revealWindow: z.coerce.number().int().min(0).max(maxRevealWindow).default(3600),
    commitRequired: z.boolean().optional(),
    attestors: z.array(z.string()).max(16).optional(),
    threshold: z.coerce.number().int().min(1).max(16).optional(),
  })
  .superRefine((value, ctx) => {
    if (rewardAmountPattern.test(value.rewardAmount) && Number(value.rewardAmount) <= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["rewardAmount"], message: "Enter a reward greater than zero" });
    }
    const hasTimezone = /(?:Z|[+-]\d{2}:\d{2})$/.test(value.deadline);
    const timestamp = Date.parse(value.deadline);
    if (!hasTimezone || Number.isNaN(timestamp)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["deadline"], message: "Enter a valid deadline" });
    } else if (timestamp <= Date.now() + 60_000) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["deadline"], message: "Choose a deadline in the future" });
    }
  });

export type CheckoutInput = z.infer<typeof checkoutSchema>;

export function fieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.join(".");
    if (path && !fields[path]) fields[path] = issue.message;
  }
  return fields;
}

export const bountyStatusInfo = {
  open: { label: "Open", note: "The reward is in escrow until a proof is accepted or the bounty closes." },
  paid: { label: "Paid", note: "The escrow paid the winning solver and will not pay again." },
  refunded: { label: "Refunded", note: "The bounty closed without an accepted proof and the reward went back to the requester." },
} as const;
