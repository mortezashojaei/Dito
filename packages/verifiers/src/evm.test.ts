import { contracts } from "@dito/chain";
import { describe, expect, it } from "vitest";
import { baselineHookGas, evmChallenge, hookChallenge } from "./attested/evm";
import { runEvmChallenge } from "./evm";

describe("EVM challenge", () => {
  const parsed = evmChallenge.parseParams(hookChallenge(null));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  const params = parsed.value;

  it("measures the reference hook at the published baseline", async () => {
    const result = await runEvmChallenge(params, contracts.BaselineFeeHook.bytecode);
    expect(result.ok).toBe(true);
    expect(result.ok && result.score).toBe(baselineHookGas);
  });

  it("scores the packed hook below the baseline", async () => {
    const result = await runEvmChallenge(params, contracts.PackedFeeHook.bytecode);
    expect(result.ok).toBe(true);
    expect(result.ok && result.score < baselineHookGas).toBe(true);
  });

  it("rejects code that returns different data", async () => {
    const result = await runEvmChallenge(params, contracts.LeakyToken.bytecode);
    expect(result.ok).toBe(false);
  });
});
