import { escrowAbi, eventAmountToWei, modeIndex, rewardWei, type Network } from "@dito/chain";
import type { CheckoutSession } from "@dito/model";
import { decodeEventLog, getAddress, keccak256, TransactionReceiptNotFoundError, zeroHash, type Address, type Hex } from "viem";
import { publicClient, walletClient, type NetworkRuntime } from "./chains";
import type { BountyRow } from "./store";

/** The local requester used when the escrow is simulated (public Anvil account #1). */
export const localRequester = getAddress("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

export type EscrowOutcome =
  | { kind: "paid"; txHash: string }
  | { kind: "accepted"; txHash: string }
  | { kind: "pending"; txHash: string }
  | { kind: "rejected"; reason: string };

// Simulated escrow ------------------------------------------------------------------
// Mirrors DitoEscrow's rules so local development behaves like the contract.

type MemoryState = {
  requester: string;
  amountWei: string;
  verifier: string;
  specHash: string;
  deadline: number;
  revealWindow: number;
  mode: "first" | "best";
  status: "open" | "paid" | "refunded";
  bestSolver: string | null;
  bestScore: string | null;
};

export function randomTx(): Hex {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `0x${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

async function memoryState(db: D1Database, key: string): Promise<MemoryState | null> {
  const row = await db.prepare("SELECT state_json FROM memory_escrow WHERE bounty_key = ?").bind(key).first<{ state_json: string }>();
  return row ? (JSON.parse(row.state_json) as MemoryState) : null;
}

async function saveMemory(db: D1Database, key: string, state: MemoryState): Promise<void> {
  await db.prepare("INSERT INTO memory_escrow (bounty_key, state_json) VALUES (?, ?) ON CONFLICT(bounty_key) DO UPDATE SET state_json = excluded.state_json").bind(key, JSON.stringify(state)).run();
}

export async function memoryFund(db: D1Database, session: CheckoutSession): Promise<{ txHash: string; requester: string }> {
  const existing = await memoryState(db, session.bountyKey);
  if (!existing) {
    await saveMemory(db, session.bountyKey, {
      requester: localRequester,
      amountWei: rewardWei(session.rewardAmount).toString(),
      verifier: session.verifierAddress,
      specHash: session.specHash,
      deadline: session.deadlineSeconds,
      revealWindow: session.revealWindow,
      mode: session.mode,
      status: "open",
      bestSolver: null,
      bestScore: null,
    });
  }
  return { txHash: randomTx(), requester: localRequester };
}

export async function memorySubmit(db: D1Database, bounty: BountyRow, solver: string, score: bigint): Promise<EscrowOutcome> {
  const state = await memoryState(db, bounty.bounty_key);
  if (!state || state.status !== "open") return { kind: "rejected", reason: "The bounty is not open." };
  const now = Math.floor(Date.now() / 1000);
  if (now >= state.deadline + state.revealWindow) return { kind: "rejected", reason: "The bounty has closed." };
  if (state.mode === "first") {
    await saveMemory(db, bounty.bounty_key, { ...state, status: "paid", bestSolver: solver, bestScore: score.toString() });
    return { kind: "paid", txHash: randomTx() };
  }
  if (state.bestSolver && score >= BigInt(state.bestScore!)) return { kind: "rejected", reason: `Not better than the current best (${state.bestScore}).` };
  await saveMemory(db, bounty.bounty_key, { ...state, bestSolver: solver, bestScore: score.toString() });
  return { kind: "accepted", txHash: randomTx() };
}

export async function memoryClose(db: D1Database, bounty: BountyRow, action: "finalize" | "refund"): Promise<EscrowOutcome> {
  const state = await memoryState(db, bounty.bounty_key);
  if (!state || state.status !== "open") return { kind: "rejected", reason: "The bounty is not open." };
  if (Math.floor(Date.now() / 1000) < state.deadline + state.revealWindow) return { kind: "rejected", reason: "The bounty has not closed yet." };
  if (action === "finalize") {
    if (!state.bestSolver) return { kind: "rejected", reason: "There is no accepted proof to pay." };
    await saveMemory(db, bounty.bounty_key, { ...state, status: "paid" });
    return { kind: "paid", txHash: randomTx() };
  }
  if (state.bestSolver) return { kind: "rejected", reason: "A proof was accepted, so the reward goes to its solver." };
  await saveMemory(db, bounty.bounty_key, { ...state, status: "refunded" });
  return { kind: "paid", txHash: randomTx() };
}

// Live escrow -----------------------------------------------------------------------

async function receipt(runtime: NetworkRuntime, hash: Hex) {
  try {
    return await publicClient(runtime).getTransactionReceipt({ hash });
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  }
}

type EscrowEvent = ReturnType<typeof decodeEventLog<typeof escrowAbi>>;

export async function escrowEvents(runtime: NetworkRuntime, hash: Hex): Promise<{ status: "missing" | "reverted" | "success"; events: EscrowEvent[]; blockNumber: bigint | null }> {
  const found = await receipt(runtime, hash);
  if (!found) return { status: "missing", events: [], blockNumber: null };
  if (found.status !== "success") return { status: "reverted", events: [], blockNumber: found.blockNumber };
  const escrow = runtime.deployment?.escrow;
  const events: EscrowEvent[] = [];
  for (const log of found.logs) {
    if (!escrow || getAddress(log.address) !== getAddress(escrow)) continue;
    try {
      events.push(decodeEventLog({ abi: escrowAbi, data: log.data, topics: log.topics }));
    } catch {
      continue;
    }
  }
  return { status: "success", events, blockNumber: found.blockNumber };
}

export async function confirmLiveFunding(runtime: NetworkRuntime, session: CheckoutSession, txHash: Hex): Promise<{ ok: true; requester: string; block: string } | { ok: false; reason: string; status: number }> {
  const result = await escrowEvents(runtime, txHash);
  if (result.status === "missing") return { ok: false, reason: `That transaction is not on ${runtime.network} yet.`, status: 425 };
  if (result.status === "reverted") return { ok: false, reason: "The funding transaction failed.", status: 422 };
  const funded = result.events.find((event) => event.eventName === "Funded");
  if (!funded || funded.eventName !== "Funded") return { ok: false, reason: "The transaction does not fund a bounty.", status: 400 };
  const args = funded.args;
  const matches =
    args.bountyId.toLowerCase() === session.bountyKey.toLowerCase() &&
    getAddress(args.verifier) === getAddress(session.verifierAddress) &&
    args.specHash.toLowerCase() === session.specHash.toLowerCase() &&
    eventAmountToWei(runtime.network, args.amount) === rewardWei(session.rewardAmount) &&
    Number(args.deadline) === session.deadlineSeconds &&
    Number(args.revealWindow) === session.revealWindow &&
    Number(args.mode) === modeIndex[session.mode] &&
    args.commitRequired === session.commitRequired;
  if (!matches) return { ok: false, reason: "The funded terms do not match the checkout.", status: 400 };
  return { ok: true, requester: getAddress(args.requester), block: (result.blockNumber ?? 0n).toString() };
}

export type ChainBounty = { status: "none" | "open" | "paid" | "refunded"; bestSolver: Address | null; bestScore: bigint | null };

export async function readChainBounty(runtime: NetworkRuntime, key: Hex): Promise<ChainBounty | null> {
  if (!runtime.deployment) return null;
  const value = await publicClient(runtime).readContract({ address: runtime.deployment.escrow, abi: escrowAbi, functionName: "bounties", args: [key] });
  const status = (["none", "open", "paid", "refunded"] as const)[Number(value[7])] ?? "none";
  const bestSolver = value[9] === "0x0000000000000000000000000000000000000000" ? null : getAddress(value[9]);
  return { status, bestSolver, bestScore: bestSolver ? value[10] : null };
}

export async function relaySubmit(runtime: NetworkRuntime, bounty: BountyRow, solver: Address, proof: Hex): Promise<Hex | null> {
  const wallet = walletClient(runtime);
  if (!wallet || !runtime.deployment) return null;
  return wallet.writeContract({
    address: runtime.deployment.escrow,
    abi: escrowAbi,
    functionName: "submit",
    args: [bounty.bounty_key as Hex, bounty.spec_hex as Hex, solver, proof, zeroHash],
    gas: runtime.network === "hedera-testnet" ? 1_500_000n : undefined,
  });
}

export async function relayFinalize(runtime: NetworkRuntime, bounty: BountyRow): Promise<Hex | null> {
  const wallet = walletClient(runtime);
  if (!wallet || !runtime.deployment) return null;
  return wallet.writeContract({
    address: runtime.deployment.escrow,
    abi: escrowAbi,
    functionName: "finalize",
    args: [bounty.bounty_key as Hex],
    gas: runtime.network === "hedera-testnet" ? 400_000n : undefined,
  });
}

export function proofHash(proof: Hex): Hex {
  return keccak256(proof);
}

export type { Network };
