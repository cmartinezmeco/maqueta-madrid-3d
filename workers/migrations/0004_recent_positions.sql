-- Positions of the last two minutes, so that the trains are already moving
-- when the web opens (RF-40). Each round copies here the snapshot it is about
-- to replace in `feed_snapshot`, and deletes the ones that are too old.
CREATE TABLE recent_positions (
  source_ts INTEGER PRIMARY KEY,   -- feed header timestamp, Unix seconds
  body_b64 TEXT NOT NULL,          -- same content as in feed_snapshot
  fetched_at_ms INTEGER NOT NULL   -- download time, Unix milliseconds (UTC)
) STRICT;
