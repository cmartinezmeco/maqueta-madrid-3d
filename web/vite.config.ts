import { defineConfig } from "vite";

declare const process: { env: Record<string, string | undefined> };
const SITE = "https://mapa.maquetamadrid3d.workers.dev";

export default defineConfig({
  // The tests read real Renfe feeds from test/fixtures.
  assetsInclude: ["**/*.pb"],
  // In development the tiles, tracks and outline come straight from the files
  // the site Worker serves (workers/web/static).
  publicDir: "../workers/web/static",
  server: {
    host: true,
    port: 5173,
    // The real trains, from the published site (the same shared snapshot as any visitor).
    // API=http://localhost:8788 takes them from a site Worker running here instead.
    proxy: Object.fromEntries(
      ["/api", "/schedule"].map((path) => [path, { target: (path === "/api" && process.env.API) || SITE, changeOrigin: true }]),
    ),
    // Only what the web shares with the rest of the project.
    fs: { allow: [".", "../workers/web/src", "../workers/ingest/src", "../test/fixtures/renfe"] },
  },
  worker: { format: "es" },
  // MapLibre alone is over the default limit, and it is needed from the start.
  build: { outDir: "dist", emptyOutDir: true, copyPublicDir: false, chunkSizeWarningLimit: 1200 },
});
