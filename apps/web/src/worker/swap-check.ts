import { hederaTestnet } from "@dito/chain";
import { verifySwap, type SwapTransaction } from "@dito/verifier";
import { createPublicClient, http, type Address, type Hex } from "viem";
import type { Env } from "./env";
import { readHedera } from "./settlement";

export async function checkSwap(
  env: Env,
  hash: Hex,
  solver: Address,
): Promise<{ ok: true } | { ok: false; reason: string } | { unavailable: true }> {
  const chain = readHedera(env);
  if (!chain.rpcUrl) return { ok: false, reason: "Hedera is not configured." };
  const client = createPublicClient({ chain: hederaTestnet, transport: http(chain.rpcUrl) });
  try {
    const tx = await client.getTransaction({ hash });
    const receipt = await client.getTransactionReceipt({ hash });
    const swap: SwapTransaction = {
      from: tx.from,
      to: tx.to ?? null,
      value: tx.value,
      input: tx.input,
      status: receipt.status,
    };
    return verifySwap(swap, solver);
  } catch (error) {
    console.error(error);
    return { unavailable: true };
  }
}
