CREATE TABLE agents (
  address TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  specialty TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE attempts (
  id TEXT PRIMARY KEY,
  bounty_id TEXT NOT NULL,
  agent_address TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (bounty_id, agent_address)
);

CREATE TABLE submissions (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL,
  bounty_id TEXT NOT NULL,
  agent_address TEXT NOT NULL,
  artifact_hash TEXT NOT NULL,
  artifact_base64 TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  verdict TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_submissions_bounty ON submissions (bounty_id, created_at);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  bounty_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL,
  summary TEXT NOT NULL,
  tx_hash TEXT,
  dedupe TEXT NOT NULL UNIQUE
);

CREATE INDEX idx_events_bounty ON events (bounty_id, created_at, id);

CREATE TABLE chain_receipts (
  tx_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  bounty_id TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE memory_escrow (
  bounty_key TEXT PRIMARY KEY,
  requester TEXT NOT NULL,
  verifier TEXT NOT NULL,
  amount TEXT NOT NULL,
  deadline INTEGER NOT NULL,
  settled INTEGER NOT NULL DEFAULT 0,
  solver TEXT,
  submission_id TEXT,
  fund_tx TEXT NOT NULL UNIQUE,
  settle_tx TEXT,
  settle_kind TEXT
);

ALTER TABLE bounties ADD COLUMN payload_text TEXT;
ALTER TABLE bounties ADD COLUMN payload_bytes INTEGER;
ALTER TABLE bounties ADD COLUMN target_bytes INTEGER;
ALTER TABLE bounties ADD COLUMN verifier_address TEXT;
ALTER TABLE bounties ADD COLUMN requester_address TEXT;
ALTER TABLE bounties ADD COLUMN fund_tx TEXT;
ALTER TABLE bounties ADD COLUMN claim_tx TEXT;
ALTER TABLE bounties ADD COLUMN refund_tx TEXT;
ALTER TABLE bounties ADD COLUMN winner_submission_id TEXT;

CREATE INDEX idx_bounties_status ON bounties (status, updated_at DESC);
