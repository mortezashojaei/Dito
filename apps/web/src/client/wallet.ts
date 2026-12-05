import { bountyKey, deadlineSeconds, escrowAbi, rewardWei } from "@dito/chain";
import type { RewardNetwork } from "@dito/model";
import { encodeFunctionData, toHex, type Hex } from "viem";

type EthereumProvider = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
};

export async function fundWithWallet(input: {
  escrow: Hex;
  bountyId: string;
  verifier: Hex;
  rewardAmount: string;
  deadline: string;
  network: RewardNetwork;
}): Promise<Hex> {
  const { ethereum, from } = await connect(input.network);
  const data = encodeFunctionData({
    abi: escrowAbi,
    functionName: "fund",
    args: [bountyKey(input.bountyId), input.verifier, BigInt(deadlineSeconds(input.deadline))],
  });
  return send(ethereum, input.network, { from, to: input.escrow, data, value: toHex(rewardWei(input.rewardAmount)) });
}

export async function refundWithWallet(input: { escrow: Hex; bountyId: string; network: RewardNetwork; requester: string }): Promise<Hex> {
  const { ethereum, from } = await connect(input.network);
  if (from.toLowerCase() !== input.requester.toLowerCase()) throw new Error("Switch to the wallet that funded this bounty.");
  const data = encodeFunctionData({
    abi: escrowAbi,
    functionName: "refund",
    args: [bountyKey(input.bountyId)],
  });
  return send(ethereum, input.network, { from, to: input.escrow, data });
}

const networks: Record<RewardNetwork, { chainId: string; chainName: string; symbol: string; rpcUrls: string[]; blockExplorerUrls: string[] }> = {
  sepolia: {
    chainId: "0xaa36a7",
    chainName: "Sepolia",
    symbol: "ETH",
    rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"],
    blockExplorerUrls: ["https://sepolia.etherscan.io"],
  },
  "hedera-testnet": {
    chainId: "0x128",
    chainName: "Hedera Testnet",
    symbol: "HBAR",
    rpcUrls: ["https://testnet.hashio.io/api"],
    blockExplorerUrls: ["https://hashscan.io/testnet"],
  },
};

async function connect(network: RewardNetwork): Promise<{ ethereum: EthereumProvider; from: Hex }> {
  const ethereum = window.ethereum;
  const label = networks[network].chainName;
  if (!ethereum) throw new Error(`Connect a wallet that can use ${label}.`);
  await ensureNetwork(ethereum, network);
  const permitted = await ethereum.request({ method: "eth_accounts" }) as string[];
  const accounts = permitted.length ? permitted : (await ethereum.request({ method: "eth_requestAccounts" })) as string[];
  const from = accounts[0];
  if (!from) throw new Error(`Connect a wallet that can use ${label}.`);
  await assertNetwork(ethereum, network);
  const current = await ethereum.request({ method: "eth_accounts" }) as string[];
  if (!current[0]) throw new Error("Connect your wallet again.");
  window.dispatchEvent(new Event("dito-wallet-change"));
  return { ethereum, from: current[0] as Hex };
}

async function ensureNetwork(ethereum: EthereumProvider, network: RewardNetwork): Promise<void> {
  const chain = networks[network];
  if (await isSelectedNetwork(ethereum, network)) return;
  try {
    await ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chain.chainId }] });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    if (code !== 4902) throw error;
    await ethereum.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: chain.chainId,
          chainName: chain.chainName,
          nativeCurrency: { name: chain.chainName, symbol: chain.symbol, decimals: 18 },
          rpcUrls: chain.rpcUrls,
          blockExplorerUrls: chain.blockExplorerUrls,
        },
      ],
    });
    // Adding a network does not guarantee that the wallet selected it.
    await ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chain.chainId }] });
  }
  await assertNetwork(ethereum, network);
}

async function isSelectedNetwork(ethereum: EthereumProvider, network: RewardNetwork): Promise<boolean> {
  const chainId = await ethereum.request({ method: "eth_chainId" });
  return typeof chainId === "string" && chainId.toLowerCase() === networks[network].chainId;
}

async function assertNetwork(ethereum: EthereumProvider, network: RewardNetwork): Promise<void> {
  if (!await isSelectedNetwork(ethereum, network)) throw new Error(`Switch your wallet to ${networks[network].chainName}. No transaction was sent.`);
}

async function send(ethereum: EthereumProvider, network: RewardNetwork, tx: { from: Hex; to: Hex; data: Hex; value?: Hex }): Promise<Hex> {
  await assertNetwork(ethereum, network);
  const hash = await ethereum.request({ method: "eth_sendTransaction", params: [{ ...tx, chainId: networks[network].chainId }] });
  if (typeof hash !== "string" || !hash.startsWith("0x")) throw new Error("The wallet did not return a transaction.");
  return hash as Hex;
}

export function walletError(error: unknown): string {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return "The wallet did not finish the transaction.";
}
