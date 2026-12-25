// bun bgraw.mjs <chrome> [flags...]: window numbers that pages report by themselves in tabs behind the shown one; nothing is attached to them
import { spawn, spawnSync } from "node:child_process"; import { mkdtempSync } from "node:fs"; import { join } from "node:path"; import { tmpdir } from "node:os"; import { createServer } from "node:http";
const [exe, ...flags] = process.argv.slice(2), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = [];
const PAGE = `<!doctype html><title>x</title><body><a href="/middle" target=_blank style="position:absolute;left:20px;top:20px;width:200px;height:60px;background:#ccc">link</a><script>
const g=()=>[document.visibilityState,screenX,screenY,outerWidth,outerHeight,innerWidth,innerHeight].join(" "),s=(w)=>navigator.sendBeacon("/r",location.pathname+" "+w+": "+g());
s("now");setTimeout(()=>s("0.3 s"),300);setTimeout(()=>s("2 s"),2000);addEventListener("visibilitychange",()=>{s("change");setTimeout(()=>s("change + 0.5 s"),500)})</script></body>`;
const server = createServer((q, a) => { if (q.url === "/r") { let b = ""; q.on("data", (c) => (b += c)); q.on("end", () => { log.push(b); a.end(); }); return; } a.setHeader("content-type", "text/html"); a.end(PAGE); });
await new Promise((r) => server.listen(0, "127.0.0.1", r)); const origin = `http://127.0.0.1:${server.address().port}`, port = 30000 + Math.floor(Math.random() * 9000);
const p = spawn(exe, [`--user-data-dir=${mkdtempSync(join(tmpdir(), "bg-"))}`, "--no-first-run", "--no-default-browser-check", "--password-store=basic", "--use-mock-keychain", `--remote-debugging-port=${port}`, "--remote-allow-origins=*", ...(process.platform === "linux" ? ["--no-sandbox", "--test-type"] : []), ...flags, origin + "/opener"], { stdio: "ignore" });
let v; for (let i = 0; i < 60 && !v; i++) { try { v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { await sleep(500); } }
const ws = new WebSocket(v.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let id = 0; const w = new Map(); ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) w.get(m.id)?.(m); };
const send = (method, params = {}, sessionId) => new Promise((r) => { w.set(++id, r); ws.send(JSON.stringify({ id, method, params, sessionId })); });
await sleep(3500); const opener = (await send("Target.getTargets")).result.targetInfos.find((t) => t.type === "page" && t.url.endsWith("/opener"));
const behind = (await send("Target.createTarget", { url: origin + "/behind", background: true })).result.targetId; await sleep(3500);
const s = (await send("Target.attachToTarget", { targetId: opener.targetId, flatten: true })).result.sessionId;
for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: 60, y: 40, button: "middle", buttons: 4, clickCount: 1 }, s);
await sleep(3500); await send("Target.activateTarget", { targetId: behind }); await sleep(1500); await send("Target.activateTarget", { targetId: opener.targetId }); await sleep(1500);
for (const l of log) console.log(l); ws.close(); if (process.platform === "win32") spawnSync("taskkill", ["/T", "/F", "/PID", String(p.pid)]); else p.kill("SIGKILL"); process.exit(0);
