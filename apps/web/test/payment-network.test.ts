import type { PaymentSession } from "@dito/model";
import { describe, expect, it } from "vitest";
import { assertPaymentNetwork } from "../src/client/payment-session";

const session: PaymentSession = {
  id: "checkout", title: "Compression", rewardAmount: "0.01", rewardNetwork: "sepolia",
  deadline: "2027-01-01T00:00:00Z", verifierAddress: "0x1111111111111111111111111111111111111111",
  escrowAddress: "0x2222222222222222222222222222222222222222", mode: "sepolia",
};

describe("checkout network consistency", () => {
  it("accepts matching live and local Sepolia sessions", () => {
    expect(() => assertPaymentNetwork(session, "sepolia")).not.toThrow();
    expect(() => assertPaymentNetwork({ ...session, mode: "memory" }, "sepolia")).not.toThrow();
  });
  it("blocks a stale Hedera checkout for a Sepolia selection", () => {
    expect(() => assertPaymentNetwork({ ...session, rewardNetwork: "hedera-testnet", mode: "hedera" }, "sepolia")).toThrow("No payment was sent");
  });
  it("blocks mislabeled chain modes and accepts a matching Hedera checkout", () => {
    expect(() => assertPaymentNetwork({ ...session, mode: "hedera" }, "sepolia")).toThrow();
    expect(() => assertPaymentNetwork({ ...session, rewardNetwork: "hedera-testnet", mode: "sepolia" }, "hedera-testnet")).toThrow();
    expect(() => assertPaymentNetwork({ ...session, rewardNetwork: "hedera-testnet", mode: "hedera" }, "hedera-testnet")).not.toThrow();
  });
});
