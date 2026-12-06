import { escrowAbi, networkInfo, type Network } from "@dito/chain";
import type { DitoClient } from "@dito/client";
import type { BountyDetail } from "@dito/model";
import { createPublicClient, createWalletClient, http, toHex, type Hex, type PrivateKeyAccount } from "viem";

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
  const salt = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const encoded = await client.encode(bounty.id, solution, account.address, salt);
  if (!encoded.preview.ok && bounty.verifierId !== "break") throw new Error(encoded.preview.reason ?? "The solution does not pass.");
  if (bounty.mode === "best" && bounty.commitRequired && Date.parse(bounty.deadline) > Date.now()) {
    throw new Error("Best-score commit bounties reveal after the deadline; run the CLI with a state file for those.");
  }
  const { read, write } = clients(account, bounty.network);
  const balance = await read.getBalance({ address: account.address });
  if (balance === 0n) throw new Error(`Fund ${account.address} on ${bounty.network} to pay for gas.`);
  if (encoded.commitRequired) {
    const commit = await write.writeContract({ address: encoded.escrow as Hex, abi: escrowAbi, functionName: "commit", args: [encoded.bountyKey as Hex, encoded.commitment as Hex], gas: gas(bounty.network, 200_000n) });
    const receipt = await read.waitForTransactionReceipt({ hash: commit });
    if (receipt.status !== "success") throw new Error("The commitment reverted.");
    for (let tries = 0; tries < 60 && (await read.getBlockNumber()) <= receipt.blockNumber; tries += 1) await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  const reveal = await write.writeContract({
    address: encoded.escrow as Hex,
    abi: escrowAbi,
    functionName: "submit",
    args: [encoded.bountyKey as Hex, encoded.spec as Hex, account.address, encoded.proof as Hex, salt],
    gas: gas(bounty.network, 3_000_000n),
  });
  const receipt = await read.waitForTransactionReceipt({ hash: reveal });
  await client.sync(bounty.id, reveal);
  if (receipt.status !== "success") throw new Error("The escrow refused the proof.");
  return reveal;
}
