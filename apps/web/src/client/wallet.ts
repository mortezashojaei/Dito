import { escrowAbi, modeIndex, rewardWei, type Network } from "@dito/chain";
import type { CheckoutSession } from "@dito/model";
import { encodeFunctionData, toHex, type Hex } from "viem";

type EthereumProvider = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };

const networks: Record<Network, { chainId: string; chainName: string; symbol: string; rpcUrls: string[]; blockExplorerUrls: string[] }> = {
  sepolia: { chainId: "0xaa36a7", chainName: "Sepolia", symbol: "ETH", rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"], blockExplorerUrls: ["https://sepolia.etherscan.io"] },
  "hedera-testnet": { chainId: "0x128", chainName: "Hedera Testnet", symbol: "HBAR", rpcUrls: ["https://testnet.hashio.io/api"], blockExplorerUrls: ["https://hashscan.io/testnet"] },
};

/** Funds the escrow with exactly the terms the server fixed: verifier, spec hash, deadline, rules. */
export async function fundWithWallet(session: CheckoutSession): Promise<Hex> {
  const data = encodeFunctionData({
    abi: escrowAbi,
    functionName: "fund",
    args: [session.bountyKey as Hex, session.verifierAddress as Hex, session.specHash as Hex, BigInt(session.deadlineSeconds), session.revealWindow, modeIndex[session.mode], session.commitRequired],
  });
  return send(session.network, { to: session.escrowAddress as Hex, data, value: toHex(rewardWei(session.rewardAmount)) });
}

export async function escrowCall(network: Network, escrow: string, functionName: "refund" | "finalize", bountyKey: string, requester?: string): Promise<Hex> {
  const data = encodeFunctionData({ abi: escrowAbi, functionName, args: [bountyKey as Hex] });
  return send(network, { to: escrow as Hex, data }, requester);
}

async function send(network: Network, tx: { to: Hex; data: Hex; value?: Hex }, requiredFrom?: string): Promise<Hex> {
  const ethereum = window.ethereum as EthereumProvider | undefined;
  const chain = networks[network];
  if (!ethereum) throw new Error(`Connect a wallet that can use ${chain.chainName}.`);
  const current = await ethereum.request({ method: "eth_chainId" });
  if (typeof current !== "string" || current.toLowerCase() !== chain.chainId) {
    try {
      await ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chain.chainId }] });
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
      if (code !== 4902) throw error;
      await ethereum.request({
        method: "wallet_addEthereumChain",
        params: [{ chainId: chain.chainId, chainName: chain.chainName, nativeCurrency: { name: chain.chainName, symbol: chain.symbol, decimals: 18 }, rpcUrls: chain.rpcUrls, blockExplorerUrls: chain.blockExplorerUrls }],
      });
    }
    const after = await ethereum.request({ method: "eth_chainId" });
    if (typeof after !== "string" || after.toLowerCase() !== chain.chainId) throw new Error(`Switch your wallet to ${chain.chainName}. No transaction was sent.`);
  }
  const accounts = (await ethereum.request({ method: "eth_requestAccounts" })) as string[];
  const from = accounts[0];
  if (!from) throw new Error("Connect your wallet.");
  if (requiredFrom && from.toLowerCase() !== requiredFrom.toLowerCase()) throw new Error("Switch to the wallet that funded this bounty.");
  window.dispatchEvent(new Event("dito-wallet-change"));
  const hash = await ethereum.request({ method: "eth_sendTransaction", params: [{ ...tx, from, chainId: chain.chainId }] });
  if (typeof hash !== "string" || !hash.startsWith("0x")) throw new Error("The wallet did not return a transaction.");
  return hash as Hex;
}

export function walletError(error: unknown): string {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  return "The wallet did not finish the transaction.";
}
