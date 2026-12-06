import { escrowAbi, networkInfo, type Network } from "@dito/chain";
import type { DitoClient } from "@dito/client";
import type { BountyDetail } from "@dito/model";
import { createPublicClient, createWalletClient, formatEther, http, keccak256, type Hex, type PrivateKeyAccount } from "viem";

export function rpcUrl(network: Network): string {
  return (network === "sepolia" ? process.env.SEPOLIA_RPC_URL : process.env.HEDERA_RPC_URL) || networkInfo[network].chain.rpcUrls.default.http[0];
}

export function clients(account: PrivateKeyAccount, network: Network) {
  const chain = networkInfo[network].chain;
  const transport = http(rpcUrl(network));
  return { chain, read: createPublicClient({ chain, transport }), write: createWalletClient({ account, chain, transport }) };
}

const gas = (network: Network, amount: bigint) => (network === "hedera-testnet" ? amount : undefined);

/**
 * Submits a solution straight to the escrow: commit, wait a block, reveal. No Dito server takes part;
 * the API only encodes the bytes and is told afterwards so it can show the result.
 */
export async function submitOnchain(client: DitoClient, bounty: BountyDetail, solution: unknown): Promise<string> {
  const account = client.account as PrivateKeyAccount;
  // The same secret salt on every run, so a retry finds its earlier commitment instead of paying for a new one.
  const salt = keccak256(await account.signMessage({ message: `Dito commit salt for bounty ${bounty.id}` }));
  const encoded = await client.encode(bounty.id, solution, account.address, salt);
  if (!encoded.preview.ok && bounty.verifierId !== "break") throw new Error(encoded.preview.reason ?? "The solution does not pass.");
  if (bounty.mode === "best" && bounty.commitRequired && Date.parse(bounty.deadline) > Date.now()) {
    throw new Error("Best-score commit bounties reveal after the deadline; run the CLI with a state file for those.");
  }
  const { read, write } = clients(account, bounty.network);
  const hedera = bounty.network === "hedera-testnet";
  const gasPrice = await read.getGasPrice();
  const balance = await read.getBalance({ address: account.address });
  if (balance === 0n) throw new Error(`Fund ${account.address} on ${bounty.network} to pay for gas.`);
  const escrow = encoded.escrow as Hex;
  const bountyKey = encoded.bountyKey as Hex;

  if (encoded.commitRequired) {
    const committed = await read.readContract({ address: escrow, abi: escrowAbi, functionName: "commits", args: [bountyKey, encoded.commitment as Hex] });
    if (!committed) {
      // Hedera charges for most of the gas limit up front, so do not commit without enough left to reveal.
      if (hedera) needs(balance, gasPrice * (commitGas + revealFloor), account.address);
      const commit = await write.writeContract({ address: escrow, abi: escrowAbi, functionName: "commit", args: [bountyKey, encoded.commitment as Hex], gas: gas(bounty.network, commitGas) });
      const receipt = await read.waitForTransactionReceipt({ hash: commit });
      if (receipt.status !== "success") throw new Error("The commitment reverted.");
      for (let tries = 0; tries < 60 && (await read.getBlockNumber()) <= receipt.blockNumber; tries += 1) await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  const call = { address: escrow, abi: escrowAbi, functionName: "submit", args: [bountyKey, encoded.spec as Hex, account.address, encoded.proof as Hex, salt] } as const;
  let limit: bigint | undefined;
  if (hedera) {
    const estimate = await read.estimateContractGas({ ...call, account }).catch(() => null);
    limit = estimate ? (estimate * 13n) / 10n : revealCeiling;
    needs(await read.getBalance({ address: account.address }), gasPrice * limit, account.address);
  }
  const reveal = await write.writeContract({ ...call, gas: limit });
  const receipt = await read.waitForTransactionReceipt({ hash: reveal });
  await client.sync(bounty.id, reveal);
  if (receipt.status !== "success") throw new Error("The escrow refused the proof.");
  return reveal;
}

const commitGas = 200_000n;
/** Hedera only: the least a reveal is assumed to need before committing, and the limit when it cannot be estimated. */
const revealFloor = 600_000n;
const revealCeiling = 3_000_000n;

function needs(balance: bigint, cost: bigint, address: string) {
  if (balance < cost) throw new Error(`${address} holds ${formatEther(balance)} and needs about ${formatEther(cost)} for gas.`);
}
