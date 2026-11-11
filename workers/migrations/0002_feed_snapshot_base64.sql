-- Latest valid snapshot of each Renfe feed, now as base64 text (RF-1, RF-2).
-- D1 sends BLOB parameters as arrays of numbers in JSON, which used about
-- 5 ms of CPU per round; base64 text costs under 1 ms. The bytes are the same.
-- Replaces the `snapshot` table, which is dropped once both Workers use this one.
CREATE TABLE feed_snapshot (
  feed TEXT PRIMARY KEY CHECK (feed IN ('positions', 'trips', 'alerts')),
  body_b64 TEXT NOT NULL,          -- feed bytes exactly as downloaded, base64
  source_ts INTEGER NOT NULL,      -- feed header timestamp, Unix seconds
  fetched_at_ms INTEGER NOT NULL   -- download time, Unix milliseconds (UTC)
) STRICT;
