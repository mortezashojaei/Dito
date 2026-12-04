import { describe, expect, it } from "vitest";
import { bountyDraftInputSchema, fieldErrors, formatReward } from "./bounty";

function validInput() {
  return {
    title: "Compress the sample archive",
    requirements: "Produce a smaller file that decompresses to the original bytes.",
    inputs: "One binary file, supplied when the bounty is funded.",
    acceptanceCriteria: "The decoded output matches the original, under the target size.",
    rewardAmount: "0.05",
    rewardNetwork: "sepolia",
    verifier: {
      kind: "deterministic",
      name: "Decompression check",
      details: "Run the reference decoder and compare the bytes.",
    },
    deadline: new Date(Date.now() + 86_400_000).toISOString(),
  };
}

describe("bountyDraftInputSchema", () => {
  it("accepts a complete draft and trims text", () => {
    const parsed = bountyDraftInputSchema.parse({
      ...validInput(),
      title: "  Compress the sample archive  ",
    });
    expect(parsed.title).toBe("Compress the sample archive");
    expect(parsed.rewardNetwork).toBe("sepolia");
  });

  it("rejects a blank title, a zero reward, a past deadline, and an unknown network", () => {
    const blankTitle = bountyDraftInputSchema.safeParse({ ...validInput(), title: "   " });
    const zeroReward = bountyDraftInputSchema.safeParse({ ...validInput(), rewardAmount: "0.00" });
    const pastDeadline = bountyDraftInputSchema.safeParse({
      ...validInput(),
      deadline: new Date(Date.now() - 86_400_000).toISOString(),
    });
    const unknownNetwork = bountyDraftInputSchema.safeParse({ ...validInput(), rewardNetwork: "mainnet" });

    expect(blankTitle.success).toBe(false);
    expect(zeroReward.success).toBe(false);
    expect(pastDeadline.success).toBe(false);
    expect(unknownNetwork.success).toBe(false);
    if (!blankTitle.success) expect(fieldErrors(blankTitle.error).title).toBeTruthy();
    if (!zeroReward.success) expect(fieldErrors(zeroReward.error).rewardAmount).toMatch(/greater than zero/);
    if (!pastDeadline.success) expect(fieldErrors(pastDeadline.error).deadline).toMatch(/future/);
    if (!unknownNetwork.success) expect(fieldErrors(unknownNetwork.error).rewardNetwork).toBeTruthy();
  });

  it("rejects a deadline without a timezone", () => {
    const result = bountyDraftInputSchema.safeParse({
      ...validInput(),
      deadline: "2026-12-20T18:00",
    });
    expect(result.success).toBe(false);
  });
});

describe("formatReward", () => {
  it("labels the native testnet currency", () => {
    expect(formatReward("0.05", "sepolia")).toBe("0.05 testnet ETH");
    expect(formatReward("10", "hedera-testnet")).toBe("10 testnet HBAR");
  });
});
