/** Helpers to rebuild ingestion cycles from the capture log. */

export interface LogRecord {
  feed?: string;
  result?: string;
  path?: string | null;
  changed?: boolean | null;
  bytes?: number;
}

export interface Cycle {
  positions: string;
  trips: string;
  alerts: string;
  bytes: number;
}

const FEED_KEYS: Record<string, keyof Omit<Cycle, "bytes">> = {
  vehicle_positions: "positions",
  trip_updates: "trips",
  alerts: "alerts",
};

/**
 * One cycle per "alerts" attempt (the last feed of each capture cycle), using the
 * latest stored file of every feed. Unchanged downloads reuse the previous file,
 * which is exactly what the ingestion would have received.
 */
export function buildCycles(records: LogRecord[]): Cycle[] {
  const latest: Partial<Record<keyof Omit<Cycle, "bytes">, { path: string; bytes: number }>> = {};
  const cycles: Cycle[] = [];
  for (const record of records) {
    const key = record.feed ? FEED_KEYS[record.feed] : undefined;
    if (!key) continue;
    if (record.result === "ok" && record.changed && record.path) {
      latest[key] = { path: record.path, bytes: record.bytes ?? 0 };
    }
    if (key === "alerts" && latest.positions && latest.trips && latest.alerts) {
      cycles.push({
        positions: latest.positions.path,
        trips: latest.trips.path,
        alerts: latest.alerts.path,
        bytes: latest.positions.bytes + latest.trips.bytes + latest.alerts.bytes,
      });
    }
  }
  return cycles;
}

/** Linear-interpolation percentile (same as numpy's default). */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}
