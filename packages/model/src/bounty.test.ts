import { describe, expect, it } from "vitest";
import { createBountySchema, fieldErrors, formatReward, updateBountySchema } from "./bounty";

function validInput() {
  return {
    title: "Compress the sample archive",
    rewardAmount: "0.05",
    rewardNetwork: "sepolia",
    verifier: "compression",
    fileName: "sample.txt",
    fileBase64: btoa("Dito ".repeat(20)),
    targetBytes: 80,
    deadline: new Date(Date.now() + 86_400_000).toISOString(),
  };
}

describe("createBountySchema", () => {
  it("accepts a compression bounty and trims the title", () => {
    const parsed = createBountySchema.parse({
      ...validInput(),
      title: "  Compress the sample archive  ",
      fileName: " sample.txt ",
    });
    expect(parsed.title).toBe("Compress the sample archive");
    expect(parsed.fileName).toBe("sample.txt");
    expect(parsed.verifier).toBe("compression");
  });

  it("rejects a blank title, a zero reward, a past deadline, and an unknown network", () => {
    const blankTitle = createBountySchema.safeParse({ ...validInput(), title: "   " });
    const zeroReward = createBountySchema.safeParse({ ...validInput(), rewardAmount: "0.00" });
    const pastDeadline = createBountySchema.safeParse({
      ...validInput(),
      deadline: new Date(Date.now() - 86_400_000).toISOString(),
    });
    const unknownNetwork = createBountySchema.safeParse({ ...validInput(), rewardNetwork: "mainnet" });

    expect(blankTitle.success).toBe(false);
    expect(zeroReward.success).toBe(false);
    expect(pastDeadline.success).toBe(false);
    expect(unknownNetwork.success).toBe(false);
    if (!blankTitle.success) expect(fieldErrors(blankTitle.error).title).toBeTruthy();
    if (!zeroReward.success) expect(fieldErrors(zeroReward.error).rewardAmount).toMatch(/greater than zero/);
    if (!pastDeadline.success) expect(fieldErrors(pastDeadline.error).deadline).toMatch(/future/);
    if (!unknownNetwork.success) expect(fieldErrors(unknownNetwork.error).rewardNetwork).toBeTruthy();
  });

  it("rejects a missing file, an empty file, and a folder path", () => {
    const missing = createBountySchema.safeParse({ ...validInput(), fileName: "", fileBase64: "" });
    const empty = createBountySchema.safeParse({ ...validInput(), fileBase64: btoa("") });
    const folder = createBountySchema.safeParse({ ...validInput(), fileName: "notes/sample.txt" });

    expect(missing.success).toBe(false);
    expect(empty.success).toBe(false);
    expect(folder.success).toBe(false);
    if (!missing.success) expect(fieldErrors(missing.error).fileName).toMatch(/file/i);
    if (!folder.success) expect(fieldErrors(folder.error).fileName).toMatch(/folder/);
  });

  it("rejects a deadline without a timezone", () => {
    const result = createBountySchema.safeParse({
      ...validInput(),
      deadline: "2026-12-20T18:00",
    });
    expect(result.success).toBe(false);
  });

  it("lets an edit keep the stored file", () => {
    const { fileBase64: _file, ...rest } = validInput();
    const parsed = updateBountySchema.parse(rest);
    expect(parsed.fileBase64).toBeUndefined();
    expect(parsed.fileName).toBe("sample.txt");
  });
});

describe("formatReward", () => {
  it("labels the native testnet currency", () => {
    expect(formatReward("0.05", "sepolia")).toBe("0.05 testnet ETH");
    expect(formatReward("10", "hedera-testnet")).toBe("10 testnet HBAR");
  });
});
