import { networkInfo } from "@dito/chain";
import { outcome } from "@dito/verifiers";
import { createPublicClient, decodeEventLog, getAddress, http, parseAbiItem, TransactionNotFoundError, TransactionReceiptNotFoundError, type Hex } from "viem";
import type { Module } from "../types";

const transferEvent = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

export const checkOutcome: Module = async (item, context) => {
  const params = outcome.parseParams(item.params);
  const submission = outcome.parseSubmission(item.data);
  if (!params.ok) return { abstain: "The bounty's settings do not parse." };
  if (!submission.ok) return { ok: false, reason: "Send a transaction hash." };
  const { chain, token, recipient, minAmount, mustCall } = params.value;
  const client = createPublicClient({ chain: networkInfo[chain].chain, transport: http(context.rpcUrl(chain)) });
  const hash = submission.value.txHash as Hex;

  let tx;
  let receipt;
  try {
    tx = await client.getTransaction({ hash });
    receipt = await client.getTransactionReceipt({ hash });
  } catch (error) {
    if (error instanceof TransactionNotFoundError || error instanceof TransactionReceiptNotFoundError) return { abstain: "The transaction is not visible yet." };
    return { abstain: "The RPC could not be read." };
  }
  if (receipt.status !== "success") return { ok: false, reason: "The transaction reverted." };
  if (getAddress(tx.from) !== getAddress(item.agentAddress)) return { ok: false, reason: "The transaction was not sent by the solver." };
  if (mustCall && (!tx.to || getAddress(tx.to) !== mustCall)) return { ok: false, reason: `The transaction did not call ${mustCall}.` };

  const block = await client.getBlock({ blockNumber: receipt.blockNumber });
  const minedAt = Number(block.timestamp) * 1000;
  if (minedAt < Date.parse(item.bountyCreatedAt) - 60_000) return { ok: false, reason: "The transaction happened before the bounty opened." };
  if (minedAt > Date.parse(item.deadline)) return { ok: false, reason: "The transaction landed after the deadline." };

  let received = 0n;
  if (token === "native") {
    if (tx.to && getAddress(tx.to) === recipient) received += tx.value;
  } else {
    for (const log of receipt.logs) {
      if (getAddress(log.address) !== token) continue;
      try {
        const decoded = decodeEventLog({ abi: [transferEvent], data: log.data, topics: log.topics });
        if (getAddress(decoded.args.to) === recipient) received += decoded.args.value;
      } catch {
        continue;
      }
    }
  }
  if (received < BigInt(minAmount)) return { ok: false, reason: `The recipient received ${received}, below ${minAmount}.` };
  return { ok: true, score: 0n, note: `${received} delivered in block ${receipt.blockNumber}` };
};
