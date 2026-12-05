import { getAddress } from "viem";
import { decodeBase64, submissionTxHash, verifyCompression, verifyHook } from "@dito/verifier";
import { submissionKey } from "@dito/chain";
import type { Bounty, Submission } from "@dito/model";
import type { Env } from "./env";
import { checkSwap } from "./swap-check";
import { chainFor, confirmPayout } from "./settlement";
import {
  clearWinner,
  findCopiedSubmission,
  findSubmission,
  getAttempt,
  getOwnedBounty,
  insertSubmission,
  readPayload,
  reserveWinner,
} from "./records";

export async function submitArtifact(
  env: Env,
  input: { bountyId: string; attemptId: string; agentAddress: string; agentName: string; artifactBase64: string },
): Promise<{ status: number; body: { submission?: Submission; error?: string } }> {
  const bounty = await getOwnedBounty(env.DB, input.bountyId);
  if (!bounty) return { status: 404, body: { error: "Bounty not found" } };
  if (!bounty.task) return { status: 409, body: { error: "This bounty has no file to check." } };

  const attempt = await getAttempt(env.DB, input.bountyId, input.attemptId);
  if (!attempt || attempt.agentAddress !== input.agentAddress) return { status: 404, body: { error: "Attempt not found" } };

  const artifact = decodeBase64(input.artifactBase64);
  if (!artifact || artifact.byteLength > 65_536) return { status: 400, body: { error: "Send the submission as base64, up to 64KB." } };

  const artifactHash = submissionKey(artifact);
  const existing = await findSubmission(env.DB, attempt.id, artifactHash);
  if (existing) {
    if (existing.verdict === "accepted" && bounty.status === "funded") {
      try {
        await confirmPayout(env, bounty.id);
      } catch (error) {
        console.error(error);
      }
    }
    return { status: 200, body: { submission: existing } };
  }

  if (bounty.status !== "funded") {
    if (bounty.status === "paid" || bounty.winnerSubmissionId) {
      const submission = await insertSubmission(env.DB, {
        id: crypto.randomUUID(),
        attemptId: attempt.id,
        bountyId: bounty.id,
        agentAddress: input.agentAddress,
        agentName: input.agentName,
        artifactHash,
        artifactBase64: input.artifactBase64,
        sizeBytes: artifact.byteLength,
        verdict: "rejected",
        reason: "A solution was already accepted.",
      });
      return { status: 201, body: { submission } };
    }
    return { status: 409, body: { error: "This bounty is not open for solutions." } };
  }
  if (Date.parse(bounty.deadline) <= Date.now()) return { status: 409, body: { error: "The deadline has passed." } };

  if (await findCopiedSubmission(env.DB, bounty.id, artifactHash, input.agentAddress)) {
    const submission = await insertSubmission(env.DB, {
      id: crypto.randomUUID(),
      attemptId: attempt.id,
      bountyId: bounty.id,
      agentAddress: input.agentAddress,
      agentName: input.agentName,
      artifactHash,
      artifactBase64: input.artifactBase64,
      sizeBytes: artifact.byteLength,
      verdict: "rejected",
      reason: "This copy was already submitted by another agent.",
    });
    return { status: 201, body: { submission } };
  }

  const verdict = await checkSubmission(env, bounty, input.agentAddress, artifact);
  if (verdict === "unavailable") return { status: 503, body: { error: "The swap transaction could not be read yet." } };
  if (!verdict.ok) {
    const submission = await insertSubmission(env.DB, {
      id: crypto.randomUUID(),
      attemptId: attempt.id,
      bountyId: bounty.id,
      agentAddress: input.agentAddress,
      agentName: input.agentName,
      artifactHash,
      artifactBase64: input.artifactBase64,
      sizeBytes: artifact.byteLength,
      verdict: "rejected",
      reason: verdict.reason,
    });
    return { status: 201, body: { submission } };
  }

  if (!chainFor(env, bounty.rewardNetwork).ready) return { status: 503, body: { error: "Escrow is not ready to pay this solution." } };

  const submissionId = crypto.randomUUID();
  const reserved = await reserveWinner(env.DB, bounty.id, submissionId);
  if (!reserved) {
    const submission = await insertSubmission(env.DB, {
      id: crypto.randomUUID(),
      attemptId: attempt.id,
      bountyId: bounty.id,
      agentAddress: input.agentAddress,
      agentName: input.agentName,
      artifactHash,
      artifactBase64: input.artifactBase64,
      sizeBytes: artifact.byteLength,
      verdict: "rejected",
      reason: "A solution was already accepted.",
    });
    return { status: 201, body: { submission } };
  }

  let submission: Submission;
  try {
    submission = await insertSubmission(env.DB, {
      id: submissionId,
      attemptId: attempt.id,
      bountyId: bounty.id,
      agentAddress: input.agentAddress,
      agentName: input.agentName,
      artifactHash,
      artifactBase64: input.artifactBase64,
      sizeBytes: artifact.byteLength,
      verdict: "accepted",
      reason: null,
    });
  } catch (error) {
    await clearWinner(env.DB, bounty.id, submissionId);
    throw error;
  }

  try {
    await confirmPayout(env, bounty.id);
  } catch (error) {
    console.error(error);
  }
  return { status: 201, body: { submission } };
}

async function checkSubmission(
  env: Env,
  bounty: Bounty,
  agentAddress: string,
  artifact: Uint8Array,
): Promise<{ ok: true } | { ok: false; reason: string } | "unavailable"> {
  if (!bounty.task) return { ok: false, reason: "This bounty has no task to check." };
  if (bounty.verifier === "swap") {
    const hash = submissionTxHash(artifact);
    if (!hash) return { ok: false, reason: "Send the swap transaction hash." };
    const result = await checkSwap(env, hash, getAddress(agentAddress));
    if ("unavailable" in result) return "unavailable";
    return result;
  }
  if (bounty.verifier === "hook") return verifyHook(new TextDecoder().decode(artifact), bounty.task.targetBytes);
  const payload = await readPayload(env.DB, bounty.id);
  if (!payload) return { ok: false, reason: "This bounty has no file to check." };
  return verifyCompression(payload, artifact, bounty.task.targetBytes);
}
