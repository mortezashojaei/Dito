import type { Network } from "@dito/chain";
import type { AgentProfile, BountyStatus, BountyView, EventView, SubmissionStatus, SubmissionView, VerdictView } from "@dito/model";
import { offlineAfterMs } from "@dito/model";
import type { Runtime, WinMode } from "@dito/verifiers";

export type BountyRow = {
  id: string;
  bounty_key: string;
  title: string;
  description: string;
  verifier_id: string;
  runtime: Runtime;
  params_json: string;
  spec_hex: string;
  spec_hash: string;
  verifier_address: string;
  attestors_json: string | null;
  threshold: number | null;
  mode: WinMode;
  commit_required: number;
  reveal_window: number;
  network: Network;
  chain_mode: "memory" | "live";
  escrow_address: string;
  reward_amount: string;
  deadline: string;
  closes_at: string;
  status: BountyStatus;
  requester: string;
  owner_token_hash: string;
  fund_tx: string;
  fund_block: string | null;
  best_solver: string | null;
  best_score: string | null;
  best_submission_id: string | null;
  settle_tx: string | null;
  created_at: string;
  updated_at: string;
  submission_count?: number;
};

export type SubmissionRow = {
  id: string;
  bounty_id: string;
  agent_address: string;
  agent_name: string;
  payee: string;
  data_json: string;
  submission_hash: string;
  status: SubmissionStatus;
  score: string | null;
  reason: string | null;
  relay_tx: string | null;
  created_at: string;
};

export function bountyView(row: BountyRow, extra: { verifierTitle: string; family: BountyView["family"]; summary: string[] }): BountyView {
  return {
    id: row.id,
    key: row.bounty_key,
    title: row.title,
    description: row.description,
    verifierId: row.verifier_id,
    verifierTitle: extra.verifierTitle,
    family: extra.family,
    runtime: row.runtime,
    params: JSON.parse(row.params_json) as unknown,
    summary: extra.summary,
    spec: row.spec_hex,
    specHash: row.spec_hash,
    verifierAddress: row.verifier_address,
    attestors: row.attestors_json ? (JSON.parse(row.attestors_json) as string[]) : null,
    threshold: row.threshold,
    mode: row.mode,
    commitRequired: row.commit_required === 1,
    revealWindow: row.reveal_window,
    network: row.network,
    chainMode: row.chain_mode,
    escrowAddress: row.escrow_address,
    rewardAmount: row.reward_amount,
    deadline: row.deadline,
    closesAt: row.closes_at,
    status: row.status,
    requester: row.requester,
    fundTx: row.fund_tx,
    bestSolver: row.best_solver,
    bestScore: row.best_score,
    settleTx: row.settle_tx,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    submissionCount: row.submission_count ?? 0,
  };
}

const bountyColumns = `b.*, (SELECT COUNT(*) FROM submissions s WHERE s.bounty_id = b.id) AS submission_count`;

export async function listBountyRows(db: D1Database, status?: BountyStatus): Promise<BountyRow[]> {
  const query = status
    ? db.prepare(`SELECT ${bountyColumns} FROM bounties b WHERE status = ? ORDER BY created_at DESC LIMIT 200`).bind(status)
    : db.prepare(`SELECT ${bountyColumns} FROM bounties b ORDER BY created_at DESC LIMIT 200`);
  return (await query.all<BountyRow>()).results;
}

export async function getBountyRow(db: D1Database, id: string): Promise<BountyRow | null> {
  return db.prepare(`SELECT ${bountyColumns} FROM bounties b WHERE id = ?`).bind(id).first<BountyRow>();
}

export async function insertBounty(db: D1Database, row: BountyRow): Promise<void> {
  const columns = Object.keys(row).filter((key) => key !== "submission_count");
  await db
    .prepare(`INSERT INTO bounties (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`)
    .bind(...columns.map((key) => (row as Record<string, unknown>)[key] ?? null))
    .run();
}

