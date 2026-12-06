-- Agent results are counted per agent and status; without this index every count scanned all submissions.
CREATE INDEX IF NOT EXISTS idx_submissions_agent ON submissions (agent_address, status);
-- Online agents are counted by last_seen_at on every stats request.
CREATE INDEX IF NOT EXISTS idx_agents_seen ON agents (last_seen_at);
