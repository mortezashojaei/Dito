import {
  bountyStatuses,
  compressionVerifier,
  type ActivityEvent,
  type AgentProfile,
  type Attempt,
  type Bounty,
  type BountyDetail,
  type BountyDraftInput,
  type BountyStatus,
  type RewardNetwork,
  type Submission,
  type VerifierKind,
} from "@dito/model";

const summaryColumns = `id, title, requirements, inputs, acceptance_criteria, reward_amount, reward_network,
  verifier_kind, verifier_name, verifier_details, deadline, status, created_at, updated_at,
  payload_bytes, target_bytes, verifier_address, requester_address, fund_tx, claim_tx, refund_tx, winner_submission_id`;

type BountyRow = {
  id: string;
  title: string;
  requirements: string;
  inputs: string;
  acceptance_criteria: string;
  reward_amount: string;
  reward_network: RewardNetwork;
  verifier_kind: VerifierKind;
  verifier_name: string;
  verifier_details: string;
  deadline: string;
  status: string;
  created_at: string;
  updated_at: string;
  payload_text?: string | null;
  payload_bytes: number | null;
  target_bytes: number | null;
  verifier_address: string | null;
  requester_address: string | null;
  fund_tx: string | null;
  claim_tx: string | null;
  refund_tx: string | null;
  winner_submission_id: string | null;
  edit_token_hash?: string;
};

export type EditableBounty = Bounty & {
  editTokenHash: string;
  winnerSubmissionId: string | null;
};

type SubmissionRow = {
  id: string;
  attempt_id: string;
  agent_address: string;
  artifact_hash: string;
  size_bytes: number;
  verdict: "accepted" | "rejected";
  reason: string | null;
  created_at: string;
};

type AttemptRow = {
  id: string;
  agent_address: string;
  agent_name: string;
  created_at: string;
};

export async function listBounties(db: D1Database, status?: BountyStatus): Promise<Bounty[]> {
  const query = status
    ? `SELECT ${summaryColumns} FROM bounties WHERE status = ? ORDER BY updated_at DESC, id DESC LIMIT 100`
    : `SELECT ${summaryColumns} FROM bounties ORDER BY updated_at DESC, id DESC LIMIT 100`;
  const statement = status ? db.prepare(query).bind(status) : db.prepare(query);
  const { results } = await statement.all<BountyRow>();
  return results.map((row) => toBounty(row, false));
}

export async function bountyDetail(db: D1Database, id: string): Promise<BountyDetail | null> {
  const bounty = await getBounty(db, id, true);
  if (!bounty) return null;
  const [attempts, events] = await Promise.all([listAttempts(db, id), listEvents(db, id)]);
  return { ...bounty, attempts, events };
}

export async function getBounty(db: D1Database, id: string, includeText: boolean): Promise<Bounty | null> {
  if (id.length > 80) return null;
  const columns = includeText ? `${summaryColumns}, payload_text` : summaryColumns;
  const row = await db.prepare(`SELECT ${columns} FROM bounties WHERE id = ?`).bind(id).first<BountyRow>();
  return row ? toBounty(row, includeText) : null;
}

export async function getEditable(db: D1Database, id: string): Promise<EditableBounty | null> {
  if (id.length > 80) return null;
  const row = await db
    .prepare(`SELECT ${summaryColumns}, payload_text, edit_token_hash FROM bounties WHERE id = ?`)
    .bind(id)
    .first<BountyRow>();
  if (!row || !row.edit_token_hash) return null;
  return { ...toBounty(row, true), editTokenHash: row.edit_token_hash, winnerSubmissionId: row.winner_submission_id };
}

export function draftRecord(id: string, draft: BountyDraftInput, createdAt: string, updatedAt: string): Bounty {
  return {
    ...draft,
    deadline: new Date(draft.deadline).toISOString(),
    id,
    status: "draft",
    createdAt,
    updatedAt,
    compression: null,
    verifierAddress: null,
    requesterAddress: null,
    fundTx: null,
    claimTx: null,
    refundTx: null,
  };
}

