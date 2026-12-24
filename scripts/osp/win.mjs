// node win.mjs <chrome> [flags]: the numbers of a page's window in every state, at three scales
import { spawn } from "node:child_process"; import { createServer } from "node:http"; import { mkdtempSync, readFileSync, existsSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const [exe, ...flags] = process.argv.slice(2), out = {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const srv = createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end("<!doctype html><title>x</title><body style='height:3000px'></body>"); }).listen(0, "127.0.0.1"); await new Promise((r) => srv.on("listening", r)); const url = `http://127.0.0.1:${srv.address().port}/`;
const V = "[outerWidth,outerHeight,innerWidth,innerHeight,screenX,screenY,screen.width,screen.height,screen.availWidth,screen.availHeight,screen.availLeft,screen.availTop,devicePixelRatio]";
const link = async (target) => { const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; }); let id = 0; const w = new Map(); ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) w.get(m.id)(m); };
  return { send: (method, params = {}) => new Promise((r) => { w.set(++id, r); ws.send(JSON.stringify({ id, method, params })); }), close: () => ws.close() }; };
for (const scale of (process.env.SCALES || "1,1.25,1.5").split(",")) {
  const dir = mkdtempSync(join(tmpdir(), "winf-")), p = spawn(exe, [...(process.platform === "linux" ? ["--no-sandbox"] : []), `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0", `--force-device-scale-factor=${scale}`, ...flags, url], { stdio: "ignore", env: process.env });
  let port; for (let i = 0; i < 150 && !port; i++) { await sleep(200); const f = join(dir, "DevToolsActivePort"); if (existsSync(f)) port = readFileSync(f, "utf8").split("\n")[0]; }
  const list = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((x) => x.type === "page");
  let t; for (let i = 0; i < 50 && !t; i++) { t = (await list()).find((x) => x.url === url); if (!t) await sleep(200); }
  await sleep(1500); const c = await link(t), r = {}, ev = async (x, l = c) => { const a = await l.send("Runtime.evaluate", { expression: x, returnByValue: true, userGesture: true, awaitPromise: true }); return a.result?.result?.value ?? JSON.stringify(a.result ?? a.error).slice(0, 200); };
  const id = (await c.send("Browser.getWindowForTarget")).result?.windowId, bounds = async (b) => { await c.send("Browser.setWindowBounds", { windowId: id, bounds: b }); await sleep(900); return (await c.send("Browser.getWindowBounds", { windowId: id })).result?.bounds; };
  r.first = await ev(V);
  const one = async (n, b) => { const got = await bounds(b); r[n] = { page: await ev(V), cdp: got && [got.left, got.top, got.width, got.height, got.windowState].join() }; };
  await one("normal", { windowState: "normal" }); await one("placed", { left: 60, top: 40, width: 900, height: 620 });
  r.moveTo = await ev(`(async()=>{moveTo(30,20);await new Promise(r=>setTimeout(r,700));return ${V}})()`); r.resizeTo = await ev(`(async()=>{resizeTo(800,600);await new Promise(r=>setTimeout(r,700));return ${V}})()`);
  await one("maximized", { windowState: "maximized" }); await one("normal2", { windowState: "normal" }); await one("fullscreen", { windowState: "fullscreen" }); await one("normal3", { windowState: "normal" });
  // the place of a real pointer event: screenX - clientX is where the page's content starts
  await ev(`void addEventListener("mousemove", (e) => { self.mv = [e.screenX - e.clientX, e.screenY - e.clientY] })`); await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 100, y: 100 }); await sleep(200); r.content = await ev("self.mv");
  for (const [n, f] of [["popup", "width=500,height=400,left=120,top=90"], ["popupPlain", "popup"], ["popupBig", "width=5000,height=5000,left=0,top=0"], ["popupLow", "width=300,height=200,left=5000,top=5000"], ["popupOuter", "outerWidth=520,outerHeight=480,screenX=70,screenY=60"]]) {
    await ev(`void (self.p = open("${url}?${n}", "${n}", "${f}"))`); let q; for (let i = 0; i < 30 && !q; i++) { await sleep(200); q = (await list()).find((x) => x.url.endsWith(`?${n}`)); }
    if (!q) { r[n] = "none"; continue; } await sleep(700); const l = await link(q); r[n] = { page: await ev(V, l) };
    if (n === "popup") { r[n].moved = await ev(`(async()=>{moveTo(200,150);await new Promise(r=>setTimeout(r,600));return ${V}})()`, l); r[n].sized = await ev(`(async()=>{resizeTo(600,500);await new Promise(r=>setTimeout(r,600));return ${V}})()`, l); r[n].by = await ev(`(async()=>{resizeBy(50,30);moveBy(10,10);await new Promise(r=>setTimeout(r,600));return ${V}})()`, l); }
    await ev("void close()", l); await sleep(300);
  }
  out[scale] = r; c.close(); p.kill("SIGKILL"); await sleep(500);
}
console.log(JSON.stringify(out)); process.exit(0);
