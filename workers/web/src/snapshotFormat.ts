/**
 * The three Renfe feeds in a single answer, so a visitor makes one request
 * every 20 s instead of three.
 *
 * Layout: 4 bytes with the length of the JSON header (big-endian), the JSON
 * header in UTF-8, then the bodies of positions, trips and alerts one after
 * the other, untouched. The header gives the size of each body; a feed that
 * has never been stored is `null` and takes no bytes.
 */
import { FEEDS, type Feed } from "../../ingest/src/ingestLog.js";

export interface FeedMeta {
  /** Feed header timestamp, Unix seconds. */
  sourceTs: number;
  /** When the ingestion downloaded it, Unix milliseconds (UTC). */
  fetchedAtMs: number;
  size: number;
}

export interface SnapshotHeader {
  v: 1;
  /** Server clock when the answer was built, so ages do not depend on the visitor's clock (RF-30). */
  serverTimeMs: number;
  feeds: Record<Feed, FeedMeta | null>;
}

export interface FeedInput {
  body: Uint8Array;
  sourceTs: number;
  fetchedAtMs: number;
}

export interface DecodedSnapshot {
  header: SnapshotHeader;
  bodies: Record<Feed, Uint8Array | null>;
}

const LENGTH_BYTES = 4;

export function encodeSnapshot(serverTimeMs: number, feeds: Record<Feed, FeedInput | null>): Uint8Array {
  const header: SnapshotHeader = { v: 1, serverTimeMs, feeds: { positions: null, trips: null, alerts: null } };
  let bodiesSize = 0;
  for (const feed of FEEDS) {
    const input = feeds[feed];
    if (!input) continue;
    header.feeds[feed] = { sourceTs: input.sourceTs, fetchedAtMs: input.fetchedAtMs, size: input.body.length };
    bodiesSize += input.body.length;
  }
  const json = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(LENGTH_BYTES + json.length + bodiesSize);
  new DataView(out.buffer).setUint32(0, json.length);
  out.set(json, LENGTH_BYTES);
  let offset = LENGTH_BYTES + json.length;
  for (const feed of FEEDS) {
    const input = feeds[feed];
    if (!input) continue;
    out.set(input.body, offset);
    offset += input.body.length;
  }
  return out;
}

/** Inverse of `encodeSnapshot`. Throws on data that does not follow the layout. */
export function decodeSnapshot(data: Uint8Array): DecodedSnapshot {
  if (data.length < LENGTH_BYTES) throw new Error("snapshot too short");
  const jsonLength = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0);
  const jsonEnd = LENGTH_BYTES + jsonLength;
  if (jsonEnd > data.length) throw new Error("snapshot header runs past the end");
  const header = JSON.parse(new TextDecoder().decode(data.subarray(LENGTH_BYTES, jsonEnd))) as SnapshotHeader;
  if (header?.v !== 1 || typeof header.serverTimeMs !== "number" || !header.feeds) {
    throw new Error("unknown snapshot version");
  }
  const bodies: Record<Feed, Uint8Array | null> = { positions: null, trips: null, alerts: null };
  let offset = jsonEnd;
  for (const feed of FEEDS) {
    const meta = header.feeds[feed];
    if (!meta) continue;
    const end = offset + meta.size;
    if (end > data.length) throw new Error(`snapshot body of ${feed} runs past the end`);
    bodies[feed] = data.subarray(offset, end);
    offset = end;
  }
  if (offset !== data.length) throw new Error("unexpected bytes after the snapshot");
  return { header, bodies };
}
