import { deploymentFor, hederaTestnet, memoryChainId, memoryDeployment, networkInfo, sepolia, type Deployment, type Network } from "@dito/chain";
import type { ConfigView, NetworkConfig } from "@dito/model";
import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import type { Env } from "./env";

/** The public Anvil key, used only by the simulated local chain. */
const localRelayerKey = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

export type NetworkRuntime = {
  network: Network;
  mode: "memory" | "live";
  chainId: number;
  ready: boolean;
  deployment: Deployment | null;
  rpcUrl: string;
  relayer: PrivateKeyAccount | null;
};

export function chainMode(env: Env): "memory" | "live" {
  return env.CHAIN_MODE === "memory" ? "memory" : "live";
}

/** Reads a private key from a secret. Accepts it with or without 0x and ignores surrounding whitespace. */
function account(raw: string | undefined): PrivateKeyAccount | null {
  const trimmed = raw?.trim();
  const value = trimmed && !trimmed.startsWith("0x") ? `0x${trimmed}` : trimmed;
  if (!value || !/^0x[0-9a-fA-F]{64}$/.test(value)) return null;
  try {
    return privateKeyToAccount(value as Hex);
  } catch {
    return null;
  }
}

export function readNetwork(env: Env, network: Network): NetworkRuntime {
  const rpcUrl = network === "sepolia" ? env.SEPOLIA_RPC_URL || sepolia.rpcUrls.default.http[0] : env.HEDERA_RPC_URL || hederaTestnet.rpcUrls.default.http[0];
  if (chainMode(env) === "memory") {
    return { network, mode: "memory", chainId: memoryChainId, ready: true, deployment: memoryDeployment, rpcUrl, relayer: account(env.RELAYER_PRIVATE_KEY ?? localRelayerKey) };
  }
  const deployment = deploymentFor(network);
  const relayer = network === "sepolia" ? account(env.RELAYER_PRIVATE_KEY ?? env.VERIFIER_PRIVATE_KEY) : account(env.HEDERA_RELAYER_PRIVATE_KEY ?? env.HEDERA_PRIVATE_KEY);
  return { network, mode: "live", chainId: networkInfo[network].chain.id, ready: Boolean(deployment), deployment, rpcUrl, relayer };
}

export function publicClient(runtime: NetworkRuntime) {
  return createPublicClient({ chain: networkInfo[runtime.network].chain, transport: http(runtime.rpcUrl) });
}

export function walletClient(runtime: NetworkRuntime) {
  if (!runtime.relayer) return null;
  return createWalletClient({ account: runtime.relayer, chain: networkInfo[runtime.network].chain, transport: http(runtime.rpcUrl) });
}

export function publicConfig(env: Env): ConfigView {
  const networks: NetworkConfig[] = (["sepolia", "hedera-testnet"] as const).map((network) => {
    const runtime = readNetwork(env, network);
    return {
      network,
      name: networkInfo[network].name,
      unit: networkInfo[network].unit,
      chainId: runtime.chainId,
      ready: runtime.ready,
      deployment: runtime.deployment,
      relayer: runtime.relayer?.address ?? null,
    };
  });
  return { chainMode: chainMode(env), networks };
}
