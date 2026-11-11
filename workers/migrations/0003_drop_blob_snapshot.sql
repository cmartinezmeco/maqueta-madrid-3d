-- The feeds now live in `feed_snapshot` as base64 (migration 0002).
-- Both Workers stopped using this table on 11/11/2026.
DROP TABLE snapshot;
