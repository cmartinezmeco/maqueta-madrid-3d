import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  server: {
    host: true, // reachable from the phone on the same Wi-Fi
    port: 5173,
    fs: { allow: [here("."), here("../../ingest/src")] },
  },
  resolve: {
    // The worker reuses ingest/src/snapshot.ts; make it use this project's copy of the bindings.
    alias: { "gtfs-realtime-bindings": here("node_modules/gtfs-realtime-bindings") },
  },
  optimizeDeps: { include: ["gtfs-realtime-bindings"] },
  worker: { format: "es" },
});
