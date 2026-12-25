/**
 * The SQL that keeps the snapshots. Every statement is safe to repeat: a round
 * can be tried twice, and a slow one can end after the next (`resilientStore`).
 */

/** Positions older than this, compared with the newest ones, are deleted (RF-40). */
export const RECENT_S = 120;

/**
 * Keep the positions that are about to be replaced. The copy happens inside
 * the database: the feed does not travel again and the Worker spends no CPU on it.
 */
export const KEEP_RECENT =
  "INSERT INTO recent_positions (source_ts, body_b64, fetched_at_ms) " +
  "SELECT source_ts, body_b64, fetched_at_ms FROM feed_snapshot WHERE feed = 'positions' " +
  "ON CONFLICT (source_ts) DO NOTHING";

/** Parameter: header timestamp of the positions being saved. */
export const DROP_OLD_RECENT = `DELETE FROM recent_positions WHERE source_ts < ? - ${RECENT_S}`;

export const UPSERT_SNAPSHOT =
  "INSERT INTO feed_snapshot (feed, body_b64, source_ts, fetched_at_ms) VALUES (?, ?, ?, ?) " +
  "ON CONFLICT (feed) DO UPDATE SET body_b64 = excluded.body_b64, source_ts = excluded.source_ts, fetched_at_ms = excluded.fetched_at_ms " +
  // A slow slot finishing after the next one must not replace a newer snapshot.
  "WHERE excluded.source_ts > feed_snapshot.source_ts";

/** The positions before the ones in `feed_snapshot`, oldest first. */
export const SELECT_RECENT =
  "SELECT source_ts, body_b64, fetched_at_ms FROM recent_positions " +
  "WHERE source_ts < (SELECT source_ts FROM feed_snapshot WHERE feed = 'positions') " +
  `AND source_ts >= (SELECT source_ts FROM feed_snapshot WHERE feed = 'positions') - ${RECENT_S} ORDER BY source_ts`;
