import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { encodeSwapCall, hbarValueWei, saucerRouter, submissionTxHash, swapHbar, tinybarsPerHbar, verifySwap } from "./swap";

const solver = getAddress("0x9708dF40Ffd966fccDFb75B19A12d3FB0cc52B64");

function swapTx(overrides: Partial<Parameters<typeof verifySwap>[0]> = {}) {
  return {
    from: solver,
    to: saucerRouter,
    value: hbarValueWei(swapHbar),
    input: encodeSwapCall({ recipient: solver, deadline: 1_800_000_000n, amountIn: swapHbar * tinybarsPerHbar }),
    status: "success" as const,
    ...overrides,
  };
}

describe("verifySwap", () => {
  it("accepts a 1 HBAR WHBAR to SAUCE swap from the solver", () => {
    expect(verifySwap(swapTx(), solver)).toEqual({ ok: true });
  });

  it("rejects a reverted call, the wrong router, another sender, and a short amount", () => {
    expect(verifySwap(swapTx({ status: "reverted" }), solver).ok).toBe(false);
    expect(verifySwap(swapTx({ to: solver }), solver).ok).toBe(false);
    expect(verifySwap(swapTx({ from: saucerRouter }), solver).ok).toBe(false);
    expect(verifySwap(swapTx({ value: hbarValueWei(swapHbar) - 1n }), solver).ok).toBe(false);
    expect(verifySwap(swapTx({ input: "0x1234" }), solver).ok).toBe(false);
  });

  it("reads a transaction hash from the submission", () => {
    const hash = "0xdff1c8a3a597816da57c77ad5ad260ae5c2b348be877b7578f5bb0a742536cec";
    expect(submissionTxHash(new TextEncoder().encode(hash))).toBe(hash);
    expect(submissionTxHash(new TextEncoder().encode("nope"))).toBeNull();
  });
});
