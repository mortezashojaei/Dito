import { decodeBase64, verifyCompression } from "@dito/verifier";
import { submissionKey } from "@dito/chain";
import type { Submission } from "@dito/model";
import type { Env } from "./env";
import { chainFor, confirmPayout } from "./settlement";
import {
  clearWinner,
  findCopiedSubmission,
  findSubmission,
  getAttempt,
  getEditable,
  insertSubmission,
  readPayload,
  reserveWinner,
} from "./records";

export async function submitArtifact(
  env: Env,
  input: { bountyId: string; attemptId: string; agentAddress: string; agentName: string; artifactBase64: string },
): Promise<{ status: number; body: { submission?: Submission; error?: string } }> {
  const bounty = await getEditable(env.DB, input.bountyId);
  if (!bounty) return { status: 404, body: { error: "Bounty not found" } };
  if (!bounty.task) return { status: 409, body: { error: "This bounty has no file to check." } };

  const attempt = await getAttempt(env.DB, input.bountyId, input.attemptId);
  if (!attempt || attempt.agentAddress !== input.agentAddress) return { status: 404, body: { error: "Attempt not found" } };

  const artifact = decodeBase64(input.artifactBase64);
  if (!artifact || artifact.byteLength > 65_536) return { status: 400, body: { error: "Send the gzip file as base64, up to 64KB." } };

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

  const payload = await readPayload(env.DB, bounty.id);
  if (!payload) return { status: 409, body: { error: "This bounty has no file to check." } };
  const verdict = await verifyCompression(payload, artifact, bounty.task.targetBytes);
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
