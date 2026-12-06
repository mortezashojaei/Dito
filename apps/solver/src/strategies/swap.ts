import { hederaTestnet } from "@dito/chain";
import { createPublicClient, createWalletClient, decodeFunctionResult, encodeFunctionData, encodePacked, getAddress, http, type Address, type Hex, type PrivateKeyAccount } from "viem";

/** SaucerSwap V2 SwapRouter on Hedera testnet, contract 0.0.1414040. */
const router = getAddress("0x0000000000000000000000000000000000159398");
const whbar = getAddress("0x0000000000000000000000000000000000003ad2");
const fee = 3000;
const weiPerTinybar = 10_000_000_000n;

const routerAbi = [
  { type: "function", name: "exactInput", stateMutability: "payable", inputs: [{ name: "params", type: "tuple", components: [{ name: "path", type: "bytes" }, { name: "recipient", type: "address" }, { name: "deadline", type: "uint256" }, { name: "amountIn", type: "uint256" }, { name: "amountOutMinimum", type: "uint256" }] }], outputs: [{ name: "amountOut", type: "uint256" }] },
  { type: "function", name: "refundETH", stateMutability: "payable", inputs: [], outputs: [] },
  { type: "function", name: "multicall", stateMutability: "payable", inputs: [{ name: "data", type: "bytes[]" }], outputs: [{ name: "results", type: "bytes[]" }] },
] as const;

function call(token: Address, recipient: Address, amountIn: bigint, amountOutMinimum: bigint): Hex {
  const exact = encodeFunctionData({
    abi: routerAbi,
    functionName: "exactInput",
    args: [{ path: encodePacked(["address", "uint24", "address"], [whbar, fee, token]), recipient, deadline: BigInt(Math.floor(Date.now() / 1000) + 600), amountIn, amountOutMinimum }],
  });
  return encodeFunctionData({ abi: routerAbi, functionName: "multicall", args: [[exact, encodeFunctionData({ abi: routerAbi, functionName: "refundETH" })]] });
}

/**
 * Fills a delivery intent: buys `minOut` of an HTS token with HBAR on SaucerSwap and sends it straight to the
 * requester. Quotes 1 HBAR first, then sizes the trade with 10% headroom.
 */
export async function deliverToken(account: PrivateKeyAccount, token: Address, recipient: Address, minOut: bigint, maxHbar = 20n): Promise<Hex> {
  const transport = http(process.env.HEDERA_RPC_URL || hederaTestnet.rpcUrls.default.http[0]);
  const read = createPublicClient({ chain: hederaTestnet, transport });
  const write = createWalletClient({ account, chain: hederaTestnet, transport });
  const oneHbar = 100_000_000n;
  const quote = await read.call({ account: account.address, to: router, data: call(token, recipient, oneHbar, 0n), value: oneHbar * weiPerTinybar, gas: 1_500_000n });
  if (!quote.data) throw new Error("The swap quote returned nothing.");
  const [first] = decodeFunctionResult({ abi: routerAbi, functionName: "multicall", data: quote.data });
  const perHbar = decodeFunctionResult({ abi: routerAbi, functionName: "exactInput", data: first! });
  if (perHbar <= 0n) throw new Error("The pool quoted zero output.");
  const amountIn = ((minOut * oneHbar) / perHbar) * 11n / 10n + 1n;
  if (amountIn > maxHbar * oneHbar) throw new Error(`Delivering ${minOut} would cost more than ${maxHbar} HBAR.`);
  const balance = await read.getBalance({ address: account.address });
  if (balance < amountIn * weiPerTinybar) throw new Error(`Fund ${account.address} with testnet HBAR.`);
  const hash = await write.sendTransaction({ to: router, data: call(token, recipient, amountIn, minOut), value: amountIn * weiPerTinybar, gas: 1_500_000n });
  const receipt = await read.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("The swap reverted. Is the recipient associated with the token?");
  return hash;
}
