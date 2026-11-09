/// <reference lib="webworker" />
// Decodes real captured feeds every 20 s (Renfe's publication rate) and reports how long it took.
// This is the work the browser will do in the v1, since the ingestion stores the feeds undecoded.
import { buildSnapshot } from "../../../ingest/src/snapshot.ts";

const INTERVAL_MS = 20_000;

async function run() {
  const index: Record<string, string>[] = await (await fetch("/data/feeds/index.json")).json();
  let i = 0;
  const tick = async () => {
    const files = index[i % index.length];
    i++;
    const [positions, trips, alerts] = await Promise.all(
      ["positions", "trips", "alerts"].map(async (k) => new Uint8Array(await (await fetch("/" + files[k])).arrayBuffer())),
    );
    const start = performance.now();
    const snapshot = buildSnapshot({ positions, trips, alerts }, Math.floor(Date.now() / 1000));
    const ms = performance.now() - start;
    postMessage({ ms, trains: snapshot.trains.length, at: performance.timeOrigin + performance.now() });
  };
  await tick();
  setInterval(tick, INTERVAL_MS);
}

run().catch((error) => postMessage({ error: String(error) }));
