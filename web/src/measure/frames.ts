/** ?medir=fps: the frame rate along a fixed path of the camera (RNF-2). Nothing is sent. */
import type maplibregl from "maplibre-gl";
import type { Camera } from "../core/camera.js";
import { cameraAt, formatFrameRate, frameRate, SESSION_S } from "../core/frameRate.js";
import { showReport, trainsDrawn } from "./report.js";

/** From the first complete drawing with trains until the camera moves. */
const SETTLE_MS = 3000;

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
    map.on("render", count);
    const begin = performance.now();
    const step = () => {
      const second = (performance.now() - begin) / 1000;
      map.jumpTo(cameraAt(second, start));
      if (second < SESSION_S) return void requestAnimationFrame(step);
      map.off("render", count);
      map.getContainer().style.pointerEvents = "";
      const { clientWidth: width, clientHeight: height } = map.getContainer();
      showReport(formatFrameRate(frameRate(times), trains, { width, height, pixelRatio: map.getPixelRatio() }));
    };
    requestAnimationFrame(step);
  }
}
