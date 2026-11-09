/** Frame-rate statistics for the measurement sessions (spec 001, RF-34). */

/** Tolerance for frames that fall exactly on a window edge (floating point). */
const EPSILON_MS = 1e-6;

export interface FpsStats {
  frames: number;
  durationMs: number;
  meanFps: number | null;
  worstWindowFps: number | null;
}

/**
 * `frameTimes` are the timestamps (ms) of every rendered frame in a session.
 * The worst window is the lowest number of frames completed in any 1 s window
 * that fits entirely inside the session.
 */
export function fpsStats(frameTimes: number[]): FpsStats {
  const n = frameTimes.length;
  if (n < 2) return { frames: n, durationMs: 0, meanFps: null, worstWindowFps: null };
  const first = frameTimes[0];
  const last = frameTimes[n - 1];
  const durationMs = last - first;
  const meanFps = ((n - 1) * 1000) / durationMs;
  if (durationMs < 1000) return { frames: n, durationMs, meanFps, worstWindowFps: meanFps };

  let worst = Infinity;
  let j = 0;
  for (let i = 0; i < n && frameTimes[i] + 1000 <= last; i++) {
    if (j < i) j = i;
    while (j + 1 < n && frameTimes[j + 1] <= frameTimes[i] + 1000 + EPSILON_MS) j++;
    worst = Math.min(worst, j - i); // frames completed in (t_i, t_i + 1 s]
  }
  return { frames: n, durationMs, meanFps, worstWindowFps: worst };
}

export function summarize(values: number[]): { count: number; median: number | null; max: number | null } {
  if (values.length === 0) return { count: 0, median: null, max: null };
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length / 2;
  const median = s.length % 2 ? s[Math.floor(mid)] : (s[mid - 1] + s[mid]) / 2;
  return { count: s.length, median, max: s[s.length - 1] };
}
