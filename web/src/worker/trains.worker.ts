/** The Web Worker of the trains: everything slow happens here, away from the drawing. */
import { Engine } from "./engine.js";
import type { FromWorker, ToWorker } from "./messages.js";
import { server, type Source } from "./source.js";

const scope = self as unknown as {
  postMessage(message: FromWorker): void;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
  addEventListener(type: "online" | "offline", listener: () => void): void;
};

async function sourceFor(simulate: string | null): Promise<Source> {
  // Vite leaves the simulations out of the published site.
  if (import.meta.env.DEV && simulate) return (await import("../dev/simulation.js")).simulation(simulate);
  return server;
}

let engine: Promise<Engine> | null = null;
scope.onmessage = async ({ data }) => {
  if (data.type === "requests") {
    const entries = (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).map(
      ({ name, transferSize, startTime, responseStart, responseEnd }) => ({ name, transferSize, startTime, responseStart, responseEnd }),
    );
    return scope.postMessage({ type: "requests", originMs: performance.timeOrigin, entries });
  }
  if (data.type === "start") {
    engine = sourceFor(data.simulate).then((source) => new Engine(source, (message) => scope.postMessage(message)));
  }
  (await engine)?.setVisible(data.visible);
};
scope.addEventListener("online", async () => (await engine)?.setOnline(true));
scope.addEventListener("offline", async () => (await engine)?.setOnline(false));
