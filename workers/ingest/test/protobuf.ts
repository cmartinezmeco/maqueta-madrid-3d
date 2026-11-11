/** Helpers to build small protobuf messages by hand in tests. */
export const varint = (n: number): number[] => {
  const out: number[] = [];
  do {
    let byte = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) byte |= 0x80;
    out.push(byte);
  } while (n > 0);
  return out;
};
export const field = (num: number, wire: number, payload: number[]) =>
  wire === 2
    ? [...varint((num << 3) | wire), ...varint(payload.length), ...payload]
    : [...varint((num << 3) | wire), ...payload];
export const bytes = (...parts: number[][]) => new Uint8Array(parts.flat());
export const text = (s: string) => [...new TextEncoder().encode(s)];

/** A minimal FeedMessage whose header carries only `timestamp`. */
export const feedWithTs = (ts: number) => bytes(field(1, 2, [...field(1, 2, text("2.0")), ...field(3, 0, varint(ts))]));