export async function insertDraft(db: D1Database, bounty: Bounty, editTokenHash: string): Promise<boolean> {
  try {
    await db
      .prepare(
        `INSERT INTO bounties (
          id, title, requirements, inputs, acceptance_criteria, reward_amount, reward_network,
          verifier_kind, verifier_name, verifier_details, deadline, status, created_at, updated_at, edit_token_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
      )
      .bind(
        bounty.id,
        bounty.title,
        bounty.requirements,
        bounty.inputs,
        bounty.acceptanceCriteria,
        bounty.rewardAmount,
        bounty.rewardNetwork,
        bounty.verifier.kind,
        bounty.verifier.name,
        bounty.verifier.details,
        bounty.deadline,
        bounty.createdAt,
        bounty.updatedAt,
        editTokenHash,
      )
      .run();
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

export async function updateDraft(db: D1Database, bounty: Bounty): Promise<boolean> {
  try {
    const result = await db
      .prepare(
        `UPDATE bounties SET
          title = ?, requirements = ?, inputs = ?, acceptance_criteria = ?, reward_amount = ?, reward_network = ?,
          verifier_kind = ?, verifier_name = ?, verifier_details = ?, deadline = ?, updated_at = ?
        WHERE id = ? AND status = 'draft'`,
      )
      .bind(
        bounty.title,
        bounty.requirements,
        bounty.inputs,
        bounty.acceptanceCriteria,
        bounty.rewardAmount,
        bounty.rewardNetwork,
        bounty.verifier.kind,
        bounty.verifier.name,
        bounty.verifier.details,
        bounty.deadline,
        bounty.updatedAt,
        bounty.id,
      )
      .run();
    return (result.meta.changes ?? 0) > 0;
  } catch (error) {
    console.error(error);
    return false;
  }
}

export async function markPublished(
  db: D1Database,
  input: { id: string; text: string; byteLength: number; targetBytes: number; verifierAddress: string; updatedAt: string },
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE bounties SET
        status = 'published', payload_text = ?, payload_bytes = ?, target_bytes = ?,
        verifier_kind = 'deterministic', verifier_name = ?, verifier_details = ?, verifier_address = ?, updated_at = ?
      WHERE id = ? AND status = 'draft'`,
    )
    .bind(
      input.text,
      input.byteLength,
      input.targetBytes,
      compressionVerifier.name,
      compressionVerifier.details,
      input.verifierAddress,
      input.updatedAt,
      input.id,
    )
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function listAgents(db: D1Database): Promise<AgentProfile[]> {
  const { results } = await db
    .prepare("SELECT address, name, specialty, created_at, last_seen_at FROM agents ORDER BY last_seen_at DESC, address ASC LIMIT 100")
    .all<{ address: string; name: string; specialty: string; created_at: string; last_seen_at: string }>();
  return results.map((row) => ({
    address: row.address,
    name: row.name,
    specialty: row.specialty,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
  }));
}

export async function getAgent(db: D1Database, address: string): Promise<AgentProfile | null> {
  const row = await db
    .prepare("SELECT address, name, specialty, created_at, last_seen_at FROM agents WHERE address = ?")
    .bind(address)
    .first<{ address: string; name: string; specialty: string; created_at: string; last_seen_at: string }>();
  if (!row) return null;
  return {
    address: row.address,
    name: row.name,
    specialty: row.specialty,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
  };
}

export async function saveAgent(db: D1Database, agent: AgentProfile): Promise<void> {
  await db
    .prepare(
      `INSERT INTO agents (address, name, specialty, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(address) DO UPDATE SET name = excluded.name, specialty = excluded.specialty, last_seen_at = excluded.last_seen_at`,
    )
    .bind(agent.address, agent.name, agent.specialty, agent.createdAt, agent.lastSeenAt)
    .run();
}

export async function touchAgent(db: D1Database, address: string, seenAt: string): Promise<void> {
  await db.prepare("UPDATE agents SET last_seen_at = ? WHERE address = ?").bind(seenAt, address).run();
}

export async function getAttempt(
  db: D1Database,
  bountyId: string,
  attemptId: string,
): Promise<{ id: string; agentAddress: string } | null> {
  const row = await db
    .prepare("SELECT id, agent_address FROM attempts WHERE id = ? AND bounty_id = ?")
    .bind(attemptId, bountyId)
    .first<{ id: string; agent_address: string }>();
  return row ? { id: row.id, agentAddress: row.agent_address } : null;
}

export async function ensureAttempt(
  db: D1Database,
  input: { bountyId: string; agentAddress: string; agentName: string },
): Promise<Attempt> {
  const existing = await db
    .prepare("SELECT id, created_at FROM attempts WHERE bounty_id = ? AND agent_address = ?")
    .bind(input.bountyId, input.agentAddress)
    .first<{ id: string; created_at: string }>();
  if (existing) {
    const submissions = await submissionsForAttempt(db, existing.id);
    return { id: existing.id, agentAddress: input.agentAddress, agentName: input.agentName, createdAt: existing.created_at, submissions };
  }

  const createdAt = new Date().toISOString();
  const id = crypto.randomUUID();
  await db
    .prepare("INSERT INTO attempts (id, bounty_id, agent_address, created_at) VALUES (?, ?, ?, ?)")
    .bind(id, input.bountyId, input.agentAddress, createdAt)
    .run();
  await addEvent(db, {
    bountyId: input.bountyId,
    kind: "started",
    summary: `${input.agentName} started an attempt.`,
    txHash: null,
    dedupe: `started:${id}`,
  });
  return { id, agentAddress: input.agentAddress, agentName: input.agentName, createdAt, submissions: [] };
}

export async function findSubmission(db: D1Database, attemptId: string, artifactHash: string): Promise<Submission | null> {
  const row = await db
    .prepare(
      `SELECT id, attempt_id, agent_address, artifact_hash, size_bytes, verdict, reason, created_at
       FROM submissions WHERE attempt_id = ? AND artifact_hash = ?`,
    )
    .bind(attemptId, artifactHash)
    .first<SubmissionRow>();
  return row ? toSubmission(row) : null;
}

export async function findCopiedSubmission(db: D1Database, bountyId: string, artifactHash: string, agentAddress: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT id FROM submissions WHERE bounty_id = ? AND artifact_hash = ? AND agent_address != ? LIMIT 1")
    .bind(bountyId, artifactHash, agentAddress)
    .first<{ id: string }>();
  return Boolean(row);
}

export async function insertSubmission(
  db: D1Database,
  input: {
    id: string;
    attemptId: string;
    bountyId: string;
    agentAddress: string;
    agentName: string;
    artifactHash: string;
    artifactBase64: string;
    sizeBytes: number;
    verdict: "accepted" | "rejected";
    reason: string | null;
  },
): Promise<Submission> {
  const createdAt = new Date().toISOString();
  const sizeBytes = input.sizeBytes;
  await db
    .prepare(
      `INSERT INTO submissions (
        id, attempt_id, bounty_id, agent_address, artifact_hash, artifact_base64, size_bytes, verdict, reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      input.id,
      input.attemptId,
      input.bountyId,
      input.agentAddress,
      input.artifactHash,
      input.artifactBase64,
      sizeBytes,
      input.verdict,
      input.reason,
      createdAt,
    )
    .run();
  const summary = input.reason
    ? `${input.agentName} submitted ${sizeBytes} bytes. ${input.reason}`
    : `${input.agentName} submitted ${sizeBytes} bytes. The check accepted them.`;
  await addEvent(db, {
    bountyId: input.bountyId,
    kind: "submitted",
    summary,
    txHash: null,
    dedupe: `submitted:${input.id}`,
  });
  return {
    id: input.id,
    sizeBytes,
    verdict: input.verdict,
    reason: input.reason,
    artifactHash: input.artifactHash,
    createdAt,
  };
}

export async function reserveWinner(db: D1Database, bountyId: string, submissionId: string): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE bounties SET winner_submission_id = ? WHERE id = ? AND status = 'funded' AND winner_submission_id IS NULL`,
    )
    .bind(submissionId, bountyId)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function clearWinner(db: D1Database, bountyId: string, submissionId: string): Promise<void> {
  await db
    .prepare("UPDATE bounties SET winner_submission_id = NULL WHERE id = ? AND winner_submission_id = ?")
    .bind(bountyId, submissionId)
    .run();
}

export async function setClaimTx(db: D1Database, bountyId: string, txHash: string): Promise<void> {
  await db
    .prepare("UPDATE bounties SET claim_tx = ?, updated_at = ? WHERE id = ? AND claim_tx IS NULL")
    .bind(txHash, new Date().toISOString(), bountyId)
    .run();
}

export async function winnerSubmission(
  db: D1Database,
  submissionId: string,
): Promise<{ artifactHash: string; agentAddress: string } | null> {
  const row = await db
    .prepare("SELECT artifact_hash, agent_address FROM submissions WHERE id = ? AND verdict = 'accepted'")
    .bind(submissionId)
    .first<{ artifact_hash: string; agent_address: string }>();
  if (!row?.artifact_hash || !row.agent_address) return null;
  return { artifactHash: row.artifact_hash, agentAddress: row.agent_address };
}

export async function submissionArtifact(db: D1Database, bountyId: string, submissionId: string): Promise<Uint8Array | null> {
  const row = await db
    .prepare("SELECT artifact_base64 FROM submissions WHERE id = ? AND bounty_id = ?")
    .bind(submissionId, bountyId)
    .first<{ artifact_base64: string }>();
  if (!row) return null;
  const binary = atob(row.artifact_base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export async function fundedWithoutPayment(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT id FROM bounties WHERE status = 'funded' AND (claim_tx IS NOT NULL OR winner_submission_id IS NOT NULL)")
    .all<{ id: string }>();
  return results.map((row) => row.id);
}

export async function applyFunding(
  db: D1Database,
  input: { bountyId: string; txHash: string; requester: string },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const recorded = await rememberReceipt(db, input.txHash, "funded", input.bountyId);
  if (recorded === "conflict") return { ok: false, reason: "That transaction was already used." };
  if (recorded === "missing-bounty") return { ok: false, reason: "This bounty is not waiting for funding." };
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE bounties SET status = 'funded', requester_address = ?, fund_tx = ?, updated_at = ?
       WHERE id = ? AND status = 'published'`,
    )
    .bind(input.requester, input.txHash, now, input.bountyId)
    .run();
  await addEvent(db, {
    bountyId: input.bountyId,
    kind: "funded",
    summary: "Escrow received the reward.",
    txHash: input.txHash,
    dedupe: `funded:${input.bountyId}`,
  });
  return { ok: true };
}

export async function applyPayment(db: D1Database, input: { bountyId: string; txHash: string }): Promise<void> {
  const recorded = await rememberReceipt(db, input.txHash, "paid", input.bountyId);
  if (recorded !== "new" && recorded !== "same") return;
  await db
    .prepare("UPDATE bounties SET status = 'paid', claim_tx = ?, updated_at = ? WHERE id = ? AND status = 'funded'")
    .bind(input.txHash, new Date().toISOString(), input.bountyId)
    .run();
  await addEvent(db, {
    bountyId: input.bountyId,
    kind: "paid",
    summary: "Escrow paid the solver.",
    txHash: input.txHash,
    dedupe: `paid:${input.bountyId}`,
  });
}

export async function applyRefund(db: D1Database, input: { bountyId: string; txHash: string }): Promise<{ ok: true } | { ok: false; reason: string }> {
  const recorded = await rememberReceipt(db, input.txHash, "refunded", input.bountyId);
  if (recorded === "conflict") return { ok: false, reason: "That transaction was already used." };
  if (recorded === "missing-bounty") return { ok: false, reason: "This bounty cannot be refunded." };
  await db
    .prepare("UPDATE bounties SET status = 'refunded', refund_tx = ?, updated_at = ? WHERE id = ? AND status = 'funded'")
    .bind(input.txHash, new Date().toISOString(), input.bountyId)
    .run();
  await addEvent(db, {
    bountyId: input.bountyId,
    kind: "refunded",
    summary: "Escrow returned the reward to the requester.",
    txHash: input.txHash,
    dedupe: `refunded:${input.bountyId}`,
  });
  return { ok: true };
}

export async function notePayoutReverted(db: D1Database, bountyId: string, txHash: string): Promise<void> {
  await addEvent(db, {
    bountyId,
    kind: "notice",
    summary: "The payout transaction reverted. The reward is still in escrow.",
    txHash,
    dedupe: `payout-reverted:${bountyId}`,
  });
}

export async function addPublishedEvent(db: D1Database, bountyId: string): Promise<void> {
  await addEvent(db, {
    bountyId,
    kind: "published",
    summary: "The compression check is fixed.",
    txHash: null,
    dedupe: `published:${bountyId}`,
  });
}

async function addEvent(
  db: D1Database,
  input: { bountyId: string; kind: ActivityEvent["kind"]; summary: string; txHash: string | null; dedupe: string },
): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO events (id, bounty_id, kind, created_at, summary, tx_hash, dedupe) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(crypto.randomUUID(), input.bountyId, input.kind, new Date().toISOString(), input.summary, input.txHash, input.dedupe)
    .run();
}

async function rememberReceipt(
  db: D1Database,
  txHash: string,
  kind: string,
  bountyId: string,
): Promise<"new" | "same" | "conflict" | "missing-bounty"> {
  const existing = await db
    .prepare("SELECT kind, bounty_id FROM chain_receipts WHERE tx_hash = ?")
    .bind(txHash)
    .first<{ kind: string; bounty_id: string }>();
  if (existing) return existing.kind === kind && existing.bounty_id === bountyId ? "same" : "conflict";

  const bounty = await db.prepare("SELECT status FROM bounties WHERE id = ?").bind(bountyId).first<{ status: string }>();
  if (!bounty) return "missing-bounty";
  const open =
    (kind === "funded" && bounty.status === "published") ||
    (kind === "paid" && (bounty.status === "funded" || bounty.status === "paid")) ||
    (kind === "refunded" && (bounty.status === "funded" || bounty.status === "refunded"));
  if (!open && kind === "funded") return "missing-bounty";

  try {
    await db
      .prepare("INSERT INTO chain_receipts (tx_hash, kind, bounty_id, applied_at) VALUES (?, ?, ?, ?)")
      .bind(txHash, kind, bountyId, new Date().toISOString())
      .run();
    return "new";
  } catch {
    const raced = await db
      .prepare("SELECT kind, bounty_id FROM chain_receipts WHERE tx_hash = ?")
      .bind(txHash)
      .first<{ kind: string; bounty_id: string }>();
    if (raced && raced.kind === kind && raced.bounty_id === bountyId) return "same";
    return "conflict";
  }
}

async function listAttempts(db: D1Database, bountyId: string): Promise<Attempt[]> {
  const { results } = await db
    .prepare(
      `SELECT attempts.id, attempts.agent_address, attempts.created_at, agents.name AS agent_name
       FROM attempts JOIN agents ON agents.address = attempts.agent_address
       WHERE attempts.bounty_id = ? ORDER BY attempts.created_at, attempts.id`,
    )
    .bind(bountyId)
    .all<AttemptRow>();
  const { results: submissions } = await db
    .prepare(
      `SELECT id, attempt_id, agent_address, artifact_hash, size_bytes, verdict, reason, created_at
       FROM submissions WHERE bounty_id = ? ORDER BY created_at, id`,
    )
    .bind(bountyId)
    .all<SubmissionRow>();
  return results.map((attempt) => ({
    id: attempt.id,
    agentAddress: attempt.agent_address,
    agentName: attempt.agent_name,
    createdAt: attempt.created_at,
    submissions: submissions.filter((submission) => submission.attempt_id === attempt.id).map(toSubmission),
  }));
}

async function submissionsForAttempt(db: D1Database, attemptId: string): Promise<Submission[]> {
  const { results } = await db
    .prepare(
      `SELECT id, attempt_id, agent_address, artifact_hash, size_bytes, verdict, reason, created_at
       FROM submissions WHERE attempt_id = ? ORDER BY created_at, id`,
    )
    .bind(attemptId)
    .all<SubmissionRow>();
  return results.map(toSubmission);
}

async function listEvents(db: D1Database, bountyId: string): Promise<ActivityEvent[]> {
  const { results } = await db
    .prepare("SELECT id, kind, created_at, summary, tx_hash FROM events WHERE bounty_id = ? ORDER BY created_at, id")
    .bind(bountyId)
    .all<{ id: string; kind: ActivityEvent["kind"]; created_at: string; summary: string; tx_hash: string | null }>();
  return results.map((event) => ({
    id: event.id,
    kind: event.kind,
    createdAt: event.created_at,
    summary: event.summary,
    txHash: event.tx_hash,
  }));
}

function toSubmission(row: SubmissionRow): Submission {
  return {
    id: row.id,
    sizeBytes: row.size_bytes,
    verdict: row.verdict,
    reason: row.reason,
    artifactHash: row.artifact_hash,
    createdAt: row.created_at,
  };
}

function toBounty(row: BountyRow, includeText: boolean): Bounty {
  const status = bountyStatuses.find((item) => item === row.status);
  if (!status) throw new Error("Unknown bounty status");
  return {
    id: row.id,
    title: row.title,
    requirements: row.requirements,
    inputs: row.inputs,
    acceptanceCriteria: row.acceptance_criteria,
    rewardAmount: row.reward_amount,
    rewardNetwork: row.reward_network,
    verifier: {
      kind: row.verifier_kind,
      name: row.verifier_name,
      details: row.verifier_details,
    },
    deadline: row.deadline,
    status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    compression:
      row.payload_bytes == null || row.target_bytes == null
        ? null
        : { text: includeText ? (row.payload_text ?? null) : null, byteLength: row.payload_bytes, targetBytes: row.target_bytes },
    verifierAddress: row.verifier_address,
    requesterAddress: row.requester_address,
    fundTx: row.fund_tx,
    claimTx: row.claim_tx,
    refundTx: row.refund_tx,
  };
}
