/**
 * Three ingestion Workers share the minute. Each one has a slot (0, 1 or 2)
 * and a target second of the clock (:08, :28 or :48, a few seconds after
 * Renfe publishes: at :03, :23 and :43 since December 2026), set in wrangler.jsonc. One round per
 * invocation keeps each one inside the 10 ms CPU limit of the free plan; one
 * Worker doing three rounds used about 16 ms.
 *
 * Cloudflare starts each Worker's cron at its own second of the minute, so
 * the round is placed by the clock, not by the cron's start.
 */
import { FEEDS, ROUNDS_PER_MINUTE, type Feed } from "./ingestLog.js";

export interface SlotConfig {
  slot: number;
  targetSecond: number;
}

export function slotFromEnv(env: { SLOT?: string; TARGET_SECOND?: string }): SlotConfig {
  const slot = parseWhole(env.SLOT);
  if (slot === null || slot >= ROUNDS_PER_MINUTE) throw new Error(`SLOT must be 0, 1 or 2, got "${env.SLOT ?? ""}"`);
  const targetSecond = parseWhole(env.TARGET_SECOND);
  if (targetSecond === null || targetSecond > 59) {
    throw new Error(`TARGET_SECOND must be 0 to 59, got "${env.TARGET_SECOND ?? ""}"`);
  }
  return { slot, targetSecond };
}

/** Alerts change rarely and may be up to 10 min old (RF-33): once a minute is enough. */
export function feedsForSlot(slot: number): readonly Feed[] {
  return slot === 0 ? FEEDS : FEEDS.filter((feed) => feed !== "alerts");
}

function parseWhole(raw: string | undefined): number | null {
  return raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : null;
}
