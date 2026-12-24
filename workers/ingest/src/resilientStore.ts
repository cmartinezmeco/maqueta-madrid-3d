/**
 * D1 sometimes takes many seconds to answer, or never does, and its Workers
 * API has no time limit of its own. This wraps the store so that every call
 * gets a limit and one more try.
 *
 * A call that ran out of time may still finish later, so every write has to be
 * safe to repeat: the snapshots never replace a newer one and the log ignores
 * a row that is already there (see `index.ts`).
 */
import type { Store } from "./rounds.js";

/**
 * How long a call may take. On 18/11/2026 D1 answered 10–18 s late for two
 * hours; a shorter limit would turn those slow rounds into failed ones.
 */
export const STORE_LIMIT_MS = 20_000;
export const RETRY_PAUSE_MS = 1_000;

/** D1 did not answer within the limit. */
export class StoreTimeout extends Error {
  constructor() {
    super(`D1 did not answer in ${STORE_LIMIT_MS / 1000} s`);
    this.name = "StoreTimeout";
  }
}

export function resilientStore(store: Store, logError: (message: string, error: unknown) => void): Store {
  const twice = async <T>(name: string, call: () => Promise<T>): Promise<T> => {
    try {
      return await withLimit(call());
    } catch (error) {
      logError(`${name} failed, trying once more`, error);
      await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS));
      return withLimit(call());
    }
  };
  return {
    previous: () => twice("previous", () => store.previous()),
    save: (writes, attempt) => twice("save", () => store.save(writes, attempt)),
    log: (attempt) => twice("log", () => store.log(attempt)),
    prune: (beforeMs) => twice("prune", () => store.prune(beforeMs)),
  };
}

async function withLimit<T>(call: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new StoreTimeout()), STORE_LIMIT_MS);
  });
  try {
    return await Promise.race([call, limit]);
  } finally {
    clearTimeout(timer);
  }
}
