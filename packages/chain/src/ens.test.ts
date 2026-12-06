import { describe, expect, it } from "vitest";
import { decodePaymentPreference, encodeInteropAddress, encodePaymentPreference, nativeRank, registrationKey } from "./ens";

describe("ENS agent records", () => {
  it("builds the ENSIP-25 key from the spec's example", () => {
    expect(registrationKey(167, { chainId: 1, address: "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432" })).toBe(
      "agent-registration[0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432][167]",
    );
  });

  it("round-trips the ENSIP-31 example record", () => {
    const record = "0x00010000010114a0b86991c6218b36c1d19d4a2e9eb0ce3606eb480001000002210514833589fcd6edb6e08f4c7c32d4f71b54bda0291300010000010100";
    const entries = decodePaymentPreference(record);
    expect(entries).toEqual([
      { chainId: 1, token: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" },
      { chainId: 8453, token: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
      { chainId: 1, token: null },
    ]);
    expect(encodePaymentPreference(entries).toLowerCase()).toBe(record);
  });

  it("voids the whole preference when one entry is malformed", () => {
    expect(decodePaymentPreference("0x00010000010100ff")).toEqual([]);
  });

  it("ranks native chains without excluding the rest", () => {
    const preference = decodePaymentPreference(encodePaymentPreference([{ chainId: 296, token: null }, { chainId: 11155111, token: null }]));
    expect(nativeRank(preference, 296)).toBe(0);
    expect(nativeRank(preference, 11155111)).toBe(1);
    expect(nativeRank(preference, 1)).toBe(Number.POSITIVE_INFINITY);
    expect(encodeInteropAddress(11155111, null)).toBe("0x0001000003aa36a700");
  });
});
