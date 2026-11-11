-- Latest valid snapshot of each Renfe feed, stored byte for byte (RF-1, RF-2).
CREATE TABLE snapshot (
  feed TEXT PRIMARY KEY CHECK (feed IN ('positions', 'trips', 'alerts')),
  body BLOB NOT NULL,
  source_ts INTEGER NOT NULL,      -- feed header timestamp, Unix seconds
  fetched_at_ms INTEGER NOT NULL   -- download time, Unix milliseconds (UTC)
) STRICT;

-- One row per ingestion attempt, kept for 8 days (RF-3).
-- Outcomes: ok, unchanged, renfe_error, own_error.
CREATE TABLE ingest_log (
  attempted_at_ms INTEGER PRIMARY KEY,  -- round start, Unix milliseconds (UTC)
  round INTEGER NOT NULL,               -- 0, 1 or 2 inside its minute
  positions_outcome TEXT NOT NULL,
  positions_reason TEXT NOT NULL,
  positions_size INTEGER,
  positions_source_ts INTEGER,
  trips_outcome TEXT NOT NULL,
  trips_reason TEXT NOT NULL,
  trips_size INTEGER,
  trips_source_ts INTEGER,
  alerts_outcome TEXT NOT NULL,
  alerts_reason TEXT NOT NULL,
  alerts_size INTEGER,
  alerts_source_ts INTEGER
) STRICT;
