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
  swapRouterAbi,
} from "@dito/verifier";
import { decodeFunctionResult, createPublicClient, createWalletClient, http, type Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";

/** Both strategies use the verifier-required testnet route. The simulated
 * strategy additionally enforces a minimum output derived from eth_call. */
export async function executeSwap(account: PrivateKeyAccount, strategy: "direct" | "simulated" = "direct"): Promise<Hex> {
  const transport = http(hederaTestnet.rpcUrls.default.http[0]);
  const publicClient = createPublicClient({ chain: hederaTestnet, transport });
  const wallet = createWalletClient({ account, chain: hederaTestnet, transport });

  const balance = await publicClient.getBalance({ address: account.address });
  if (balance <= hbarValueWei(swapHbar)) {
    throw new Error(`Fund ${account.address} with testnet HBAR: the swap needs 1 HBAR plus fees.`);
  }

  const associated = await wallet.writeContract({
    address: hederaTokenService,
    abi: associateAbi,
    functionName: "associateToken",
    args: [account.address, sauceToken],
    gas: 800_000n,
  });
  const association = await publicClient.waitForTransactionReceipt({ hash: associated });
  if (association.status !== "success") throw new Error("Could not associate SAUCE.");

  const input = {
    recipient: account.address,
    deadline: BigInt(Math.floor(Date.now() / 1000) + 600),
    amountIn: swapHbar * tinybarsPerHbar,
  };
  let data = encodeSwapCall(input);
  if (strategy === "simulated") {
    const simulation = await publicClient.call({
      account: account.address, to: saucerRouter, data, value: hbarValueWei(swapHbar), gas: 1_500_000n,
    });
    if (!simulation.data) throw new Error("Swap simulation returned no output.");
    const results = decodeFunctionResult({ abi: swapRouterAbi, functionName: "multicall", data: simulation.data });
    if (!results[0]) throw new Error("Swap simulation returned no trade result.");
    const quoted = decodeFunctionResult({ abi: swapRouterAbi, functionName: "exactInput", data: results[0] });
    data = encodeSwapCall({ ...input, amountOutMinimum: minimumSwapOutput(quoted) });
  }
  const hash = await wallet.sendTransaction({
    to: saucerRouter, data, value: hbarValueWei(swapHbar), gas: 1_500_000n,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("The swap reverted.");
  return hash;
}

export function minimumSwapOutput(quoted: bigint): bigint {
  if (quoted <= 0n) throw new Error("Swap simulation quoted zero output.");
  // Round up so even a one-unit quote cannot silently disable protection.
  return (quoted * 99n + 99n) / 100n;
}
