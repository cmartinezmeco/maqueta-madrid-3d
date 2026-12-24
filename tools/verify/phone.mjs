/**
 * Opens the web in headless Chrome with the size of a phone, waits for the
 * first complete drawing, with its trains, and saves a screenshot. Fails if the model is not
 * drawn in time or the page logs an error. No dependencies: Chrome is driven
 * through its DevTools protocol.
 *
 * Usage: node tools/verify/phone.mjs [output.png] [url]
 * Without a url it starts the development server of web/ and stops it at the end.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUTPUT = resolve(process.argv[2] ?? join(ROOT, "data/verify/phone.png"));
const PORT = 5199;
const SCREEN = { width: 360, height: 806, deviceScaleFactor: 2, mobile: true };
const DRAW_LIMIT_MS = 60_000; // without a GPU the first drawing takes several seconds
const CHROME = process.env.CHROME ?? "google-chrome";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(check, limitMs, what) {
  const end = Date.now() + limitMs;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await sleep(200);
  }
  throw new Error(`${what} took more than ${limitMs / 1000} s`);
}

const profile = mkdtempSync(join(tmpdir(), "maqueta-chrome-"));
const children = [];
let socket;
try {
  let url = process.argv[3];
  if (!url) {
    // Recorded trains, so that the check does not depend on Renfe nor on the network.
    url = `http://localhost:${PORT}/?simular=dia`;
    children.push(spawn("node_modules/.bin/vite", ["--port", String(PORT), "--strictPort"], { cwd: join(ROOT, "web"), stdio: "ignore" }));
    await until(() => fetch(url).then((r) => r.ok, () => false), 20_000, "the development server");
  }
  children.push(
    spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run",
      "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "about:blank"], { stdio: "ignore" }),
  );
  const portFile = join(profile, "DevToolsActivePort");
  await until(() => existsSync(portFile) && readFileSync(portFile, "utf8").includes("\n"), 20_000, "Chrome");
  const debugPort = readFileSync(portFile, "utf8").split("\n")[0];
  const pages = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  socket = new WebSocket(pages.find((page) => page.type === "page").webSocketDebuggerUrl);
  await new Promise((done, fail) => ((socket.onopen = done), (socket.onerror = fail)));

  const errors = [];
  const waiting = new Map();
  let lastId = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) return waiting.get(message.id)?.(message);
    if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description ?? "exception");
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      errors.push(message.params.args.map((arg) => arg.value ?? arg.description).join(" "));
    }
  };
  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      const id = ++lastId;
      waiting.set(id, (message) => (message.error ? fail(new Error(message.error.message)) : done(message.result)));
      socket.send(JSON.stringify({ id, method, params }));
    });

  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", SCREEN);
  const start = Date.now();
  await send("Page.navigate", { url });
  const ready = async () =>
    (await send("Runtime.evaluate", { expression: "document.documentElement.dataset.ready === '1' && Number(document.documentElement.dataset.trains) > 0" })).result.value;
  let problem;
  await until(ready, DRAW_LIMIT_MS, "the first drawing").catch((error) => (problem = error));
  const seconds = ((Date.now() - start) / 1000).toFixed(1);
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  mkdirSync(dirname(OUTPUT), { recursive: true });
  writeFileSync(OUTPUT, Buffer.from(data, "base64"));
  if (problem) throw problem;
  if (errors.length) throw new Error(`the page logged errors:\n${errors.join("\n")}`);
  console.log(`Phone view drawn in ${seconds} s, screenshot in ${OUTPUT.replace(`${ROOT}/`, "")}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  socket?.close();
  for (const child of children) {
    const closed = new Promise((done) => child.once("exit", done));
    if (child.exitCode === null && child.kill()) await Promise.race([closed, sleep(5_000)]);
  }
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
