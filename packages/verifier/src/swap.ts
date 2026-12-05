import {
  decodeFunctionData,
  encodeFunctionData,
  encodePacked,
  getAddress,
  type Address,
  type Hex,
} from "viem";

/** SaucerSwap V2 SwapRouter on Hedera testnet, contract `0.0.1414040`. */
export const saucerRouter = getAddress("0x0000000000000000000000000000000000159398");
/** WHBAR HTS token `0.0.15058`. */
export const whbarToken = getAddress("0x0000000000000000000000000000000000003ad2");
/** SAUCE HTS token `0.0.1183558`. */
export const sauceToken = getAddress("0x0000000000000000000000000000000000120f46");
/** Hedera token service precompile. */
export const hederaTokenService = getAddress("0x0000000000000000000000000000000000000167");

export const swapFee = 3000;
/** The bounty pays only if the solver swaps at least this many whole HBAR. */
export const swapHbar = 1n;
export const tinybarsPerHbar = 100_000_000n;
/** JSON-RPC reports HBAR with 18 decimals. One tinybar is 10^10 of those units. */
export const weiPerTinybar = 10_000_000_000n;

export const swapRouterAbi = [
  {
    type: "function",
    name: "exactInput",
    stateMutability: "payable",
    inputs: [
      {
        name: "params",
        type: "tuple",
        components: [
          { name: "path", type: "bytes" },
          { name: "recipient", type: "address" },
          { name: "deadline", type: "uint256" },
          { name: "amountIn", type: "uint256" },
          { name: "amountOutMinimum", type: "uint256" },
        ],
      },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
  {
    type: "function",
    name: "refundETH",
    stateMutability: "payable",
    inputs: [],
    outputs: [],
  },
  {
    type: "function",
    name: "multicall",
    stateMutability: "payable",
    inputs: [{ name: "data", type: "bytes[]" }],
    outputs: [{ name: "results", type: "bytes[]" }],
  },
] as const;

export const associateAbi = [
  {
    type: "function",
    name: "associateToken",
    stateMutability: "nonpayable",
    inputs: [
      { name: "account", type: "address" },
      { name: "token", type: "address" },
    ],
    outputs: [{ name: "responseCode", type: "int64" }],
  },
] as const;

export function hbarValueWei(hbar: bigint): bigint {
  return hbar * tinybarsPerHbar * weiPerTinybar;
}

export function swapPath(): Hex {
  return encodePacked(["address", "uint24", "address"], [whbarToken, swapFee, sauceToken]);
}

export function swapTaskText(): string {
  return JSON.stringify({
    router: saucerRouter,
    tokenIn: whbarToken,
    tokenOut: sauceToken,
    fee: swapFee,
    hbar: swapHbar.toString(),
  });
}

export type SwapTransaction = {
  from: Address;
  to: Address | null;
  value: bigint;
  input: Hex;
  status: "success" | "reverted";
};

export function submissionTxHash(artifact: Uint8Array): Hex | null {
  const text = new TextDecoder().decode(artifact).trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(text)) return null;
  return text as Hex;
}

export function encodeSwapCall(input: { recipient: Address; deadline: bigint; amountIn: bigint; amountOutMinimum?: bigint }): Hex {
  const exact = encodeFunctionData({
    abi: swapRouterAbi,
    functionName: "exactInput",
    args: [
      {
        path: swapPath(),
        recipient: input.recipient,
        deadline: input.deadline,
        amountIn: input.amountIn,
        amountOutMinimum: input.amountOutMinimum ?? 0n,
      },
    ],
  });
  const refund = encodeFunctionData({ abi: swapRouterAbi, functionName: "refundETH" });
  return encodeFunctionData({ abi: swapRouterAbi, functionName: "multicall", args: [[exact, refund]] });
}

export function verifySwap(
  tx: SwapTransaction,
  solver: Address,
): { ok: true } | { ok: false; reason: string } {
  if (tx.status !== "success") return { ok: false, reason: "The swap transaction reverted." };
  if (!tx.to || getAddress(tx.to) !== saucerRouter) {
    return { ok: false, reason: "The transaction did not call the SaucerSwap router." };
  }
  if (getAddress(tx.from) !== getAddress(solver)) return { ok: false, reason: "The swap was not sent by this solver." };
  if (tx.value < hbarValueWei(swapHbar)) return { ok: false, reason: "The swap sent less than 1 HBAR." };

  const parsed = readExactInput(tx.input);
  if (!parsed) return { ok: false, reason: "The transaction is not a WHBAR to SAUCE swap." };
  if (parsed.amountIn < swapHbar * tinybarsPerHbar) return { ok: false, reason: "The swap sent less than 1 HBAR." };
  if (parsed.path.toLowerCase() !== swapPath().toLowerCase()) {
    return { ok: false, reason: "The swap did not trade WHBAR for SAUCE." };
  }
  return { ok: true };
}

function readExactInput(input: Hex): { path: Hex; amountIn: bigint } | null {
  try {
    const decoded = decodeFunctionData({ abi: swapRouterAbi, data: input });
    if (decoded.functionName !== "multicall") return null;
    for (const call of decoded.args[0]) {
      const inner = decodeFunctionData({ abi: swapRouterAbi, data: call });
      if (inner.functionName !== "exactInput") continue;
      return { path: inner.args[0].path, amountIn: inner.args[0].amountIn };
    }
  } catch {
    return null;
  }
  return null;
}
