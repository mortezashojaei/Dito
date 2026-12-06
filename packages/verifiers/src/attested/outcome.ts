import { getAddress, isAddress, type Address } from "viem";
import { z } from "zod";
import { networks, type Network } from "@dito/chain";
import type { AttestedVerifier } from "../types";
import { fromZod } from "../util";

type Params = { chain: Network; token: "native" | Address; recipient: Address; minAmount: string; mustCall: Address | null };
type Submission = { txHash: `0x${string}` };

/** SAUCE on Hedera testnet, token 0.0.1183558 (6 decimals). */
export const sauceToken = getAddress("0x0000000000000000000000000000000000120f46");

export const outcome: AttestedVerifier<Params, Submission> = {
  id: "outcome",
  runtime: "attested",
  module: "dito:outcome@1",
  family: "outcome",
  title: "Make something happen on chain",
  tagline: "An intent: pay for the result, not the route",
  description:
    "State the result you want: at least this much of a token arriving at an address. Any route, DEX or bridge counts. The verification machine reads the solver's transaction receipt and add up the transfers to the recipient.",
  modes: ["first"],
  scoreLabel: "none",
  fields: [
    { key: "chain", label: "Chain", kind: "select", options: networks.map((value) => ({ value, label: value === "sepolia" ? "Ethereum Sepolia" : "Hedera testnet" })) },
    { key: "token", label: "Token", kind: "text", placeholder: "native or 0x token address", help: "\"native\" for ETH or HBAR (18 decimals over JSON-RPC)." },
    { key: "recipient", label: "Recipient", kind: "address" },
    { key: "minAmount", label: "Minimum received (base units)", kind: "bigint", help: "SAUCE has 6 decimals: 10 SAUCE is 10000000." },
    { key: "mustCall", label: "Must call contract", kind: "address", optional: true, help: "Optional: require the transaction to call this contract." },
  ],
  submission: { format: '{ "txHash": "0x…" } sent by the solver after the bounty opened', example: '{ "txHash": "0xabc…" }' },
  presets: [
    {
      id: "sauce",
      title: "Deliver 10 SAUCE on Hedera",
      note: "Any route from any token",
      params: (context) => ({ chain: "hedera-testnet", token: sauceToken, recipient: context.requester ?? "", minAmount: "10000000", mustCall: "" }),
    },
  ],
  parseParams(raw) {
    const address = z.string().trim().refine((value) => isAddress(value), "Enter an address");
    const parsed = fromZod(
      z
        .object({
          chain: z.enum(networks),
          token: z.union([z.literal("native"), address]),
          recipient: address,
          minAmount: z.coerce.string().regex(/^\d{1,40}$/, "Enter a whole number of base units"),
          mustCall: z.union([address, z.literal(""), z.null()]).optional(),
        })
        .safeParse(raw),
    );
    if (!parsed.ok) return parsed;
    const value = parsed.value;
    return {
      ok: true,
      value: {
        chain: value.chain,
        token: value.token === "native" ? "native" : getAddress(value.token),
        recipient: getAddress(value.recipient),
        minAmount: BigInt(value.minAmount).toString(),
        mustCall: value.mustCall ? getAddress(value.mustCall) : null,
      },
    };
  },
  summarize: (params) => [
    `On ${params.chain === "sepolia" ? "Sepolia" : "Hedera testnet"}: ≥ ${params.minAmount} ${params.token === "native" ? "native units" : `of ${params.token}`} to ${params.recipient}`,
    params.mustCall ? `The transaction must call ${params.mustCall}.` : "Any route counts.",
    "Sent by the solver, after the bounty opened, before the deadline.",
  ],
  files: () => [],
  parseSubmission: (raw) => fromZod(z.object({ txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "Send a transaction hash") }).safeParse(raw)) as never,
};
