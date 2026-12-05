import { bountyKey, deadlineSeconds, escrowAbi, rewardWei } from "@dito/chain";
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
}): Promise<Hex> {
  const { ethereum, from } = await connect();
  const data = encodeFunctionData({
    abi: escrowAbi,
    functionName: "fund",
    args: [bountyKey(input.bountyId), input.verifier, BigInt(deadlineSeconds(input.deadline))],
  });
  return send(ethereum, { from, to: input.escrow, data, value: toHex(rewardWei(input.rewardAmount)) });
}

export async function refundWithWallet(input: { escrow: Hex; bountyId: string }): Promise<Hex> {
  const { ethereum, from } = await connect();
  const data = encodeFunctionData({
    abi: escrowAbi,
    functionName: "refund",
    args: [bountyKey(input.bountyId)],
  });
  return send(ethereum, { from, to: input.escrow, data });
}

async function connect(): Promise<{ ethereum: EthereumProvider; from: Hex }> {
  const ethereum = window.ethereum;
  if (!ethereum) throw new Error("Connect a wallet that can use Sepolia.");
  const accounts = (await ethereum.request({ method: "eth_requestAccounts" })) as string[];
  const from = accounts[0];
  if (!from) throw new Error("Connect a wallet that can use Sepolia.");
  await ensureSepolia(ethereum);
  return { ethereum, from: from as Hex };
}

async function ensureSepolia(ethereum: EthereumProvider): Promise<void> {
  try {
    await ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xaa36a7" }] });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    if (code !== 4902) throw error;
    await ethereum.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: "0xaa36a7",
          chainName: "Sepolia",
          nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 },
          rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"],
          blockExplorerUrls: ["https://sepolia.etherscan.io"],
        },
      ],
    });
  }
}

async function send(ethereum: EthereumProvider, tx: { from: Hex; to: Hex; data: Hex; value?: Hex }): Promise<Hex> {
  const hash = await ethereum.request({ method: "eth_sendTransaction", params: [tx] });
  if (typeof hash !== "string" || !hash.startsWith("0x")) throw new Error("The wallet did not return a transaction.");
  return hash as Hex;
}

export function walletError(error: unknown): string {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return "The wallet did not finish the transaction.";
}
