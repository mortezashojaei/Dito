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
const fleetFreshMs = 60_000;

/**
 * The fleet as ENS describes it. Reading ENS takes seconds, so the last read is kept in D1: a fresh copy is served as is,
 * a stale one is served at once while a new read runs in the background. The cron keeps it fresh.
 */
export type CachedFleet = Fleet & { resolver?: string };

export async function readAgentFleet(env: Env, background?: (promise: Promise<unknown>) => void): Promise<CachedFleet | null> {
  const parent = env.ENS_PARENT ? normalizeEnsName(env.ENS_PARENT) : null;
  if (!parent) return null;
  const row = await env.DB.prepare("SELECT value, at FROM cache WHERE key = ?").bind(`fleet:${parent}`).first<{ value: string; at: string }>().catch(() => null);
  if (row) {
    if (Date.now() - Date.parse(row.at) > fleetFreshMs) {
      const refresh = refreshAgentFleet(env);
      if (background) background(refresh);
    }
    return JSON.parse(row.value) as CachedFleet;
  }
  return refreshAgentFleet(env);
}

/** Reads the fleet from ENS now and keeps the result. */
export async function refreshAgentFleet(env: Env): Promise<CachedFleet | null> {
  const parent = env.ENS_PARENT ? normalizeEnsName(env.ENS_PARENT) : null;
  if (!parent) return null;
  try {
    const [read, resolver] = await Promise.all([readFleet(parent, env.SEPOLIA_RPC_URL, 0), fleetResolver(env, parent)]);
    const fleet: CachedFleet = { ...read, resolver };
    await env.DB.prepare("INSERT INTO cache (key, value, at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at")
      .bind(`fleet:${parent}`, JSON.stringify(fleet), new Date().toISOString())
      .run();
    return fleet;
  } catch (error) {
    console.error("Reading the ENS fleet failed", error);
    return null;
  }
}

/** Browsers can load http(s) and IPFS avatars; NFT references would need another lookup, so they fall back to the generated mark. */
export function avatarUrl(value: string): string | null {
  const avatar = value.trim();
  if (/^https:\/\/[^\s"'<>]+$/i.test(avatar)) return avatar;
  const ipfs = /^ipfs:\/\/(?:ipfs\/)?([a-zA-Z0-9]+(?:\/[^\s"'<>]*)?)$/.exec(avatar);
  return ipfs ? `https://ipfs.io/ipfs/${ipfs[1]}` : null;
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
    avatar: avatarUrl(agent.avatar ?? ""),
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