export async function updateBounty(db: D1Database, id: string, patch: Partial<Pick<BountyRow, "status" | "best_solver" | "best_score" | "best_submission_id" | "settle_tx">>): Promise<void> {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  await db
    .prepare(`UPDATE bounties SET ${keys.map((key) => `${key} = ?`).join(", ")}, updated_at = ? WHERE id = ?`)
    .bind(...keys.map((key) => (patch as Record<string, unknown>)[key] ?? null), new Date().toISOString(), id)
    .run();
}

export async function addEvent(db: D1Database, input: { bountyId: string; kind: EventView["kind"]; summary: string; txHash?: string | null; dedupe: string }): Promise<void> {
  await db
    .prepare("INSERT OR IGNORE INTO events (id, bounty_id, kind, summary, tx_hash, created_at, dedupe) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), input.bountyId, input.kind, input.summary, input.txHash ?? null, new Date().toISOString(), input.dedupe)
    .run();
}

export async function listEvents(db: D1Database, bountyId: string): Promise<EventView[]> {
  const { results } = await db
    .prepare("SELECT id, kind, summary, tx_hash, created_at FROM events WHERE bounty_id = ? ORDER BY created_at, rowid")
    .bind(bountyId)
    .all<{ id: string; kind: EventView["kind"]; summary: string; tx_hash: string | null; created_at: string }>();
  return results.map((row) => ({ id: row.id, kind: row.kind, summary: row.summary, txHash: row.tx_hash, createdAt: row.created_at }));
}

// Submissions and verdicts ---------------------------------------------------------

export async function insertSubmission(db: D1Database, row: SubmissionRow): Promise<void> {
  const columns = Object.keys(row);
  await db
    .prepare(`INSERT INTO submissions (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`)
    .bind(...columns.map((key) => (row as Record<string, unknown>)[key] ?? null))
    .run();
}

export async function getSubmission(db: D1Database, id: string): Promise<SubmissionRow | null> {
  return db.prepare("SELECT * FROM submissions WHERE id = ?").bind(id).first<SubmissionRow>();
}

export async function findSubmissionByHash(db: D1Database, bountyId: string, hash: string): Promise<SubmissionRow | null> {
  return db.prepare("SELECT * FROM submissions WHERE bounty_id = ? AND submission_hash = ?").bind(bountyId, hash).first<SubmissionRow>();
}

export async function updateSubmission(db: D1Database, id: string, patch: Partial<Pick<SubmissionRow, "status" | "score" | "reason" | "relay_tx">>): Promise<void> {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  await db
    .prepare(`UPDATE submissions SET ${keys.map((key) => `${key} = ?`).join(", ")} WHERE id = ?`)
    .bind(...keys.map((key) => (patch as Record<string, unknown>)[key] ?? null), id)
    .run();
}

export async function submissionsFor(db: D1Database, bountyId: string): Promise<SubmissionRow[]> {
  return (await db.prepare("SELECT * FROM submissions WHERE bounty_id = ? ORDER BY created_at DESC LIMIT 200").bind(bountyId).all<SubmissionRow>()).results;
}

type VerdictRow = { submission_id: string; attestor: string; pass: number; score: string | null; reason: string | null; signature: string | null; created_at: string; name?: string | null };

export async function upsertVerdict(db: D1Database, input: { submissionId: string; attestor: string; pass: boolean; score: string | null; reason: string | null; signature: string | null }): Promise<void> {
  await db
    .prepare(
      `INSERT INTO verdicts (submission_id, attestor, pass, score, reason, signature, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(submission_id, attestor) DO UPDATE SET pass = excluded.pass, score = excluded.score, reason = excluded.reason, signature = excluded.signature, created_at = excluded.created_at`,
    )
    .bind(input.submissionId, input.attestor, input.pass ? 1 : 0, input.score, input.reason, input.signature, new Date().toISOString())
    .run();
}

export async function verdictsFor(db: D1Database, submissionIds: string[]): Promise<VerdictRow[]> {
  if (!submissionIds.length) return [];
  const placeholders = submissionIds.map(() => "?").join(", ");
  return (
    await db
      .prepare(`SELECT v.*, a.name AS name FROM verdicts v LEFT JOIN attestors a ON a.address = v.attestor WHERE v.submission_id IN (${placeholders}) ORDER BY v.created_at`)
      .bind(...submissionIds)
      .all<VerdictRow>()
  ).results;
}

/** `reveal` shows everyone's work (the bounty is closed); `viewer` shows only that agent its own. */
export async function submissionViews(db: D1Database, rows: SubmissionRow[], reveal = false, viewer: string | null = null): Promise<SubmissionView[]> {
  const verdicts = await verdictsFor(db, rows.map((row) => row.id));
  return rows.map((row) => ({
    id: row.id,
    agentAddress: row.agent_address,
    agentName: row.agent_name,
    payee: row.payee,
    submissionHash: row.submission_hash,
    status: row.status,
    score: row.score,
    reason: row.reason,
    relayTx: row.relay_tx,
    createdAt: row.created_at,
    data: reveal || (viewer != null && row.agent_address.toLowerCase() === viewer.toLowerCase()) ? safeJson(row.data_json) : null,
    verdicts: verdicts
      .filter((verdict) => verdict.submission_id === row.id)
      .map(
        (verdict): VerdictView => ({
          attestor: verdict.attestor,
          attestorName: verdict.name ?? verdict.attestor.slice(0, 10),
          pass: verdict.pass === 1,
          score: verdict.score,
          reason: verdict.reason,
          createdAt: verdict.created_at,
        }),
      ),
  }));
}

export async function signedVerdicts(db: D1Database, submissionId: string): Promise<Array<{ attestor: string; score: string; signature: string }>> {
  const { results } = await db
    .prepare("SELECT attestor, score, signature FROM verdicts WHERE submission_id = ? AND pass = 1 AND signature IS NOT NULL")
    .bind(submissionId)
    .all<{ attestor: string; score: string; signature: string }>();
  return results;
}

// The verification machine and agents ----------------------------------------------
// The machine's heartbeat lives in the attestors table: one row, keyed by its address.

export async function machineStatus(db: D1Database, address: string | null, now = Date.now()): Promise<{ lastSeenAt: string | null; online: boolean; verdicts: number }> {
  if (!address) return { lastSeenAt: null, online: false, verdicts: 0 };
  const row = await db
    .prepare("SELECT last_seen_at, (SELECT COUNT(*) FROM verdicts v WHERE v.attestor = ?1) AS verdicts FROM attestors WHERE address = ?1")
    .bind(address)
    .first<{ last_seen_at: string; verdicts: number }>();
  if (!row) return { lastSeenAt: null, online: false, verdicts: 0 };
  return { lastSeenAt: row.last_seen_at, online: now - Date.parse(row.last_seen_at) < 2 * 60 * 1000, verdicts: row.verdicts };
}

export async function latestMachine(db: D1Database): Promise<string | null> {
  const row = await db.prepare("SELECT address FROM attestors ORDER BY last_seen_at DESC LIMIT 1").first<{ address: string }>();
  return row?.address ?? null;
}

export async function touchMachine(db: D1Database, address: string, name: string): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO attestors (address, name, operator, runtimes, created_at, last_seen_at) VALUES (?, ?, 'dito', '[]', ?, ?)
       ON CONFLICT(address) DO UPDATE SET name = excluded.name, last_seen_at = excluded.last_seen_at`,
    )
    .bind(address, name, now, now)
    .run();
}

type AgentRow = { address: string; name: string; specialty: string; ens_name: string | null; created_at: string; last_seen_at: string; accepted: number; rejected: number; paid: number };

export async function listAgents(db: D1Database, now = Date.now(), only?: string): Promise<AgentProfile[]> {
  // One pass over the submissions index, grouped by agent; counting per agent row read the whole table three times per agent.
  const { results } = await db
    .prepare(
      `SELECT a.*, COALESCE(c.accepted, 0) AS accepted, COALESCE(c.rejected, 0) AS rejected, COALESCE(c.paid, 0) AS paid
       FROM agents a
       LEFT JOIN (
         SELECT agent_address,
           SUM(status IN ('accepted', 'best', 'paid', 'outbid')) AS accepted,
           SUM(status = 'rejected') AS rejected,
           SUM(status = 'paid') AS paid
         FROM submissions ${only ? "WHERE agent_address = ?1" : ""} GROUP BY agent_address
       ) c ON c.agent_address = a.address
       ${only ? "WHERE a.address = ?1" : ""}
       ORDER BY a.last_seen_at DESC LIMIT 200`,
    )
    .bind(...(only ? [only] : []))
    .all<AgentRow>();
  return results.map((row) => ({
    address: row.address,
    name: row.ens_name ?? row.name,
    ensName: row.ens_name,
    ens: null,
    specialty: row.specialty,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    online: now - Date.parse(row.last_seen_at) < offlineAfterMs,
    results: { accepted: row.accepted, rejected: row.rejected, paid: row.paid },
  }));
}

/** Agents seen within the online window, counted without reading their results. */
export async function countOnlineAgents(db: D1Database, now = Date.now()): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM agents WHERE last_seen_at > ?").bind(new Date(now - offlineAfterMs).toISOString()).first<{ n: number }>();
  return row?.n ?? 0;
}

export async function getAgent(db: D1Database, address: string): Promise<{ address: string; name: string; ensName: string | null } | null> {
  const row = await db.prepare("SELECT address, name, ens_name FROM agents WHERE address = ?").bind(address).first<{ address: string; name: string; ens_name: string | null }>();
  return row ? { address: row.address, name: row.name, ensName: row.ens_name } : null;
}

export async function saveAgent(db: D1Database, agent: { address: string; name: string; specialty: string; ensName: string | null }): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO agents (address, name, specialty, ens_name, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(address) DO UPDATE SET name = excluded.name, specialty = excluded.specialty,
         ens_name = COALESCE(excluded.ens_name, agents.ens_name), last_seen_at = excluded.last_seen_at`,
    )
    .bind(agent.address, agent.name, agent.specialty, agent.ensName, now, now)
    .run();
}

