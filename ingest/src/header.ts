/**
 * Minimal protobuf reader that extracts only FeedMessage.header.timestamp
 * (field 1 -> field 3, varint) from a GTFS-RT feed, without decoding anything else.
 * Malformed input returns null instead of throwing.
 */

const VARINT = 0;
const FIXED64 = 1;
const LENGTH_DELIMITED = 2;
const FIXED32 = 5;

class Malformed extends Error {}

function readVarint(data: Uint8Array, pos: number): [number, number] {
  let value = 0;
  let scale = 1; // multiply instead of shifting: JS bit operators are 32-bit
  for (let i = 0; i < 10; i++) {
    if (pos >= data.length) throw new Malformed("truncated varint");
    const byte = data[pos++];
    value += (byte & 0x7f) * scale;
    if ((byte & 0x80) === 0) return [value, pos];
    scale *= 128;
  }
  throw new Malformed("varint too long");
}

/** Find the first field `wanted` of wire type `wantedWire`; returns its value and payload bounds. */
function findField(
  data: Uint8Array,
  start: number,
  end: number,
  wanted: number,
  wantedWire: number,
): { value: number; from: number; to: number } | null {
  let pos = start;
  while (pos < end) {
    const [key, afterKey] = readVarint(data, pos);
    const number = Math.floor(key / 8);
    const wire = key % 8;
    if (number === 0) throw new Malformed("field number 0");
    pos = afterKey;
    let value = 0;
    let from = pos;
    if (wire === VARINT) {
      [value, pos] = readVarint(data, pos);
    } else if (wire === FIXED64) {
      pos += 8;
    } else if (wire === FIXED32) {
      pos += 4;
    } else if (wire === LENGTH_DELIMITED) {
      const [length, afterLength] = readVarint(data, pos);
      from = afterLength;
      pos = afterLength + length;
    } else {
      throw new Malformed(`unsupported wire type ${wire}`);
    }
    if (pos > end) throw new Malformed("field runs past the end");
    if (number === wanted && wire === wantedWire) return { value, from, to: pos };
  }
  return null;
}

export function readHeaderTimestamp(data: Uint8Array): number | null {
  try {
    const header = findField(data, 0, data.length, 1, LENGTH_DELIMITED);
    if (!header) return null;
    const timestamp = findField(data, header.from, header.to, 3, VARINT);
    return timestamp ? timestamp.value : null;
  } catch (error) {
    if (error instanceof Malformed) return null;
    throw error;
  }
}
