/**
 * Feeds are stored in D1 as base64 text instead of BLOBs. D1's binding turns
 * a BLOB parameter into an array of numbers and sends it as JSON, which cost
 * about 5 ms of CPU per round; base64 costs under 1 ms.
 */

/** Bytes per String.fromCharCode call, well below the engine's argument limit. */
const CHUNK = 0x8000;

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[]);
  }
  return btoa(binary);
}

/** Throws on text that is not valid base64. */
export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
