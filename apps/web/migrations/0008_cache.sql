-- Slow reads kept between requests, such as the ENS fleet, refreshed in the background.
CREATE TABLE cache (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  at TEXT NOT NULL
);