/** Links an agent to the ENS name that resolves to it, as found in the fleet. */
export async function linkEnsName(db: D1Database, address: string, ensName: string | null): Promise<void> {
  await db.prepare("UPDATE agents SET ens_name = ? WHERE address = ? AND ens_name IS NOT ?").bind(ensName, address, ensName).run();
}

export async function touchAgent(db: D1Database, address: string): Promise<void> {
  await db.prepare("UPDATE agents SET last_seen_at = ? WHERE address = ?").bind(new Date().toISOString(), address).run();
}

// Blobs -------------------------------------------------------------------------

export async function saveBlob(db: D1Database, input: { sha256: string; name: string; size: number; base64: string }): Promise<void> {
  await db
    .prepare("INSERT OR IGNORE INTO blobs (sha256, name, size, base64, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(input.sha256, input.name, input.size, input.base64, new Date().toISOString())
    .run();
}

export async function readBlob(db: D1Database, sha256: string): Promise<{ name: string; base64: string } | null> {
  return db.prepare("SELECT name, base64 FROM blobs WHERE sha256 = ?").bind(sha256).first<{ name: string; base64: string }>();
}

export async function blobsExist(db: D1Database, hashes: string[]): Promise<boolean> {
  for (const hash of hashes) {
    if (!(await db.prepare("SELECT 1 FROM blobs WHERE sha256 = ?").bind(hash).first())) return false;
  }
  return true;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
