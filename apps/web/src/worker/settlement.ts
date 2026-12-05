import {
  approvalMatches,
  bountyKey,
  deadlineSeconds,
  escrowAbi,
  hederaTestnet,
  memoryChainId,
  rewardAddress,
  rewardWei,
  sepolia,
  signClaim,
  type ClaimMessage,
} from "@dito/chain";
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  getAddress,
  http,
  isAddress,
  TransactionReceiptNotFoundError,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { sepolia as sepoliaChain } from "viem/chains";
import type { Bounty, RewardNetwork } from "@dito/model";
import type { Env } from "./env";
import { resolveAgent } from "./ens";
import { agentEnsName, applyPayment, applyRefund, getOwnedBounty, notePayoutReverted, setClaimTx, winnerSubmission, fundedWithoutPayment } from "./records";

export type FundingProof = { ok: true; txHash: string; requester: string } | { ok: false; reason: string };

const localRequester = getAddress("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

export type Chain = {
  mode: "memory" | "sepolia" | "hedera";
  ready: boolean;
  chainId: number;
  escrowAddress: Address | null;
  verifierAddress: Address | null;
  rpcUrl: string | null;
  account: PrivateKeyAccount | null;
};

type PaymentView = { state: "paid"; solver: Address } | { state: "pending" } | { state: "reverted" };

type MemoryRow = {
  bounty_key: string;
  requester: string;
  verifier: string;
  amount: string;
  deadline: number;
  settled: number;
  solver: string | null;
  submission_id: string | null;
  fund_tx: string;
  settle_tx: string | null;
  settle_kind: string | null;
};

export function readChain(env: Env): Chain {
  const mode = env.CHAIN_MODE === "memory" ? "memory" : "sepolia";
  let account: PrivateKeyAccount | null = null;
  if (env.VERIFIER_PRIVATE_KEY) {
    try {
      account = privateKeyToAccountSafe(env.VERIFIER_PRIVATE_KEY);
    } catch {
      account = null;
    }
  }
  const escrowAddress = env.ESCROW_ADDRESS && isAddress(env.ESCROW_ADDRESS) ? getAddress(env.ESCROW_ADDRESS) : null;
  const rpcUrl = env.SEPOLIA_RPC_URL || sepolia.rpcUrl;
  return {
    mode,
    ready: Boolean(account && escrowAddress && (mode === "memory" || rpcUrl)),
    chainId: mode === "memory" ? memoryChainId : sepolia.chainId,
    escrowAddress,
    verifierAddress: account?.address ?? null,
    rpcUrl: mode === "sepolia" ? rpcUrl : null,
    account,
  };
}

export function readHedera(env: Env): Chain {
  let account: PrivateKeyAccount | null = null;
  if (env.HEDERA_PRIVATE_KEY) {
    try {
      account = privateKeyToAccountSafe(env.HEDERA_PRIVATE_KEY);
    } catch {
      account = null;
    }
  }
  const escrowAddress = env.HEDERA_ESCROW_ADDRESS && isAddress(env.HEDERA_ESCROW_ADDRESS) ? getAddress(env.HEDERA_ESCROW_ADDRESS) : null;
  const rpcUrl = env.HEDERA_RPC_URL || hederaTestnet.rpcUrls.default.http[0];
  return {
    mode: "hedera",
    ready: Boolean(account && escrowAddress && rpcUrl),
    chainId: hederaTestnet.id,
    escrowAddress,
    verifierAddress: account?.address ?? null,
    rpcUrl,
    account,
  };
}

export function chainFor(env: Env, network: RewardNetwork): Chain {
  return network === "hedera-testnet" ? readHedera(env) : readChain(env);
}

export function publicChain(chain: Chain) {
  return {
    mode: chain.mode,
    ready: chain.ready,
    chainId: chain.chainId,
    escrowAddress: chain.escrowAddress,
    verifierAddress: chain.verifierAddress,
  };
}

export function publicConfig(env: Env) {
  const hedera = readHedera(env);
  return {
    ...publicChain(readChain(env)),
    hedera: {
      ready: hedera.ready,
      chainId: hedera.chainId,
      escrowAddress: hedera.escrowAddress,
      verifierAddress: hedera.verifierAddress,
    },
  };
}

export async function simulateFunding(env: Env, bounty: Bounty): Promise<FundingProof> {
  const chain = readChain(env);
  if (chain.mode !== "memory" || !chain.ready || !chain.verifierAddress) {
    return { ok: false, reason: "Local funding is not enabled." };
  }
  const key = bountyKey(bounty.id);
  const existing = await env.DB.prepare("SELECT fund_tx, settled FROM memory_escrow WHERE bounty_key = ?")
    .bind(key)
    .first<{ fund_tx: string; settled: number }>();
  if (existing?.settled) return { ok: false, reason: "This bounty is already settled." };
  const txHash = existing?.fund_tx ?? randomTx();
  if (!existing) {
    await env.DB.prepare(
      `INSERT INTO memory_escrow (bounty_key, requester, verifier, amount, deadline, settled, fund_tx)
       VALUES (?, ?, ?, ?, ?, 0, ?)`,
    )
      .bind(key, localRequester, chain.verifierAddress, rewardWei(bounty.rewardAmount).toString(), deadlineSeconds(bounty.deadline), txHash)
      .run();
  }
  return { ok: true, txHash, requester: localRequester };
}

export async function confirmLiveFunding(
  env: Env,
  bounty: Bounty,
  txHash: Hex,
  escrowAddress?: Address,
): Promise<FundingProof> {
  const chain = chainFor(env, bounty.rewardNetwork);
  if (escrowAddress) chain.escrowAddress = escrowAddress;
  const networkName = chain.mode === "hedera" ? "Hedera" : "Sepolia";
  if (chain.mode === "memory" || !chain.ready || !chain.escrowAddress || !chain.verifierAddress || !bounty.verifierAddress) {
    return { ok: false, reason: `${networkName} escrow is not configured.` };
  }
  const receipt = await liveReceipt(chain, txHash);
  if (!receipt) return { ok: false, reason: `That transaction is not on ${networkName} yet.` };
  if (receipt.status !== "success") return { ok: false, reason: "The funding transaction failed." };

  const funded = fundingEvent(receipt, chain.escrowAddress);
  if (!funded) return { ok: false, reason: "The transaction does not fund this bounty." };
  const expectedKey = bountyKey(bounty.id);
  // Hedera contract events use tinybars (8 decimals); JSON-RPC transaction
  // values use weibars (18 decimals). Normalize the receipt, not the payment.
  const rpcAmount = chain.mode === "hedera" ? funded.amount * 10_000_000_000n : funded.amount;
  const amountMatches = rpcAmount === rewardWei(bounty.rewardAmount);
  const deadlineMatches = Number(funded.deadline) === deadlineSeconds(bounty.deadline);
  const verifierMatches = funded.verifier.toLowerCase() === bounty.verifierAddress.toLowerCase();
  const bountyMatches = funded.bountyId.toLowerCase() === expectedKey.toLowerCase();
  if (!amountMatches || !deadlineMatches || !verifierMatches || !bountyMatches) {
    return { ok: false, reason: "The amount, deadline, or verifier does not match the payment session." };
  }
  return { ok: true, txHash: txHash.toLowerCase(), requester: getAddress(funded.requester) };
}

export async function simulateRefund(env: Env, bounty: Bounty): Promise<{ ok: true } | { ok: false; reason: string }> {
  const chain = readChain(env);
  if (chain.mode !== "memory") return { ok: false, reason: "Send the Sepolia refund transaction." };
  if (bounty.status !== "funded") return { ok: false, reason: "This bounty cannot be refunded." };
  const now = Math.floor(Date.now() / 1000);
  if (deadlineSeconds(bounty.deadline) > now) return { ok: false, reason: "The deadline has not passed." };
  const row = await memoryRow(env.DB, bountyKey(bounty.id));
  if (!row) return { ok: false, reason: "This bounty is not funded on the local chain." };
  if (row.settled) return { ok: false, reason: "This bounty is already settled." };
  if (row.deadline > now) return { ok: false, reason: "The deadline has not passed." };
  const txHash = randomTx();
  await env.DB.prepare("UPDATE memory_escrow SET settled = 1, settle_tx = ?, settle_kind = 'refunded' WHERE bounty_key = ? AND settled = 0")
    .bind(txHash, row.bounty_key)
    .run();
  return applyRefund(env.DB, { bountyId: bounty.id, txHash });
}

export async function confirmLiveRefund(
  env: Env,
  bounty: Bounty,
  txHash: Hex,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const chain = chainFor(env, bounty.rewardNetwork);
  const networkName = chain.mode === "hedera" ? "Hedera" : "Sepolia";
  if (chain.mode === "memory" || !chain.ready || !chain.escrowAddress) return { ok: false, reason: `${networkName} escrow is not configured.` };
  if (bounty.status === "refunded" && bounty.refundTx?.toLowerCase() === txHash.toLowerCase()) return { ok: true };
  if (bounty.status !== "funded") return { ok: false, reason: "This bounty cannot be refunded." };
  const receipt = await liveReceipt(chain, txHash);
  if (!receipt) return { ok: false, reason: `That transaction is not on ${networkName} yet.` };
  if (receipt.status !== "success") return { ok: false, reason: "The refund transaction failed." };
  const refunded = refundEvent(receipt, chain.escrowAddress);
  if (!refunded || refunded.bountyId.toLowerCase() !== bountyKey(bounty.id).toLowerCase()) {
    return { ok: false, reason: "The transaction does not refund this bounty." };
  }
  return applyRefund(env.DB, { bountyId: bounty.id, txHash });
}

export async function confirmPayout(env: Env, bountyId: string): Promise<void> {
  const bounty = await getOwnedBounty(env.DB, bountyId);
  if (!bounty) return;
  if (bounty.status === "paid") {
    if (bounty.claimTx) await applyPayment(env.DB, { bountyId, txHash: bounty.claimTx });
    return;
  }
  if (bounty.status !== "funded") return;

  let claimTx = bounty.claimTx;
  if (!claimTx) {
    if (!bounty.winnerSubmissionId) return;
    const winner = await winnerSubmission(env.DB, bounty.winnerSubmissionId);
    if (!winner) return;
    const ensName = await agentEnsName(env.DB, winner.agentAddress);
    const resolved = ensName ? await resolveAgent(env, ensName, bounty.rewardNetwork) : null;
    const payee = rewardAddress({
      ensName,
      signedAddress: getAddress(winner.agentAddress),
      resolvedAddress: resolved,
    });
    if (!payee) return;
    claimTx = await submitClaim(
      env,
      {
        bountyId: bountyKey(bounty.id),
        submissionId: winner.artifactHash as Hex,
        solver: payee,
      },
      bounty.rewardNetwork,
    );
    await setClaimTx(env.DB, bounty.id, claimTx);
  }

  const payment = await readPayment(env, claimTx as Hex, bountyKey(bounty.id), bounty.rewardNetwork);
  if (payment.state === "paid") await applyPayment(env.DB, { bountyId, txHash: claimTx });
  if (payment.state === "reverted") await notePayoutReverted(env.DB, bountyId, claimTx);
}

export async function confirmOutstanding(env: Env): Promise<void> {
  if (!readChain(env).ready && !readHedera(env).ready) return;
  const ids = await fundedWithoutPayment(env.DB);
  for (const id of ids) {
    try {
      await confirmPayout(env, id);
    } catch (error) {
      console.error(error);
    }
  }
}

async function submitClaim(env: Env, message: ClaimMessage, network: RewardNetwork): Promise<Hex> {
  const chain = chainFor(env, network);
  if (!chain.ready || !chain.account || !chain.escrowAddress) throw new Error("Escrow is not ready.");
  const signature = await signClaim(chain.account, chain.chainId, chain.escrowAddress, message);
  const matches = await approvalMatches({
    chainId: chain.chainId,
    escrowAddress: chain.escrowAddress,
    verifierAddress: chain.account.address,
    message,
    signature,
  });
  if (!matches) throw new Error("The approval signature does not match this escrow.");
  if (chain.mode === "memory") return settleMemory(env, chain, message, signature);
  return sendClaim(chain, message, signature);
}

async function settleMemory(env: Env, chain: Chain, message: ClaimMessage, signature: Hex): Promise<Hex> {
  const row = await memoryRow(env.DB, message.bountyId);
  if (!row || !chain.escrowAddress || !chain.verifierAddress) throw new Error("This bounty is not funded on the local chain.");
  if (row.settled) {
    if (row.settle_kind === "paid" && row.solver?.toLowerCase() === message.solver.toLowerCase() && row.submission_id === message.submissionId && row.settle_tx) {
      return row.settle_tx as Hex;
    }
    throw new Error("This bounty is already settled.");
  }
  const matches = await approvalMatches({
    chainId: chain.chainId,
    escrowAddress: chain.escrowAddress,
    verifierAddress: chain.verifierAddress,
    message,
    signature,
  });
  if (!matches) throw new Error("The approval signature does not match this escrow.");
  const txHash = randomTx();
  const result = await env.DB.prepare(
    `UPDATE memory_escrow SET settled = 1, solver = ?, submission_id = ?, settle_tx = ?, settle_kind = 'paid'
     WHERE bounty_key = ? AND settled = 0`,
  )
    .bind(message.solver, message.submissionId, txHash, message.bountyId)
    .run();
  if ((result.meta.changes ?? 0) === 0) return settleMemory(env, chain, message, signature);
  return txHash;
}

async function readPayment(env: Env, txHash: Hex, bountyId: Hex, network: RewardNetwork): Promise<PaymentView> {
  const chain = chainFor(env, network);
  if (chain.mode === "memory") {
    const row = await env.DB.prepare("SELECT bounty_key, solver, settle_kind FROM memory_escrow WHERE settle_tx = ?")
      .bind(txHash)
      .first<{ bounty_key: string; solver: string | null; settle_kind: string | null }>();
    if (!row) return { state: "pending" };
    if (row.settle_kind !== "paid" || !row.solver || row.bounty_key.toLowerCase() !== bountyId.toLowerCase()) return { state: "reverted" };
    return { state: "paid", solver: getAddress(row.solver) };
  }
  if (!chain.escrowAddress) return { state: "pending" };
  const receipt = await liveReceipt(chain, txHash);
  if (!receipt) return { state: "pending" };
  if (receipt.status !== "success") return { state: "reverted" };
  const paid = paidEvent(receipt, chain.escrowAddress);
  if (!paid || paid.bountyId.toLowerCase() !== bountyId.toLowerCase()) return { state: "reverted" };
  return { state: "paid", solver: getAddress(paid.solver) };
}

async function sendClaim(chain: Chain, message: ClaimMessage, signature: Hex): Promise<Hex> {
  if (!chain.account || !chain.escrowAddress || !chain.rpcUrl) throw new Error("Escrow is not ready.");
  const viemChain = chain.mode === "hedera" ? hederaTestnet : sepoliaChain;
  const wallet = createWalletClient({ account: chain.account, chain: viemChain, transport: http(chain.rpcUrl) });
  return wallet.writeContract({
    address: chain.escrowAddress,
    abi: escrowAbi,
    functionName: "claim",
    args: [message.bountyId, message.submissionId, message.solver, signature],
    gas: chain.mode === "hedera" ? 400_000n : undefined,
  });
}

function liveClient(chain: Chain) {
  const viemChain = chain.mode === "hedera" ? hederaTestnet : sepoliaChain;
  return createPublicClient({ chain: viemChain, transport: http(chain.rpcUrl ?? viemChain.rpcUrls.default.http[0]) });
}

async function liveReceipt(chain: Chain, txHash: Hex) {
  try {
    return await liveClient(chain).getTransactionReceipt({ hash: txHash });
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  }
}

function fundingEvent(receipt: Awaited<ReturnType<typeof liveReceipt>>, escrow: Address) {
  const decoded = findEvent(receipt, escrow, "Funded");
  return decoded?.eventName === "Funded" ? decoded.args : null;
}

function paidEvent(receipt: Awaited<ReturnType<typeof liveReceipt>>, escrow: Address) {
  const decoded = findEvent(receipt, escrow, "Paid");
  return decoded?.eventName === "Paid" ? decoded.args : null;
}

function refundEvent(receipt: Awaited<ReturnType<typeof liveReceipt>>, escrow: Address) {
  const decoded = findEvent(receipt, escrow, "Refunded");
  return decoded?.eventName === "Refunded" ? decoded.args : null;
}

function findEvent<Name extends "Funded" | "Paid" | "Refunded">(
  receipt: Awaited<ReturnType<typeof liveReceipt>>,
  escrow: Address,
  name: Name,
) {
  if (!receipt) return null;
  for (const log of receipt.logs) {
    if (getAddress(log.address) !== escrow) continue;
    try {
      const decoded = decodeEventLog({ abi: escrowAbi, data: log.data, topics: log.topics });
      if (decoded.eventName === name) return decoded;
    } catch {
      continue;
    }
  }
  return null;
}

async function memoryRow(db: D1Database, bountyKeyValue: string): Promise<MemoryRow | null> {
  return db.prepare("SELECT * FROM memory_escrow WHERE bounty_key = ?").bind(bountyKeyValue).first<MemoryRow>();
}

function randomTx(): Hex {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `0x${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function privateKeyToAccountSafe(value: string): PrivateKeyAccount {
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) throw new Error("Invalid key");
  return privateKeyToAccount(value as Hex);
}
