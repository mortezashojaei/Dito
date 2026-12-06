import { Common, Hardfork, Mainnet } from "@ethereumjs/common";
import { createEVM } from "@ethereumjs/evm";
import { bytesToHex, createAddressFromString, hexToBytes } from "@ethereumjs/util";
import { concatHex, type Hex } from "viem";
import type { CheckResult } from "./types";

export type EvmChallengeParams = {
  constructorArgs: Hex;
  cases: Array<{ calldata: Hex; expected: Hex }>;
  metric: "gas" | "size";
  maxScore: string | null;
};

const caller = createAddressFromString("0x00000000000000000000000000000000000d1700");
const gasLimit = 10_000_000n;

/**
 * Deploys `initcode + constructorArgs` in a fresh Cancun EVM and runs every case from a cold start.
 * Gas is execution gas only (no intrinsic or calldata cost), summed over the cases.
 */
export async function runEvmChallenge(params: EvmChallengeParams, initcode: Hex): Promise<CheckResult & { gas?: bigint; size?: number }> {
  const deploy = hexToBytes(concatHex([initcode, params.constructorArgs]));
  let gas = 0n;
  let size = 0;
  for (const [index, item] of params.cases.entries()) {
    // A fresh chain per case: every case starts with cold storage, as a real transaction would.
    const evm = await createEVM({ common: new Common({ chain: Mainnet, hardfork: Hardfork.Cancun }) });
    const deployed = await evm.runCall({ caller, data: deploy, gasLimit });
    if (deployed.execResult.exceptionError || !deployed.createdAddress) return { ok: false, reason: "The bytecode did not deploy." };
    size = (await evm.stateManager.getCode(deployed.createdAddress)).length;
    if (size === 0) return { ok: false, reason: "The deployed contract has no code." };
    evm.journal.cleanup();
    const result = await evm.runCall({ caller, to: deployed.createdAddress, data: hexToBytes(item.calldata), gasLimit });
    if (result.execResult.exceptionError) return { ok: false, reason: `Case ${index + 1} reverted.` };
    const returned = bytesToHex(result.execResult.returnValue).toLowerCase();
    if (returned !== item.expected.toLowerCase()) return { ok: false, reason: `Case ${index + 1} returned different data.` };
    gas += result.execResult.executionGasUsed;
  }

  const score = params.metric === "gas" ? gas : BigInt(size);
  if (params.maxScore && score > BigInt(params.maxScore)) {
    return { ok: false, reason: `Score ${score} is above ${params.maxScore}.`, gas, size };
  }
  return { ok: true, score, gas, size, note: `${gas} gas, ${size} bytes` };
}
