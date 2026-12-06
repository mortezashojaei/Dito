import { hederaEnsCoinType } from "@dito/chain";
import type { Network as RewardNetwork } from "@dito/chain";
import { createPublicClient, getAddress, http, isAddress, type Address } from "viem";
import { normalize } from "viem/ens";
import { sepolia } from "viem/chains";
import type { Env } from "./env";

const cache = new Map<string, { address: Address | null; at: number }>();
const cacheMs = 30_000;

export function normalizeEnsName(value: string): string | null {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed.endsWith(".eth") || trimmed.length > 80) return null;
  try {
    return normalize(trimmed);
  } catch {
    return null;
  }
}

export async function resolveAgent(env: Env, name: string, network: RewardNetwork): Promise<Address | null> {
  const normalized = normalizeEnsName(name);
  if (!normalized) return null;
  if (network === "hedera-testnet") {
    const hedera = await lookup(env, normalized, BigInt(hederaEnsCoinType));
    if (hedera) return hedera;
  }
  return lookup(env, normalized);
}

async function lookup(env: Env, name: string, coinType?: bigint): Promise<Address | null> {
  const key = `${coinType ?? "eth"}:${name}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < cacheMs) return cached.address;
  const client = createPublicClient({
    chain: sepolia,
    transport: http(env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com"),
  });
  let address: Address | null = null;
  try {
    const resolved = await client.getEnsAddress({ name, ...(coinType == null ? {} : { coinType }) });
    address = resolved && isAddress(resolved) ? getAddress(resolved) : null;
  } catch {
    address = null;
  }
  cache.set(key, { address, at: Date.now() });
  return address;
}
