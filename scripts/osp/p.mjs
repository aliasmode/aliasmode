// node p.mjs <chrome> [flags...]: values of a page that follow the computer's system
import { spawn } from "node:child_process"; import { createServer } from "node:http"; import { mkdtempSync, readFileSync, existsSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const [exe, ...flags] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), "osp-"));
const srv = createServer((q, r) => { if (q.url === "/lang") return r.end(String(q.headers["accept-language"])); r.setHeader("content-type", "text/html"); r.setHeader("document-policy", "js-profiling"); r.end("<!doctype html><title>x</title><body></body>"); }).listen(0, "127.0.0.1"); await new Promise(r => srv.on("listening", r)); const url = `http://127.0.0.1:${srv.address().port}/`;
const p = spawn(exe, [...(process.env.SANDBOX ? [] : ["--no-sandbox"]), `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0", ...flags, url], { stdio: ["ignore", process.env.SHOWLOG ? "inherit" : "ignore", process.env.SHOWLOG ? "inherit" : "ignore"], env: process.env });
let port; for (let i = 0; i < 100 && !port; i++) { await new Promise(r => setTimeout(r, 200)); const f = join(dir, "DevToolsActivePort"); if (existsSync(f)) port = readFileSync(f, "utf8").split("\n")[0]; }
let t; for (let i = 0; i < 50 && !t; i++) { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(x => x.type === "page" && x.url === url && x.title === "x"); if (!t) await new Promise(r => setTimeout(r, 200)); }
if (!t) { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); console.error("NO PAGE", JSON.stringify(l.map(x => [x.type, x.url, x.title]))); t = l.find(x => x.type === "page"); }
await new Promise(r => setTimeout(r, 800));
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const w = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) w.get(m.id)(m); };
const send = (method, params = {}) => new Promise(r => { w.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
if (process.env.GRANT) { const g = await send("Browser.grantPermissions", { permissions: process.env.GRANT.split(","), origin: url.slice(0, -1) }); if (g.error) console.error("GRANT", JSON.stringify(g.error)); }
const probe = readFileSync(new URL(process.env.PROBE || "./probe.js", import.meta.url), "utf8");
const run = async scheme => { await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] }); const r = await send("Runtime.evaluate", { expression: probe, awaitPromise: true, returnByValue: true, userGesture: true }); return r.result.exceptionDetails ? { error: r.result.exceptionDetails.exception?.description } : r.result.result.value; };
console.log(JSON.stringify({ light: await run("light"), dark: process.env.ONCE ? null : await run("dark") }, null, 1)); p.kill("SIGKILL"); await new Promise(r => setTimeout(r, 400)); try { (await import("node:fs")).rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} process.exit(0);
