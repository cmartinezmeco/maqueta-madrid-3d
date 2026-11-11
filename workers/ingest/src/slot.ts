/**
 * Each ingestion Worker owns one slot of the minute (0, 1 or 2, that is 0, 20
 * or 40 s), set by the SLOT variable in wrangler.jsonc. Three Workers with one
 * round each keep every invocation inside the 10 ms CPU limit of the free
 * plan; one Worker doing three rounds used about 16 ms.
 */
import { ROUNDS_PER_MINUTE } from "./ingestLog.js";

export function slotFromEnv(env: { SLOT?: string }): number {
  const raw = env.SLOT ?? "";
  const slot = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(slot) || slot < 0 || slot >= ROUNDS_PER_MINUTE) {
    throw new Error(`SLOT must be 0, 1 or 2, got "${raw}"`);
  }
  return slot;
}
