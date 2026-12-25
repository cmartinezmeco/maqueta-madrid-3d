/**
 * Serves the built web with a recorded stretch of Renfe in place of the live
 * trains (tools/replay/replay.sh). The page takes the time from the server, so
 * its code is the published one, untouched. Every load starts at the same moment.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { encodeRecent, encodeSnapshot, type FeedInput } from "../workers/web/src/snapshotFormat.js";
import { readHeaderTimestamp } from "../workers/ingest/src/header.js";

declare const process: { env: Record<string, string | undefined> };
const { REPLAY_START, REPLAY_CAPTURE, REPLAY_SITE } = process.env;
if (!REPLAY_START || !REPLAY_CAPTURE || !REPLAY_SITE) throw new Error("Use tools/replay/replay.sh");

const START_MS = Date.parse(REPLAY_START);
const RECENT_MS = 120_000;
const FILES = { positions: "vehicle_positions", trips: "trip_updates", alerts: "alerts" };
type Feed = keyof typeof FEEDS;

/** The downloads of the day, oldest first. */
const FEEDS = Object.fromEntries(
  Object.entries(FILES).map(([feed, name]) => {
    const day = join(REPLAY_CAPTURE, REPLAY_START.slice(0, 10));
    const files = readdirSync(day, { recursive: true, encoding: "utf8" }).filter((file) => file.includes(`${name}-`));
    const downloads = files.map((file) => {
      const [, date, h, m, s] = /-(\d{8})T(\d\d)(\d\d)(\d\d)Z\.pb$/.exec(file)!;
      return { atMs: Date.parse(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}T${h}:${m}:${s}Z`), path: join(day, file) };
    });
    return [feed, downloads.sort((a, b) => a.atMs - b.atMs)];
  }),
) as Record<keyof typeof FILES, { atMs: number; path: string }[]>;

const read = ({ atMs, path }: { atMs: number; path: string }): FeedInput => {
  const body = new Uint8Array(readFileSync(path));
  return { body, sourceTs: readHeaderTimestamp(body)!, fetchedAtMs: atMs };
};
const latest = (feed: Feed, nowMs: number) => FEEDS[feed].filter(({ atMs }) => atMs <= nowMs).pop();

function recording(): Plugin {
  let openedMs = Date.now();
  return {
    name: "recording",
    configurePreviewServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = new URL(request.url ?? "/", "http://replay").pathname;
        if (path === "/") openedMs = Date.now();
        const nowMs = START_MS + Date.now() - openedMs;
        const send = (body: Uint8Array) => {
          response.setHeader("Content-Type", "application/x-protobuf");
          response.setHeader("Cache-Control", "no-store");
          response.end(body);
        };
        if (path === "/api/snapshot") {
          const feed = (name: Feed) => {
            const file = latest(name, nowMs);
            return file ? read(file) : null;
          };
          return send(encodeSnapshot(nowMs, { positions: feed("positions"), trips: feed("trips"), alerts: feed("alerts") }));
        }
        if (path === "/api/recent") {
          const current = latest("positions", nowMs);
          const before = FEEDS.positions.filter(({ atMs }) => !!current && atMs < current.atMs && atMs >= current.atMs - RECENT_MS);
          return send(encodeRecent(before.map(read)));
        }
        next();
      });
    },
  };
}

export default defineConfig({
  appType: "mpa", // a tile that does not exist is a 404, as in the published site
  build: { outDir: REPLAY_SITE },
  plugins: [recording()],
  preview: { host: true, port: 5173, strictPort: true },
});
