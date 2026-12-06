import { hederaEnsCoinType } from "@dito/chain";
import { agentRegistry, ensAbi, ensV2, readFleet, type Fleet, type FleetAgent } from "@dito/chain/ens";
import type { EnsAgentView } from "@dito/model";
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
    const resolved = await client.getEnsAddress({ name, universalResolverAddress: ensV2.universalResolver, ...(coinType == null ? {} : { coinType }) });
    address = resolved && isAddress(resolved) ? getAddress(resolved) : null;
  } catch {
    address = null;
  }
  cache.set(key, { address, at: Date.now() });
  return address;
}

const networkByChainId: Record<number, RewardNetwork> = { 11155111: "sepolia", 296: "hedera-testnet" };

/** The agent fleet under ENS_PARENT, read from ENS. Null when no fleet is configured or ENS cannot be reached. */
export async function readAgentFleet(env: Env): Promise<Fleet | null> {
  const parent = env.ENS_PARENT ? normalizeEnsName(env.ENS_PARENT) : null;
  if (!parent) return null;
  try {
    return await readFleet(parent, env.SEPOLIA_RPC_URL);
  } catch (error) {
    console.error("Reading the ENS fleet failed", error);
    return null;
  }
}

export function ensView(agent: FleetAgent): EnsAgentView {
  return {
    name: agent.name,
    context: agent.context,
    web: agent.web,
    verifiers: agent.verifiers,
    record: agent.record,
    paidOn: agent.paymentPreference.map((entry) => ({ chainId: entry.chainId, network: networkByChainId[entry.chainId] ?? null, token: entry.token })),
    agentId: agent.agentId,
    registry: `eip155:${agentRegistry.chainId}:${agentRegistry.address}`,
    hederaAddress: agent.hederaAddress,
  };
}

export async function fleetResolver(env: Env, parent: string): Promise<string> {
  const label = parent.slice(0, -".eth".length);
  const client = createPublicClient({ chain: sepolia, transport: http(env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com") });
  try {
    return await client.readContract({ address: ensV2.ethRegistry, abi: ensAbi.registry, functionName: "getResolver", args: [label] });
  } catch {
    return "";
  }
}
