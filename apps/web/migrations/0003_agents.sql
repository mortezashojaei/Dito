ALTER TABLE agents ADD COLUMN hosted INTEGER NOT NULL DEFAULT 0;

CREATE TABLE hosted_agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  template TEXT NOT NULL,
  max_submissions INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  stopped_at TEXT,
  attached_address TEXT
);
