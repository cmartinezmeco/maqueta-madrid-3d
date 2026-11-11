/**
 * Feeds are stored in D1 as base64 text instead of BLOBs. D1's binding turns
 * a BLOB parameter into an array of numbers and sends it as JSON, which cost
 * about 5 ms of CPU per round. The runtime's own base64 is used (Workers and
 * Node both have it); it is many times faster than going through btoa.
 */

interface NativeBase64 {
  toBase64(): string;
}
interface NativeBase64Constructor {
  fromBase64(text: string): Uint8Array;
}

export function toBase64(bytes: Uint8Array): string {
  return (bytes as unknown as NativeBase64).toBase64();
}

/** Throws on text that is not valid base64. */
export function fromBase64(text: string): Uint8Array {
  return (Uint8Array as unknown as NativeBase64Constructor).fromBase64(text);
}
