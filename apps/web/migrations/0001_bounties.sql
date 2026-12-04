CREATE TABLE bounties (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  requirements TEXT NOT NULL,
  inputs TEXT NOT NULL,
  acceptance_criteria TEXT NOT NULL,
  reward_amount TEXT NOT NULL,
  reward_network TEXT NOT NULL,
  verifier_kind TEXT NOT NULL,
  verifier_name TEXT NOT NULL,
  verifier_details TEXT NOT NULL,
  deadline TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  edit_token_hash TEXT NOT NULL
);

CREATE INDEX idx_bounties_updated_at ON bounties (updated_at DESC, id DESC);
