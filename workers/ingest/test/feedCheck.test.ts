import { describe, expect, it } from "vitest";
import { checkDownload, checkFeed, MAX_BODY_BYTES, storeFailed } from "../src/feedCheck.js";
import { NIGHT_POSITIONS, POSITIONS, POSITIONS_TS as TS } from "./fixtures.js";
import { feedWithTs, text } from "./protobuf.js";

const ok200 = (body: Uint8Array) => ({ kind: "response" as const, status: 200, body });

describe("checkFeed", () => {
  it("publishes a new readable feed", () => {
    expect(checkFeed(POSITIONS, TS - 20, TS + 5)).toEqual({
      publish: true,
      outcome: "ok",
      reason: "new",
      sourceTs: TS,
      size: POSITIONS.length,
    });
  });

  it("publishes the first feed when there is no previous one", () => {
    expect(checkFeed(POSITIONS, null, TS + 5)).toMatchObject({ publish: true, outcome: "ok" });
  });

  it("accepts the night snapshot, which has a header and no trains", () => {
    expect(checkFeed(NIGHT_POSITIONS, null, 1_794_300_000)).toMatchObject({ publish: true, outcome: "ok" });
  });

  it("does not rewrite a feed that Renfe has not republished", () => {
    expect(checkFeed(POSITIONS, TS, TS + 5)).toMatchObject({ publish: false, outcome: "unchanged", reason: "unchanged" });
  });

  it("counts unreadable feeds, timestamps going backwards and timestamps in the future as Renfe failures", () => {
    expect(checkFeed(new Uint8Array(), null, TS)).toMatchObject({ publish: false, outcome: "renfe_error", reason: "unreadable" });
    expect(checkFeed(new Uint8Array(text("<html>busy</html>")), null, TS)).toMatchObject({ reason: "unreadable" });
    expect(checkFeed(POSITIONS, TS + 20, TS + 30)).toMatchObject({ outcome: "renfe_error", reason: "backwards" });
    expect(checkFeed(POSITIONS, null, TS - 120)).toMatchObject({ outcome: "renfe_error", reason: "future" });
  });

  it("tolerates small clock differences", () => {
    expect(checkFeed(POSITIONS, null, TS - 30).publish).toBe(true);
  });

  it("refuses bodies too large for a D1 row", () => {
    const big = new Uint8Array(MAX_BODY_BYTES + 1);
    big.set(feedWithTs(TS));
    expect(checkFeed(big, null, TS)).toMatchObject({ publish: false, outcome: "renfe_error", reason: "too_large" });
  });
});

describe("checkDownload", () => {
  it("checks the body of a 200 answer", () => {
    expect(checkDownload(ok200(POSITIONS), null, TS)).toMatchObject({ publish: true, outcome: "ok" });
  });

  it("counts other statuses, timeouts and network errors as Renfe failures", () => {
    expect(checkDownload({ kind: "response", status: 503, body: new Uint8Array() }, null, TS)).toEqual({
      publish: false,
      outcome: "renfe_error",
      reason: "http_503",
      sourceTs: null,
      size: 0,
    });
    expect(checkDownload({ kind: "timeout" }, TS, TS)).toMatchObject({ outcome: "renfe_error", reason: "timeout", size: null });
    expect(checkDownload({ kind: "network" }, TS, TS)).toMatchObject({ outcome: "renfe_error", reason: "network" });
  });
});

describe("storeFailed", () => {
  it("turns a valid feed into our own failure and keeps what was measured", () => {
    expect(storeFailed(checkFeed(POSITIONS, null, TS), "save_timeout")).toEqual({
      publish: false,
      outcome: "own_error",
      reason: "save_timeout",
      sourceTs: TS,
      size: POSITIONS.length,
    });
  });
});
