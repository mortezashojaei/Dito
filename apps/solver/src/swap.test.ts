import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodeFunctionData, encodeAbiParameters, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { swapRouterAbi } from "@dito/verifier";
import { executeSwap } from "./swap";

const mocks = vi.hoisted(() => ({
  getBalance: vi.fn(), call: vi.fn(), waitForTransactionReceipt: vi.fn(), writeContract: vi.fn(), sendTransaction: vi.fn(),
}));
vi.mock("viem", async (original) => ({
  ...await original<typeof import("viem")>(),
  createPublicClient: () => mocks,
  createWalletClient: () => mocks,
}));
const account = privateKeyToAccount(`0x${"1".padStart(64, "0")}`);
const hash: Hex = `0x${"a".repeat(64)}`;
beforeEach(() => {
  vi.resetAllMocks();
  mocks.getBalance.mockResolvedValue(5n * 10n ** 18n);
  mocks.writeContract.mockResolvedValue(hash);
  mocks.sendTransaction.mockResolvedValue(hash);
  mocks.waitForTransactionReceipt.mockResolvedValue({ status: "success" });
  const amount = encodeAbiParameters([{ type: "uint256" }], [1000n]);
  mocks.call.mockResolvedValue({ data: encodeAbiParameters([{ type: "bytes[]" }], [[amount, "0x"]]) });
});

describe("swap execution policies", () => {
  it("simulates before sending and encodes a nonzero output floor", async () => {
    expect(await executeSwap(account, "simulated")).toBe(hash);
    expect(mocks.call).toHaveBeenCalledTimes(1);
    expect(mocks.call.mock.invocationCallOrder[0]).toBeLessThan(mocks.sendTransaction.mock.invocationCallOrder[0]!);
    const outer = decodeFunctionData({ abi: swapRouterAbi, data: mocks.sendTransaction.mock.calls[0]![0].data });
    expect(outer.functionName).toBe("multicall");
    if (outer.functionName !== "multicall") throw new Error("Expected multicall");
    const inner = decodeFunctionData({ abi: swapRouterAbi, data: outer.args[0][0]! });
    if (inner.functionName !== "exactInput") throw new Error("Expected exactInput");
    expect(inner.args[0].amountOutMinimum).toBe(990n);
  });

  it("does not send a swap when simulation fails", async () => {
    mocks.call.mockRejectedValue(new Error("No liquidity"));
    await expect(executeSwap(account, "simulated")).rejects.toThrow("No liquidity");
    expect(mocks.sendTransaction).not.toHaveBeenCalled();
  });

  it("direct execution does not depend on a simulation", async () => {
    await executeSwap(account, "direct");
    expect(mocks.call).not.toHaveBeenCalled();
    expect(mocks.sendTransaction).toHaveBeenCalledTimes(1);
  });

  it("does not spend fees from an unfunded wallet", async () => {
    mocks.getBalance.mockResolvedValue(0n);
    await expect(executeSwap(account)).rejects.toThrow("testnet HBAR");
    expect(mocks.writeContract).not.toHaveBeenCalled();
    expect(mocks.sendTransaction).not.toHaveBeenCalled();
  });
});
