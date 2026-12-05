import { submissionKey } from "@dito/chain";
import type { BountyDetail, Submission } from "@dito/model";
import { encodeBase64, textToBytes } from "@dito/verifier";
import { describe, expect, it } from "vitest";
import { pollOnce, type SolverApi } from "./poll";

const text = "Dito ".repeat(80);
const address = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";

function bounty(targetBytes: number): BountyDetail {
  return {
    id: "bounty-1",
    title: "Compress",
    requirements: "Compress it",
    inputs: "Text",
    acceptanceCriteria: "Gzip",
    rewardAmount: "0.01",
    rewardNetwork: "sepolia",
    verifier: { kind: "deterministic", name: "Compression check", details: "Gzip" },
    deadline: new Date(Date.now() + 86_400_000).toISOString(),
    status: "funded",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    compression: { text, byteLength: textToBytes(text).byteLength, targetBytes },
    verifierAddress: address,
    requesterAddress: null,
    fundTx: "0x1",
    claimTx: null,
    refundTx: null,
    attempts: [],
    events: [],
  };
}

function fake(targetBytes: number) {
  const submitted: string[] = [];
  const submissions: Submission[] = [];
  const api: SolverApi = {
    address,
    async listFunded() {
      return [{ id: "bounty-1" }];
    },
    async getBounty() {
      return { ...bounty(targetBytes), attempts: submissions.length ? [{ id: "attempt-1", agentAddress: address, agentName: "Reference solver", createdAt: "", submissions: [...submissions] }] : [] };
    },
    async register() {},
    async startAttempt() {
      return { id: "attempt-1", submissions: [...submissions] };
    },
    async submit(_bountyId, _attemptId, artifactBase64) {
      submitted.push(artifactBase64);
      const bytes = Uint8Array.from(atob(artifactBase64), (char) => char.charCodeAt(0));
      const submission: Submission = {
        id: `sub-${submitted.length}`,
        sizeBytes: bytes.byteLength,
        verdict: submitted.length === 1 ? "rejected" : "accepted",
        reason: submitted.length === 1 ? "The file is not gzip data Dito can decompress." : null,
        artifactHash: submissionKey(bytes),
        createdAt: new Date().toISOString(),
      };
      submissions.push(submission);
      return submission;
    },
  };
  return { api, submitted };
}

describe("pollOnce", () => {
  it("submits the uncompressed text, then gzip when it fits", async () => {
    const { api, submitted } = fake(200);
    const notes = await pollOnce(api);
    expect(notes).toEqual(["bounty-1 submitted gzip"]);
    expect(submitted).toHaveLength(2);
    expect(submitted[0]).toBe(encodeBase64(textToBytes(text)));
    const again = await pollOnce(api);
    expect(again).toEqual([]);
    expect(submitted).toHaveLength(2);
  });

  it("stops after the rejected probe when gzip cannot fit the target", async () => {
    const { api, submitted } = fake(1);
    const notes = await pollOnce(api);
    expect(notes[0]).toContain("stays open");
    expect(submitted).toHaveLength(1);
    await pollOnce(api);
    expect(submitted).toHaveLength(1);
  });

  it("stops at the hosted submission limit and stays there", async () => {
    const { api, submitted } = fake(200);
    const notes = await pollOnce(api, { maxSubmissions: 1 });
    expect(notes).toEqual(["bounty-1 reached the submission limit"]);
    expect(submitted).toHaveLength(1);
    const again = await pollOnce(api, { maxSubmissions: 1 });
    expect(again).toEqual([]);
    expect(submitted).toHaveLength(1);
  });
});
