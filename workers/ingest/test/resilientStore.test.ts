import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Attempt, Feed } from "../src/ingestLog.js";
import { RETRY_PAUSE_MS, resilientStore, STORE_LIMIT_MS, StoreTimeout } from "../src/resilientStore.js";
import type { Store } from "../src/rounds.js";

const PREVIOUS: Record<Feed, number | null> = { positions: 1, trips: 2, alerts: null };
const ATTEMPT: Attempt = { attemptedAtMs: 1, round: 0, feeds: { positions: null, trips: null, alerts: null } };

/** A database call that never answers. */
const hangs = () => new Promise<never>(() => {});
const breaks = async () => {
  throw new Error("Network connection lost");
};

function setup(overrides: Partial<Store>) {
  const errors: string[] = [];
  const store: Store = { previous: async () => PREVIOUS, save: async () => {}, log: async () => {}, prune: async () => {}, ...overrides };
  return { errors, store: resilientStore(store, (message) => errors.push(message)) };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("resilientStore", () => {
  it("calls the database once when it answers, and leaves no timer behind", async () => {
    const save = vi.fn(async () => {});
    const { store, errors } = setup({ save });
    await expect(store.previous()).resolves.toEqual(PREVIOUS);
    await store.save([], ATTEMPT);
    expect(save).toHaveBeenCalledExactlyOnceWith([], ATTEMPT);
    expect(errors).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("tries once more, after a pause, when a call fails", async () => {
    const save = vi.fn<Store["save"]>().mockImplementationOnce(breaks).mockResolvedValueOnce();
    const { store, errors } = setup({ save });
    const saving = store.save([], ATTEMPT);
    await vi.advanceTimersByTimeAsync(RETRY_PAUSE_MS - 1);
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await saving;
    expect(save).toHaveBeenCalledTimes(2);
    expect(errors).toEqual(["save failed, trying once more"]);
  });

  it("stops waiting for a call that never answers, and tries once more", async () => {
    const previous = vi.fn<Store["previous"]>().mockImplementationOnce(hangs).mockResolvedValueOnce(PREVIOUS);
    const { store } = setup({ previous });
    const reading = store.previous();
    await vi.advanceTimersByTimeAsync(STORE_LIMIT_MS + RETRY_PAUSE_MS);
    await expect(reading).resolves.toEqual(PREVIOUS);
  });

  it("does not cut a call that is slow but answers in time", async () => {
    const log = vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 18_000)));
    const { store, errors } = setup({ log });
    const logging = store.log(ATTEMPT);
    await vi.advanceTimersByTimeAsync(18_000);
    await logging;
    expect(log).toHaveBeenCalledTimes(1);
    expect(errors).toEqual([]);
  });

  it("gives up after the second failure with the last error", async () => {
    const save = vi.fn(breaks);
    const { store } = setup({ save });
    const saving = expect(store.save([], ATTEMPT)).rejects.toThrow("Network connection lost");
    await vi.advanceTimersByTimeAsync(RETRY_PAUSE_MS);
    await saving;
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("gives up with a timeout when no try is answered", async () => {
    const { store } = setup({ prune: hangs });
    const pruning = expect(store.prune(0)).rejects.toBeInstanceOf(StoreTimeout);
    await vi.advanceTimersByTimeAsync(2 * STORE_LIMIT_MS + RETRY_PAUSE_MS);
    await pruning;
  });
});
