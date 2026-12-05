import type { BountyVerifier, SubmissionVerdict } from "@dito/model";
import { formatBytes } from "./format";

export function submissionLabel(verifier: BountyVerifier, verdict: SubmissionVerdict, sizeBytes: number): string {
  if (verifier === "compression") return `${formatBytes(sizeBytes)} B`;
  return `${verifier === "hook" ? "Hook" : "Swap"} ${verdict === "accepted" ? "verified" : "rejected"}`;
}

export function progressTitle(attempts: ReadonlyArray<{ submissions: ReadonlyArray<{ verdict: SubmissionVerdict }> }>): string {
  if (attempts.some((attempt) => attempt.submissions.some((item) => item.verdict === "accepted"))) return "Verified · awaiting payout";
  const open = attempts.filter((attempt) => attempt.submissions.length === 0).length;
  if (open) return `${open} open attempt${open === 1 ? "" : "s"}`;
  return attempts.length ? "Target not reached yet" : "Waiting for specialists";
}
