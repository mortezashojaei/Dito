-- Dito is rebuilt around pluggable verifiers. The single-signer bounty tables are replaced.
DROP TRIGGER IF EXISTS require_funded_bounty;
DROP TABLE IF EXISTS payment_sessions;
DROP TABLE IF EXISTS events;
DROP TABLE IF EXISTS submissions;
DROP TABLE IF EXISTS attempts;
DROP TABLE IF EXISTS hosted_agents;
DROP TABLE IF EXISTS chain_receipts;
DROP TABLE IF EXISTS memory_escrow;
DROP TABLE IF EXISTS bounties;

CREATE TABLE bounties (
  id TEXT PRIMARY KEY,
  bounty_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  verifier_id TEXT NOT NULL,
  runtime TEXT NOT NULL,
  params_json TEXT NOT NULL,
  spec_hex TEXT NOT NULL,
  spec_hash TEXT NOT NULL,
  verifier_address TEXT NOT NULL,
  attestors_json TEXT,
  threshold INTEGER,
  mode TEXT NOT NULL,
  commit_required INTEGER NOT NULL,
  reveal_window INTEGER NOT NULL,
  network TEXT NOT NULL,
  chain_mode TEXT NOT NULL,
  escrow_address TEXT NOT NULL,
  reward_amount TEXT NOT NULL,
  deadline TEXT NOT NULL,
  closes_at TEXT NOT NULL,
  status TEXT NOT NULL,
  requester TEXT NOT NULL,
  owner_token_hash TEXT NOT NULL,
  fund_tx TEXT NOT NULL UNIQUE,
  fund_block TEXT,
  best_solver TEXT,
  best_score TEXT,
  best_submission_id TEXT,
  settle_tx TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_bounties_status ON bounties (status, updated_at DESC);

CREATE TABLE checkouts (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE blobs (
  sha256 TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  base64 TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE custom_verifiers (
  id TEXT PRIMARY KEY,
  wasm_keccak TEXT NOT NULL UNIQUE,
  author TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  wasm_base64 TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE submissions (
  id TEXT PRIMARY KEY,
  bounty_id TEXT NOT NULL,
  agent_address TEXT NOT NULL,
  agent_name TEXT NOT NULL,
  payee TEXT NOT NULL,
  data_json TEXT NOT NULL,
  submission_hash TEXT NOT NULL,
  status TEXT NOT NULL,
  score TEXT,
  reason TEXT,
  relay_tx TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (bounty_id, submission_hash)
);
CREATE INDEX idx_submissions_bounty ON submissions (bounty_id, created_at);
CREATE INDEX idx_submissions_status ON submissions (status, created_at);

CREATE TABLE verdicts (
  submission_id TEXT NOT NULL,
  attestor TEXT NOT NULL,
  pass INTEGER NOT NULL,
  score TEXT,
  reason TEXT,
  signature TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (submission_id, attestor)
);

CREATE TABLE attestors (
  address TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  operator TEXT NOT NULL,
  runtimes TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  bounty_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  tx_hash TEXT,
  created_at TEXT NOT NULL,
  dedupe TEXT NOT NULL UNIQUE
);
CREATE INDEX idx_events_bounty ON events (bounty_id, created_at);

-- Local mode simulates the escrow contract in this table.
CREATE TABLE memory_escrow (
  bounty_key TEXT PRIMARY KEY,
  state_json TEXT NOT NULL
);

-- One transaction can satisfy only one outcome bounty.
CREATE TABLE outcome_claims (
  tx_hash TEXT PRIMARY KEY,
  bounty_id TEXT NOT NULL,
  submission_id TEXT NOT NULL
);
