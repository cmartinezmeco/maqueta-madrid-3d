/** ?medir=fps: the frame rate along a fixed path of the camera (RNF-2). Nothing is sent. */
import type maplibregl from "maplibre-gl";
import type { Camera } from "../core/camera.js";
import { cameraAt, formatFrameRate, formatPauses, frameRate, pauses, SESSION_S, type LongFrame } from "../core/frameRate.js";
import { showReport, trainsDrawn } from "./report.js";

/** From the first complete drawing with trains until the camera moves. */
const SETTLE_MS = 3000;

/** Not in TypeScript's own types yet. Chrome tells it from version 123; other browsers do not. */
interface LongFrameEntry extends PerformanceEntry {
  styleAndLayoutStart: number;
  scripts: { duration: number; invoker: string; sourceFunctionName: string }[];
}

function watchLongFrames(frames: LongFrame[]): PerformanceObserver {
  const observer = new PerformanceObserver((list) => {
    for (const { startTime, duration, styleAndLayoutStart, scripts } of list.getEntries() as LongFrameEntry[]) {
      const to = startTime + duration;
      const [longest] = [...scripts].sort((a, b) => b.duration - a.duration);
      frames.push({
        from: startTime,
        to,
        scripts: scripts.reduce((sum, script) => sum + script.duration, 0),
        layout: styleAndLayoutStart ? to - styleAndLayoutStart : 0,
        longest: longest ? `${longest.invoker} ${longest.sourceFunctionName}`.trim() : "nada",
      });
    }
  });
  observer.observe({ type: "long-animation-frame" });
  return observer;
}

export function measureFrames(map: maplibregl.Map, overview: () => Camera): void {
  map.getContainer().style.pointerEvents = "none"; // a touch would change the path
  const wait = setInterval(() => {
    if (document.documentElement.dataset.ready !== "1" || trainsDrawn() === 0) return;
    clearInterval(wait);
    setTimeout(run, SETTLE_MS);
  }, 100);

  function run(): void {
    const start = overview();
    const times: number[] = [];
    const trains: number[] = [];
    const count = () => {
      times.push(performance.now());
      trains.push(trainsDrawn());
    };
    const tiles: { at: number; level: number }[] = [];
    const arrived = ({ tile }: maplibregl.MapSourceDataEvent) => {
      if (tile) tiles.push({ at: performance.now(), level: tile.tileID.canonical.z });
    };
    map.on("sourcedata", arrived);
    const frames: LongFrame[] = [];
    const watching = watchLongFrames(frames);
    map.on("render", count);
    const begin = performance.now();
    const step = () => {
      const second = (performance.now() - begin) / 1000;
      map.jumpTo(cameraAt(second, start));
      if (second < SESSION_S) return void requestAnimationFrame(step);
      map.off("render", count);
      map.off("sourcedata", arrived);
      map.getContainer().style.pointerEvents = "";
      const { clientWidth: width, clientHeight: height } = map.getContainer();
      const summary = formatFrameRate(frameRate(times), trains, { width, height, pixelRatio: map.getPixelRatio() });
      // The browser tells the last long frames a moment later.
      setTimeout(() => {
        watching.disconnect();
        showReport([summary, "Pausas más largas:", formatPauses(pauses(times, tiles, frames))].join("\n"));
      }, 500);
    };
    requestAnimationFrame(step);
  }
}
