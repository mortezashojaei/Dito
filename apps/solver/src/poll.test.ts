import { submissionKey } from "@dito/chain";
import type { BountyDetail, Submission } from "@dito/model";
import { decodeBase64, textToBytes, verifyCompression } from "@dito/verifier";
import { describe, expect, it, vi } from "vitest";
import { pollOnce, type SolverApi } from "./poll";

const text = "Dito ".repeat(80);
const address = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";

const file = textToBytes(text);

function bounty(targetBytes: number): BountyDetail {
  return {
    id: "bounty-1",
    title: "Compress",
    rewardAmount: "0.01",
    rewardNetwork: "sepolia",
    verifier: "compression",
    deadline: new Date(Date.now() + 86_400_000).toISOString(),
    status: "funded",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    task: { fileName: "sample.txt", byteLength: file.byteLength, targetBytes },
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
    async getFile() {
      return file;
    },
    async register() {},
    async startAttempt() {
      return { id: "attempt-1", submissions: [...submissions] };
    },
    async submit(_bountyId, _attemptId, artifactBase64) {
      submitted.push(artifactBase64);
      const bytes = Uint8Array.from(atob(artifactBase64), (char) => char.charCodeAt(0));
      const verdict = await verifyCompression(file, bytes, targetBytes);
      const submission: Submission = {
        id: `sub-${submitted.length}`,
        sizeBytes: bytes.byteLength,
        verdict: verdict.ok ? "accepted" : "rejected",
        reason: verdict.ok ? null : verdict.reason,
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
  it("does not attempt bounties outside the specialist's category", async () => {
    const { api, submitted } = fake(200);
    const start = vi.spyOn(api, "startAttempt");
    await pollOnce(api, undefined, { verifier: "hook" });
    expect(start).not.toHaveBeenCalled();
    expect(submitted).toEqual([]);
  });

  it("continues to other bounties when one strategy execution fails", async () => {
    const { api } = fake(200);
    api.listFunded = async () => [{ id: "first" }, { id: "second" }];
    api.getBounty = async (id) => ({ ...bounty(200), id });
    const compress = vi.fn().mockRejectedValueOnce(new Error("Strategy failed")).mockResolvedValue(new Uint8Array([1]));
    const notes = await pollOnce(api, undefined, { verifier: "compression", compress });
    expect(compress).toHaveBeenCalledTimes(2);
    expect(notes[0]).toBe("first: Strategy failed");
  });

  it("submits only gzip and succeeds with a one-submission budget", async () => {
    const { api, submitted } = fake(200);
    await pollOnce(api, { maxSubmissions: 1 });
    expect(submitted).toHaveLength(1);
    expect(await verifyCompression(file, decodeBase64(submitted[0]!)!, 200)).toMatchObject({ ok: true });
    expect(await pollOnce(api, { maxSubmissions: 1 })).toEqual([]);
    expect(submitted).toHaveLength(1);
  });

  it("records the actual compressed result when the target cannot be reached, without repeating it", async () => {
    const { api, submitted } = fake(1);
    const notes = await pollOnce(api);
    expect(notes[0]).toContain("target not reached");
    expect(submitted).toHaveLength(1);
    expect(decodeBase64(submitted[0]!)!.slice(0, 2)).toEqual(new Uint8Array([0x1f, 0x8b]));
    expect(await pollOnce(api)).toEqual([]);
    expect(submitted).toHaveLength(1);
  });
});
