// node idx.mjs <out.json> <chrome> '<[["Domain.method",{…}],…]>' [flags…]: one visit of the playground with commands sent before the page loads
import { spawn, spawnSync } from "node:child_process"; import { mkdtempSync, writeFileSync, rmSync } from "node:fs"; import { join } from "node:path"; import { tmpdir } from "node:os";
const [out, exe, commands, ...flags] = process.argv.slice(2), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), "idx-")), port = 30000 + Math.floor(Math.random() * 9000);
const p = spawn(exe, [`--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", `--remote-debugging-port=${port}`, "--window-position=0,0", ...flags, "about:blank"], { stdio: "ignore" });
let t; for (let i = 0; i < 60 && !t; i++) { await sleep(500); try { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === "page"); } catch {} }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let id = 0; const w = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { w.get(m.id)?.(m); w.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { w.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const errors = []; for (const [method, params] of JSON.parse(commands)) { const r = await send(method, params); if (r.error) errors.push(r.error.message); }
await send("Page.navigate", { url: "https://demo.fingerprint.com/playground" });
let text = ""; for (let i = 0; i < 60; i++) { await sleep(1500); const r = await send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true }); text = r.result?.result?.value || ""; if (/raw_device_attributes/.test(text) && /visitor_id/.test(text)) break; }
const seen = await send("Runtime.evaluate", { expression: "JSON.stringify({points:navigator.maxTouchPoints,start:'ontouchstart' in window,coarse:matchMedia('(any-pointer: coarse)').matches,primary:matchMedia('(pointer: fine)').matches,cores:navigator.hardwareConcurrency,dpr:devicePixelRatio,screen:screen.width+'x'+screen.height})", returnByValue: true });
writeFileSync(out, JSON.stringify({ flags, errors, seen: seen.result?.result?.value, text }));
if (process.platform === "win32") spawnSync("taskkill", ["/T", "/F", "/PID", String(p.pid)]); else p.kill("SIGKILL"); await sleep(400); try { rmSync(dir, { recursive: true, force: true }); } catch {} process.exit(0);
