-- Payment sessions are private, immutable checkout data, never public bounties.
CREATE TABLE payment_sessions (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL
);
-- Existing unfunded rows remain stored for historical recovery, but are no
-- longer returned by public bounty queries. New bounties must be funded.
CREATE TRIGGER require_funded_bounty BEFORE INSERT ON bounties
WHEN NEW.status != 'funded' OR NEW.fund_tx IS NULL OR NEW.requester_address IS NULL
BEGIN
  SELECT RAISE(ABORT, 'Bounties require confirmed funding');
END;
