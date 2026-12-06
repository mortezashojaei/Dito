import { decodeAttestorSpec, encodeAttestorProof, rewardAddress, verdictSigner, type Network } from "@dito/chain";
import { submissionHashOf, type AttestedVerifier, type OnchainVerifier } from "@dito/verifiers";
import { getAddress, keccak256, toBytes, type Address, type Hex } from "viem";
import { resolveVerifier } from "./catalog";
import { readNetwork } from "./chains";
import { refreshAgentFleet, resolveAgent } from "./ens";
import type { Env } from "./env";
import { escrowEvents, memoryClose, memorySubmit, proofHash, readChainBounty, relayFinalize, relaySubmit, type EscrowOutcome } from "./escrow";
import {
  addEvent,
  findSubmissionByHash,
  getAgent,
  getBountyRow,
  getSubmission,
  insertSubmission,
  signedVerdicts,
  updateBounty,
  updateSubmission,
  upsertVerdict,
  verdictsFor,
  type BountyRow,
  type SubmissionRow,
} from "./store";

export type FlowResult<T> = { ok: true; value: T; status?: number } | { ok: false; status: number; error: string; fields?: Record<string, string> };

function shortAddress(value: string): string {
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

export async function payeeFor(env: Env, agentAddress: Address, network: Network): Promise<Address | null> {
  const agent = await getAgent(env.DB, agentAddress);
  const resolved = agent?.ensName ? await resolveAgent(env, agent.ensName, network) : null;
  return rewardAddress({ ensName: agent?.ensName ?? null, signedAddress: agentAddress, resolvedAddress: resolved });
}


/** An agent hands in work. Off-chain work waits for the verification machine; on-chain work is checked here only in local mode. */
export async function submitWork(env: Env, bounty: BountyRow, agent: { address: Address; name: string }, raw: unknown): Promise<FlowResult<SubmissionRow>> {
  if (bounty.status !== "open") return { ok: false, status: 409, error: "This bounty is closed." };
  if (Date.parse(bounty.deadline) <= Date.now()) return { ok: false, status: 409, error: "The deadline has passed." };
  const verifier = await resolveVerifier(env.DB, bounty.verifier_id);
  if (!verifier) return { ok: false, status: 500, error: "This bounty's verifier is missing." };
  const payee = await payeeFor(env, agent.address, bounty.network);
  if (!payee) return { ok: false, status: 409, error: "This agent's name does not resolve to a payout address." };

  if (verifier.runtime === "onchain") return submitOnchainLocally(env, bounty, verifier, agent, payee, raw);

  const parsed = verifier.parseSubmission(raw);
  if (!parsed.ok) return { ok: false, status: 400, error: "Check the submission.", fields: parsed.errors };
  const submissionHash = submissionHashOf(bounty.bounty_key, payee, parsed.value);
  const existing = await findSubmissionByHash(env.DB, bounty.id, submissionHash);
  if (existing) return { ok: true, value: existing, status: 200 };

  if (verifier.id === "outcome") {
    const txHash = (parsed.value as { txHash: string }).txHash.toLowerCase();
    const claimed = await env.DB.prepare("SELECT bounty_id FROM outcome_claims WHERE tx_hash = ?").bind(txHash).first<{ bounty_id: string }>();
    if (claimed) return { ok: false, status: 409, error: "That transaction was already submitted for a bounty." };
  }

  const row: SubmissionRow = {
    id: crypto.randomUUID(),
    bounty_id: bounty.id,
    agent_address: agent.address,
    agent_name: agent.name,
    payee,
    data_json: JSON.stringify(parsed.value),
    submission_hash: submissionHash,
    status: "pending",
    score: null,
    reason: null,
    relay_tx: null,
    created_at: new Date().toISOString(),
  };
  await insertSubmission(env.DB, row);
  if (verifier.id === "outcome") {
    await env.DB.prepare("INSERT OR IGNORE INTO outcome_claims (tx_hash, bounty_id, submission_id) VALUES (?, ?, ?)")
      .bind((parsed.value as { txHash: string }).txHash.toLowerCase(), bounty.id, row.id)
      .run();
  }
  await addEvent(env.DB, { bountyId: bounty.id, kind: "submitted", summary: `${agent.name} submitted work for the verification machine.`, dedupe: `submitted:${row.id}` });
  return { ok: true, value: row, status: 201 };
}

async function submitOnchainLocally(
  env: Env,
  bounty: BountyRow,
  verifier: OnchainVerifier,
  agent: { address: Address; name: string },
  payee: Address,
  raw: unknown,
): Promise<FlowResult<SubmissionRow>> {
  if (bounty.chain_mode !== "memory") {
    return { ok: false, status: 409, error: "This bounty is settled on chain. Commit and reveal your proof to the escrow; POST /encode builds it for you." };
  }
  const parsed = verifier.parseSolution(raw);
  if (!parsed.ok) return { ok: false, status: 400, error: "Check the solution.", fields: parsed.errors };
  const params = JSON.parse(bounty.params_json) as unknown;
  const check = verifier.check(params, parsed.value);
  const row: SubmissionRow = {
    id: crypto.randomUUID(),
    bounty_id: bounty.id,
    agent_address: agent.address,
    agent_name: agent.name,
    payee,
    data_json: JSON.stringify(parsed.value),
    submission_hash: proofHash(verifier.encodeProof(parsed.value)),
    status: "rejected",
    score: check.ok ? check.score.toString() : null,
    reason: check.ok ? null : check.reason,
    relay_tx: null,
    created_at: new Date().toISOString(),
  };
  const duplicate = await findSubmissionByHash(env.DB, bounty.id, row.submission_hash);
  if (duplicate) row.submission_hash = keccak256(toBytes(`${row.submission_hash}:${row.id}`));
  await insertSubmission(env.DB, row);
  if (!check.ok) return { ok: true, value: row, status: 201 };
  const outcome = await memorySubmit(env.DB, bounty, payee, check.score);
  await applyOutcome(env, bounty, row, check.score, outcome);
  return { ok: true, value: (await getSubmission(env.DB, row.id))!, status: 201 };
}

async function applyOutcome(env: Env, bounty: BountyRow, submission: SubmissionRow, score: bigint, outcome: EscrowOutcome): Promise<void> {
  if (outcome.kind === "rejected") {
    await updateSubmission(env.DB, submission.id, { status: "rejected", score: score.toString(), reason: outcome.reason });
    return;
  }
  if (outcome.kind === "pending") {
    await updateSubmission(env.DB, submission.id, { status: "accepted", score: score.toString(), relay_tx: outcome.txHash });
    await addEvent(env.DB, { bountyId: bounty.id, kind: "accepted", summary: `Proof relayed to the escrow for ${submission.agent_name}.`, txHash: outcome.txHash, dedupe: `relayed:${submission.id}` });
    return;
  }
  if (outcome.kind === "paid") {
    await updateSubmission(env.DB, submission.id, { status: "paid", score: score.toString(), relay_tx: outcome.txHash });
    await updateBounty(env.DB, bounty.id, { status: "paid", best_solver: submission.payee, best_score: score.toString(), best_submission_id: submission.id, settle_tx: outcome.txHash });
    await addEvent(env.DB, { bountyId: bounty.id, kind: "paid", summary: `Escrow paid ${submission.agent_name}.`, txHash: outcome.txHash, dedupe: `paid:${bounty.id}` });
    return;
  }
  if (bounty.best_submission_id && bounty.best_submission_id !== submission.id) {
    await updateSubmission(env.DB, bounty.best_submission_id, { status: "outbid" });
  }
  await updateSubmission(env.DB, submission.id, { status: "best", score: score.toString(), relay_tx: outcome.txHash });
  await updateBounty(env.DB, bounty.id, { best_solver: submission.payee, best_score: score.toString(), best_submission_id: submission.id });
  await addEvent(env.DB, { bountyId: bounty.id, kind: "accepted", summary: `${submission.agent_name} leads with a score of ${score}.`, txHash: outcome.txHash, dedupe: `best:${submission.id}` });
}

// Verdicts from the verification machine ----------------------------------------------------------------------

export async function recordVerdict(
  env: Env,
  machine: { address: Address; name: string },
  input: { submissionId: string; pass: boolean; score: string | null; reason: string | null; signature: Hex | null },
): Promise<FlowResult<SubmissionRow>> {
  const submission = await getSubmission(env.DB, input.submissionId);
  if (!submission) return { ok: false, status: 404, error: "Submission not found." };
  const bounty = await getBountyRow(env.DB, submission.bounty_id);
  if (!bounty || bounty.runtime !== "attested") return { ok: false, status: 404, error: "Bounty not found." };
  const set = decodeAttestorSpec(bounty.spec_hex as Hex);
  if (!set.attestors.some((address) => getAddress(address) === machine.address)) return { ok: false, status: 403, error: "This key is not the verifier this bounty was funded with." };

  if (input.pass) {
    if (!input.signature || input.score == null || !/^\d+$/.test(input.score)) return { ok: false, status: 400, error: "A passing verdict needs a score and a signature." };
    const runtime = readNetwork(env, bounty.network);
    const signer = await verdictSigner(runtime.chainId, getAddress(bounty.verifier_address), { bountyId: bounty.bounty_key as Hex, submissionHash: submission.submission_hash as Hex, solver: getAddress(submission.payee), score: BigInt(input.score) }, input.signature);
    if (signer !== machine.address) return { ok: false, status: 400, error: "The signature does not match this verdict." };
  }
  await upsertVerdict(env.DB, { submissionId: submission.id, attestor: machine.address, pass: input.pass, score: input.pass ? input.score : null, reason: input.reason?.slice(0, 500) ?? null, signature: input.pass ? input.signature : null });
  await addEvent(env.DB, {
    bountyId: bounty.id,
    kind: "verdict",
    summary: `${machine.name} ${input.pass ? `accepted ${submission.agent_name}'s work (score ${input.score})` : `rejected ${submission.agent_name}'s work${input.reason ? `: ${input.reason.slice(0, 300)}` : ""}`}.`,
    dedupe: `verdict:${submission.id}:${machine.address}:${input.pass}`,
  });
  if (submission.status === "pending") await tally(env, bounty, submission, set.attestors.length, set.threshold);
  return { ok: true, value: (await getSubmission(env.DB, submission.id))! };
}

async function tally(env: Env, bounty: BountyRow, submission: SubmissionRow, members: number, threshold: number): Promise<void> {
  const verdicts = await verdictsFor(env.DB, [submission.id]);
  const byScore = new Map<string, number>();
  for (const verdict of verdicts) if (verdict.pass === 1 && verdict.score) byScore.set(verdict.score, (byScore.get(verdict.score) ?? 0) + 1);
  const agreed = [...byScore.entries()].find(([, count]) => count >= threshold);
  if (agreed) {
    await acceptAttested(env, bounty, submission, BigInt(agreed[0]));
    return;
  }
  const failures = verdicts.filter((verdict) => verdict.pass === 0);
  if (failures.length > members - threshold) {
    await updateSubmission(env.DB, submission.id, { status: "rejected", reason: failures[0]?.reason ?? "The verification machine rejected this work." });
  }
}

async function acceptAttested(env: Env, bounty: BountyRow, submission: SubmissionRow, score: bigint): Promise<void> {
  const fresh = (await getBountyRow(env.DB, bounty.id)) ?? bounty;
  if (fresh.status !== "open") {
    await updateSubmission(env.DB, submission.id, { status: "rejected", score: score.toString(), reason: "The bounty was already settled." });
    return;
  }
  if (fresh.mode === "best" && fresh.best_score != null && score >= BigInt(fresh.best_score)) {
    await updateSubmission(env.DB, submission.id, { status: "rejected", score: score.toString(), reason: `Valid, but not better than the current best (${fresh.best_score}).` });
    return;
  }
  const runtime = readNetwork(env, fresh.network);
  const signatures = (await signedVerdicts(env.DB, submission.id)).filter((entry) => entry.score === score.toString());
  const set = decodeAttestorSpec(fresh.spec_hex as Hex);
  const proof = encodeAttestorProof({
    submissionHash: submission.submission_hash as Hex,
    score,
    signatures: signatures.slice(0, set.threshold).map((entry) => ({ signer: getAddress(entry.attestor), signature: entry.signature as Hex })),
  });

  if (runtime.mode === "memory") {
    // The contract would recover each signer; do the same before simulating the payout.
    for (const entry of signatures) {
      const signer = await verdictSigner(runtime.chainId, getAddress(fresh.verifier_address), { bountyId: fresh.bounty_key as Hex, submissionHash: submission.submission_hash as Hex, solver: getAddress(submission.payee), score }, entry.signature as Hex);
      if (signer !== getAddress(entry.attestor)) {
        await updateSubmission(env.DB, submission.id, { status: "rejected", reason: "The machine's signature did not verify." });
        return;
      }
    }
    await applyOutcome(env, fresh, submission, score, await memorySubmit(env.DB, fresh, submission.payee, score));
    return;
  }

  let txHash: Hex | null = null;
  try {
    txHash = await relaySubmit(runtime, fresh, getAddress(submission.payee), proof);
  } catch (error) {
    console.error(error);
  }
  if (!txHash) {
    await updateSubmission(env.DB, submission.id, { status: "accepted", score: score.toString(), reason: "Signed by the verification machine. Anyone can relay the proof to the escrow." });
    await addEvent(env.DB, { bountyId: fresh.id, kind: "accepted", summary: `The verification machine accepted ${submission.agent_name}'s work. The proof is ready to relay.`, dedupe: `attested:${submission.id}` });
    return;
  }
  await applyOutcome(env, fresh, submission, score, { kind: "pending", txHash });
}

/** The proof anyone can send to the escrow for an attested submission. */
export async function attestedProof(env: Env, submissionId: string): Promise<FlowResult<{ spec: Hex; proof: Hex; solver: Address; bountyKey: Hex; escrow: string }>> {
  const submission = await getSubmission(env.DB, submissionId);
  if (!submission?.score) return { ok: false, status: 404, error: "No signed proof for this submission yet." };
  const bounty = await getBountyRow(env.DB, submission.bounty_id);
  if (!bounty) return { ok: false, status: 404, error: "Bounty not found." };
  const set = decodeAttestorSpec(bounty.spec_hex as Hex);
  const signatures = (await signedVerdicts(env.DB, submission.id)).filter((entry) => entry.score === submission.score);
  if (signatures.length < set.threshold) return { ok: false, status: 409, error: "The verification machine has not signed this yet." };
  const proof = encodeAttestorProof({
    submissionHash: submission.submission_hash as Hex,
    score: BigInt(submission.score),
    signatures: signatures.slice(0, set.threshold).map((entry) => ({ signer: getAddress(entry.attestor), signature: entry.signature as Hex })),
  });
  return { ok: true, value: { spec: bounty.spec_hex as Hex, proof, solver: getAddress(submission.payee), bountyKey: bounty.bounty_key as Hex, escrow: bounty.escrow_address } };
}

// Chain sync and closing ------------------------------------------------------------

/** Reads the escrow and brings the bounty's record in line with it. Optionally records events from one transaction. */
export async function syncBounty(env: Env, bounty: BountyRow, txHash?: Hex): Promise<void> {
  if (bounty.chain_mode === "memory") return;
  const runtime = readNetwork(env, bounty.network);
  if (txHash) {
    const result = await escrowEvents(runtime, txHash);
    for (const event of result.events) {
      if (event.eventName === "Accepted" && event.args.bountyId.toLowerCase() === bounty.bounty_key.toLowerCase()) {
        await addEvent(env.DB, { bountyId: bounty.id, kind: "accepted", summary: `${await solverLabel(env, event.args.solver)} leads with a score of ${event.args.score}.`, txHash, dedupe: `chain-accepted:${txHash}` });
      }
      if (event.eventName === "Committed" && event.args.bountyId.toLowerCase() === bounty.bounty_key.toLowerCase()) {
        await addEvent(env.DB, { bountyId: bounty.id, kind: "submitted", summary: `A solver committed to a proof.`, txHash, dedupe: `chain-commit:${txHash}` });
      }
    }
  }
  const chain = await readChainBounty(runtime, bounty.bounty_key as Hex);
  if (!chain) return;
  if (chain.bestSolver && (chain.bestSolver !== bounty.best_solver || chain.bestScore?.toString() !== bounty.best_score)) {
    await updateBounty(env.DB, bounty.id, { best_solver: chain.bestSolver, best_score: chain.bestScore?.toString() ?? null });
  }
  if (chain.status === "paid" && bounty.status !== "paid") {
    await updateBounty(env.DB, bounty.id, { status: "paid", settle_tx: bounty.settle_tx ?? txHash ?? null });
    if (bounty.best_submission_id) await updateSubmission(env.DB, bounty.best_submission_id, { status: "paid" });
    await addEvent(env.DB, { bountyId: bounty.id, kind: "paid", summary: `Escrow paid ${chain.bestSolver ? await solverLabel(env, chain.bestSolver) : "the solver"}.`, txHash: bounty.settle_tx ?? txHash ?? null, dedupe: `paid:${bounty.id}` });
  }
  if (chain.status === "refunded" && bounty.status !== "refunded") {
    await updateBounty(env.DB, bounty.id, { status: "refunded", settle_tx: txHash ?? bounty.settle_tx });
    await addEvent(env.DB, { bountyId: bounty.id, kind: "refunded", summary: "The reward went back to the requester.", txHash: txHash ?? null, dedupe: `refunded:${bounty.id}` });
  }
}

/** A solver's ENS name when it is a known agent, otherwise its short address. */
async function solverLabel(env: Env, address: string): Promise<string> {
  const agent = await getAgent(env.DB, getAddress(address)).catch(() => null);
  return agent?.ensName ?? agent?.name ?? shortAddress(address);
}

export async function closeLocally(env: Env, bounty: BountyRow, action: "finalize" | "refund"): Promise<FlowResult<null>> {
  const outcome = await memoryClose(env.DB, bounty, action);
  if (outcome.kind === "rejected") return { ok: false, status: 409, error: outcome.reason };
  if (action === "refund") {
    await updateBounty(env.DB, bounty.id, { status: "refunded", settle_tx: outcome.txHash });
    await addEvent(env.DB, { bountyId: bounty.id, kind: "refunded", summary: "The reward went back to the requester.", txHash: outcome.txHash, dedupe: `refunded:${bounty.id}` });
  } else {
    await updateBounty(env.DB, bounty.id, { status: "paid", settle_tx: outcome.txHash });
    if (bounty.best_submission_id) await updateSubmission(env.DB, bounty.best_submission_id, { status: "paid" });
    await addEvent(env.DB, { bountyId: bounty.id, kind: "paid", summary: `Escrow paid the best proof (score ${bounty.best_score}).`, txHash: outcome.txHash, dedupe: `paid:${bounty.id}` });
  }
  return { ok: true, value: null };
}

/** Runs every minute: confirms relays, follows the escrow, and finalizes closed best-score bounties. */
/**
 * One run a minute. The Workers Free plan allows 50 outside requests per run, so the work is budgeted:
 * money first (relays and payouts), then a few open bounties, and the ENS fleet only every fifth minute.
 */
export async function runScheduled(env: Env, now = new Date()): Promise<void> {
  // Signed proofs whose first relay failed (no relayer yet, RPC hiccup, gas): try again every run.
  const { results: unsent } = await env.DB.prepare("SELECT * FROM submissions WHERE status = 'accepted' AND relay_tx IS NULL AND score IS NOT NULL LIMIT 10").all<SubmissionRow>();
  for (const submission of unsent) {
    const bounty = await getBountyRow(env.DB, submission.bounty_id);
    if (!bounty || bounty.chain_mode === "memory" || bounty.status !== "open" || bounty.runtime !== "attested") continue;
    const proof = await attestedProof(env, submission.id);
    if (!proof.ok) continue;
    try {
      const txHash = await relaySubmit(readNetwork(env, bounty.network), bounty, proof.value.solver, proof.value.proof);
      if (txHash) await applyOutcome(env, bounty, submission, BigInt(submission.score!), { kind: "pending", txHash });
    } catch (error) {
      console.error(error);
      const message = error instanceof Error ? (error as { shortMessage?: string }).shortMessage ?? error.message : "unknown error";
      await updateSubmission(env.DB, submission.id, { reason: `Signed by the verification machine. Relaying failed, retrying: ${message.slice(0, 200)}` });
    }
  }

  const { results: relays } = await env.DB.prepare(`SELECT s.* FROM submissions s JOIN bounties b ON b.id = s.bounty_id
     WHERE s.status = 'accepted' AND s.relay_tx IS NOT NULL AND b.status = 'open' AND b.chain_mode != 'memory'
     ORDER BY s.created_at DESC LIMIT 8`).all<SubmissionRow>();
  for (const submission of relays) {
    try {
      const bounty = await getBountyRow(env.DB, submission.bounty_id);
      if (!bounty || bounty.chain_mode === "memory") continue;
      const result = await escrowEvents(readNetwork(env, bounty.network), submission.relay_tx as Hex);
      if (result.status === "missing") continue;
      if (result.status === "reverted") {
        await updateSubmission(env.DB, submission.id, { status: "rejected", reason: "The escrow refused the proof." });
        continue;
      }
      const paid = result.events.some((event) => event.eventName === "Paid");
      await applyOutcome(env, bounty, submission, BigInt(submission.score ?? "0"), paid ? { kind: "paid", txHash: submission.relay_tx! } : { kind: "accepted", txHash: submission.relay_tx! });
    } catch (error) {
      console.error(error);
    }
  }

  const { results: open } = await env.DB.prepare("SELECT * FROM bounties WHERE status = 'open' ORDER BY RANDOM() LIMIT 6").all<BountyRow>();
  for (const bounty of open) {
    try {
      const closed = Date.parse(bounty.closes_at) <= Date.now();
      if (bounty.chain_mode === "memory") {
        if (closed && bounty.mode === "best" && bounty.best_solver) await closeLocally(env, bounty, "finalize");
        continue;
      }
      await syncBounty(env, bounty);
      const fresh = await getBountyRow(env.DB, bounty.id);
      if (fresh && closed && fresh.status === "open" && fresh.mode === "best" && fresh.best_solver && !fresh.settle_tx) {
        const txHash = await relayFinalize(readNetwork(env, fresh.network), fresh);
        if (txHash) await updateBounty(env.DB, fresh.id, { settle_tx: txHash });
      }
    } catch (error) {
      console.error(error);
    }
  }

  // Keeps the agents page instant: the ENS fleet is read here rather than while someone waits.
  if (now.getUTCMinutes() % 5 === 0) await refreshAgentFleet(env);
}

export type { AttestedVerifier };
