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
  return pack(header, FEEDS.flatMap((feed) => feeds[feed]?.body ?? []), bodiesSize);
}

function pack(header: unknown, bodies: Uint8Array[], bodiesSize: number): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(LENGTH_BYTES + json.length + bodiesSize);
  new DataView(out.buffer).setUint32(0, json.length);
  out.set(json, LENGTH_BYTES);
  let offset = LENGTH_BYTES + json.length;
  for (const body of bodies) {
    out.set(body, offset);
    offset += body.length;
  }
  return out;
}

/** Inverse of `encodeSnapshot`. Throws on data that does not follow the layout. */
export function decodeSnapshot(data: Uint8Array): DecodedSnapshot {
  const { header, jsonEnd } = unpackHeader<SnapshotHeader>(data);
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

function unpackHeader<T>(data: Uint8Array): { header: T; jsonEnd: number } {
  if (data.length < LENGTH_BYTES) throw new Error("snapshot too short");
  const jsonLength = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0);
  const jsonEnd = LENGTH_BYTES + jsonLength;
  if (jsonEnd > data.length) throw new Error("snapshot header runs past the end");
  return { header: JSON.parse(new TextDecoder().decode(data.subarray(LENGTH_BYTES, jsonEnd))) as T, jsonEnd };
}

/** The positions before the current ones (/api/recent): the same layout, with a list in the header. */
export interface RecentHeader {
  v: 1;
  positions: FeedMeta[];
}

export function encodeRecent(positions: FeedInput[]): Uint8Array {
  const header: RecentHeader = {
    v: 1,
    positions: positions.map(({ body, sourceTs, fetchedAtMs }) => ({ sourceTs, fetchedAtMs, size: body.length })),
  };
  return pack(header, positions.map(({ body }) => body), positions.reduce((sum, { body }) => sum + body.length, 0));
}

/** Inverse of `encodeRecent`. Throws on data that does not follow the layout. */
export function decodeRecent(data: Uint8Array): FeedInput[] {
  const { header, jsonEnd } = unpackHeader<RecentHeader>(data);
  if (header?.v !== 1 || !Array.isArray(header.positions)) throw new Error("unknown version of the recent positions");
  let offset = jsonEnd;
  const positions = header.positions.map(({ sourceTs, fetchedAtMs, size }) => {
    const body = data.subarray(offset, (offset += size));
    return { sourceTs, fetchedAtMs, body };
  });
  if (offset !== data.length) throw new Error("the recent positions do not have the size they say");
  return positions;
}
