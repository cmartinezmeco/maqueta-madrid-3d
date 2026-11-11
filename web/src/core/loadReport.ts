/**
 * First load measurement (RNF-3): how long until the model is drawn and how
 * much went over the network. Computed in the visitor's own browser from the
 * Performance API and shown on screen only with ?medir=1; nothing is sent.
 */

export interface LoadEntry {
  name: string;
  /** Bytes over the network, headers included; 0 when served from the cache. */
  transferSize: number;
  /** When the download finished, in ms since the page started loading. */
  responseEnd?: number;
}

export interface LoadSummary {
  total: number;
  requests: number;
  byKind: Record<string, number>;
  /** Hosts other than our own that were asked for something (should be none, RF-9). */
  thirdParty: string[];
  /** When the last download finished: up to here, waiting for the network; after it, drawing. */
  networkDoneMs: number;
}

function kindOf(path: string): string {
  if (path.startsWith("/tiles/")) return "teselas";
  if (path === "/" || path.endsWith(".html") || path.startsWith("/assets/")) return "web";
  return "datos";
}

export function summarizeLoad(entries: LoadEntry[], origin: string): LoadSummary {
  const byKind: Record<string, number> = {};
  const thirdParty = new Set<string>();
  let total = 0;
  let networkDoneMs = 0;
  for (const entry of entries) {
    networkDoneMs = Math.max(networkDoneMs, entry.responseEnd ?? 0);
    const url = new URL(entry.name, origin);
    if (url.origin !== origin) {
      thirdParty.add(url.host);
      continue;
    }
    const kind = kindOf(url.pathname);
    byKind[kind] = (byKind[kind] ?? 0) + entry.transferSize;
    total += entry.transferSize;
  }
  return { total, requests: entries.length, byKind, thirdParty: [...thirdParty].sort(), networkDoneMs };
}

const number = (value: number, decimals: number) => value.toFixed(decimals).replace(".", ",");
const mb = (bytes: number) => `${number(bytes / 1_000_000, 2)} MB`;

export function formatReport(elapsedMs: number, summary: LoadSummary): string {
  const kinds = Object.entries(summary.byKind)
    .map(([kind, bytes]) => `${kind} ${mb(bytes)}`)
    .join(" · ");
  const lines = [
    `Maqueta dibujada en ${number(elapsedMs / 1000, 1)} s`,
    `red ${number(summary.networkDoneMs / 1000, 1)} s · dibujo ${number(Math.max(0, elapsedMs - summary.networkDoneMs) / 1000, 1)} s`,
    `Descargado: ${mb(summary.total)} en ${summary.requests} peticiones`,
    kinds,
  ];
  if (summary.thirdParty.length) lines.push(`Otros sitios: ${summary.thirdParty.join(", ")}`);
  return lines.join("\n");
}
