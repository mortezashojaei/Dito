import { hederaTestnet } from "@dito/chain";
import {
  associateAbi,
  encodeSwapCall,
  hbarValueWei,
  hederaTokenService,
  sauceToken,
  saucerRouter,
  swapHbar,
  tinybarsPerHbar,
} from "@dito/verifier";
import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";

/**
 * The open bounty is the decision. WHBAR/SAUCE at fee 3000 is the SaucerSwap
 * testnet pool that quotes, so the agent swaps 1 HBAR through that pool.
 * amountOutMinimum stays 0: the bounty checks that the trade happened.
 */
export async function executeSwap(account: PrivateKeyAccount): Promise<Hex> {
  const transport = http(hederaTestnet.rpcUrls.default.http[0]);
  const publicClient = createPublicClient({ chain: hederaTestnet, transport });
  const wallet = createWalletClient({ account, chain: hederaTestnet, transport });

  const associated = await wallet.writeContract({
    address: hederaTokenService,
    abi: associateAbi,
    functionName: "associateToken",
    args: [account.address, sauceToken],
    gas: 800_000n,
  });
  const association = await publicClient.waitForTransactionReceipt({ hash: associated });
  if (association.status !== "success") throw new Error("Could not associate SAUCE.");

  const hash = await wallet.sendTransaction({
    to: saucerRouter,
    data: encodeSwapCall({
      recipient: account.address,
      deadline: BigInt(Math.floor(Date.now() / 1000) + 600),
      amountIn: swapHbar * tinybarsPerHbar,
    }),
    value: hbarValueWei(swapHbar),
    gas: 1_500_000n,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("The swap reverted.");
  return hash;
}
