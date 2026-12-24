import { defineConfig } from "vite";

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
    proxy: Object.fromEntries(
      ["/api", "/schedule"].map((path) => [path, { target: "https://mapa.maquetamadrid3d.workers.dev", changeOrigin: true }]),
    ),
    // Only what the web shares with the rest of the project.
    fs: { allow: [".", "../workers/web/src", "../workers/ingest/src", "../test/fixtures/renfe"] },
  },
  worker: { format: "es" },
  // MapLibre and deck.gl are 1.7 MB (460 KB compressed), and both are needed from the start.
  build: { outDir: "dist", emptyOutDir: true, copyPublicDir: false, chunkSizeWarningLimit: 1800 },
});
