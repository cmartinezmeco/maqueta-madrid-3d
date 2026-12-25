/**
 * First load measurement (RNF-3): how long until the model and its trains are
 * drawn, how much went over the network and what took longest. Computed in the
 * visitor's own browser from the Performance API and shown on screen only with
 * ?medir=1; nothing is sent.
 */

export interface LoadEntry {
  name: string;
  /** Bytes over the network, headers included; 0 when served from the cache. */
  transferSize: number;
  /** In ms since the page started loading: when it was asked for, when the answer began and when it ended. */
  startTime: number;
  responseStart: number;
  responseEnd: number;
}

export interface LoadSummary {
  total: number;
  requests: number;
  byKind: Record<string, number>;
  /** Hosts other than our own that were asked for something (should be none, RF-9). */
  thirdParty: string[];
  /** When the last download finished: up to here, waiting for the network; after it, drawing. */
  networkDoneMs: number;
  /** The requests that took longest: waiting for the answer and downloading it. */
  slowest: { path: string; startMs: number; waitMs: number; downloadMs: number }[];
}

export interface LoadTimes {
  /** First complete drawing of the model, and first drawing with trains (null if none came). */
  modelMs: number;
  trainsMs: number | null;
}

const SLOWEST = 4;

function kindOf(path: string): string {
  if (path.startsWith("/tiles/")) return "teselas";
  if (path === "/" || path.endsWith(".html") || path.startsWith("/assets/")) return "web";
  return "datos";
}

/** The entries of a Web Worker count from when it started: this puts them on the clock of the page. */
export const onPageClock = (entries: LoadEntry[], workerOriginMs: number, pageOriginMs: number): LoadEntry[] =>
  entries.map(({ name, transferSize, startTime, responseStart, responseEnd }) => {
    const shift = workerOriginMs - pageOriginMs;
    return {
      name, transferSize, startTime: startTime + shift, responseEnd: responseEnd + shift,
      responseStart: responseStart && responseStart + shift, // 0 when the browser does not tell
    };
  });

/** Of everything asked for, what had arrived by `untilMs`. */
export function summarizeLoad(all: LoadEntry[], origin: string, untilMs = Infinity): LoadSummary {
  const entries = all.filter(({ responseEnd }) => responseEnd <= untilMs);
  const byKind: Record<string, number> = {};
  const thirdParty = new Set<string>();
  let total = 0;
  let networkDoneMs = 0;
  for (const entry of entries) {
    networkDoneMs = Math.max(networkDoneMs, entry.responseEnd);
    const url = new URL(entry.name, origin);
    if (url.origin !== origin) {
      thirdParty.add(url.host);
      continue;
    }
    const kind = kindOf(url.pathname);
    byKind[kind] = (byKind[kind] ?? 0) + entry.transferSize;
    total += entry.transferSize;
  }
  const slowest = [...entries]
    .sort((a, b) => b.responseEnd - b.startTime - (a.responseEnd - a.startTime))
    .slice(0, SLOWEST)
    .map(({ name, startTime, responseStart, responseEnd }) => {
      const answered = responseStart || responseEnd;
      return { path: new URL(name, origin).pathname, startMs: startTime, waitMs: answered - startTime, downloadMs: responseEnd - answered };
    });
  return { total, requests: entries.length, byKind, thirdParty: [...thirdParty].sort(), networkDoneMs, slowest };
}

const number = (value: number, decimals: number) => value.toFixed(decimals).replace(".", ",");
const mb = (bytes: number) => `${number(bytes / 1_000_000, 2)} MB`;
const seconds = (ms: number) => number(ms / 1000, 1);

export function formatReport({ modelMs, trainsMs }: LoadTimes, summary: LoadSummary): string {
  const doneMs = Math.max(modelMs, trainsMs ?? 0);
  const kinds = Object.entries(summary.byKind)
    .map(([kind, bytes]) => `${kind} ${mb(bytes)}`)
    .join(" · ");
  const lines = [
    trainsMs === null ? `Maqueta en ${seconds(modelMs)} s, sin trenes` : `Maqueta con trenes en ${seconds(doneMs)} s`,
    ...(trainsMs === null ? [] : [`maqueta ${seconds(modelMs)} s · primeros trenes ${seconds(trainsMs)} s`]),
    `red ${seconds(summary.networkDoneMs)} s · después ${seconds(Math.max(0, doneMs - summary.networkDoneMs))} s`,
    `Descargado: ${mb(summary.total)} en ${summary.requests} peticiones`,
    kinds,
    "Lo más lento (inicio + espera + bajada):",
    ...summary.slowest.map(({ path, startMs, waitMs, downloadMs }) => `${path} ${seconds(startMs)} + ${seconds(waitMs)} + ${seconds(downloadMs)} s`),
  ];
  if (summary.thirdParty.length) lines.push(`Otros sitios: ${summary.thirdParty.join(", ")}`);
  return lines.join("\n");
}
