// node soak.mjs <out.json> <minutes> <chrome> [flags...]: opens many real sites in tabs, scrolls and clicks, keeps the last 10 open;
// counts crashed tabs, new GPU processes, script errors and memory
import { spawn } from "node:child_process"; import { mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const [out, minutes, exe, ...flags] = process.argv.slice(2);
const SITES = `https://www.youtube.com/watch?v=aqz-KE-bpKQ
https://www.google.com/maps/@40.7484,-73.9857,15z
https://webglsamples.org/aquarium/aquarium.html
https://threejs.org/examples/webgl_animation_keyframes.html
https://threejs.org/examples/webgl_postprocessing_unreal_bloom.html
https://threejs.org/examples/webgpu_compute_particles.html
https://web.telegram.org/a/
https://web.telegram.org/k/
https://web.whatsapp.com/
https://x.com/NASA
https://www.reddit.com/r/all/
https://www.amazon.com/
https://www.ebay.com/
https://www.aliexpress.com/
https://www.tiktok.com/explore
https://www.instagram.com/nasa/
https://www.facebook.com/nasa
https://www.linkedin.com/
https://www.twitch.tv/
https://open.spotify.com/
https://discord.com/login
https://github.com/chromium/chromium
https://www.figma.com/community
https://www.canva.com/
https://www.photopea.com/
https://excalidraw.com/
https://squoosh.app/
https://www.shadertoy.com/view/Ms2SD1
https://ar.wikipedia.org/wiki/%D9%85%D8%B5%D8%B1
https://ja.wikipedia.org/wiki/%E6%9D%B1%E4%BA%AC
https://hi.wikipedia.org/wiki/%E0%A4%AD%E0%A4%BE%E0%A4%B0%E0%A4%A4
https://he.wikipedia.org/wiki/%D7%99%D7%A8%D7%95%D7%A9%D7%9C%D7%99%D7%9D
https://zh.wikipedia.org/wiki/%E5%8C%97%E4%BA%AC%E5%B8%82
https://www.bbc.com/news
https://edition.cnn.com/
https://www.bing.com/search?q=weather
https://duckduckgo.com/?q=weather
https://accounts.google.com/signin
https://outlook.live.com/mail/
https://www.paypal.com/signin
https://www.binance.com/en
https://www.tradingview.com/chart/
https://earth.google.com/web/
https://www.openstreetmap.org/#map=12/40.7/-74.0
https://codepen.io/trending
https://stackblitz.com/edit/vitejs-vite
https://www.netflix.com/
https://www.speedtest.net/
https://webrtc.github.io/samples/src/content/peerconnection/pc1/
https://www.apple.com/
https://jsfiddle.net/
https://www.coinbase.com/`.split("\n");
const dir = mkdtempSync(join(tmpdir(), "soak-")); const t0 = Date.now(), end = t0 + minutes * 60000, sleep = ms => new Promise(r => setTimeout(r, ms));
const p = spawn(exe, [`--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0", "--window-size=1280,800", "--autoplay-policy=no-user-gesture-required", ...flags, "about:blank"], { stdio: "ignore" });
let code = null; p.on("exit", c => { code = c ?? "signal"; });
let port; for (let i = 0; i < 300 && !port; i++) { await sleep(200); const f = join(dir, "DevToolsActivePort"); if (existsSync(f)) port = readFileSync(f, "utf8").split("\n"); }
const ws = new WebSocket(`ws://127.0.0.1:${port[0]}${port[1]}`); await new Promise(r => ws.onopen = r);
let id = 0; const w = new Map(), sites = {}, bySession = {}, crashed = [], gpu = new Set(); let peak = 0;
const send = (method, params = {}, sessionId, ms = 20000) => new Promise(r => { const n = ++id; w.set(n, r); setTimeout(() => { if (w.delete(n)) r({ error: "late" }); }, ms); try { ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) })); } catch { r({ error: "closed" }); } });
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { w.get(m.id)?.(m); w.delete(m.id); return; } const s = sites[bySession[m.sessionId]];
  if (m.method === "Inspector.targetCrashed" || m.method === "Target.targetCrashed") crashed.push([bySession[m.sessionId] ?? m.params?.targetId, Math.round((Date.now() - t0) / 1000), m.params]);
  if (s && m.method === "Runtime.exceptionThrown") { const x = m.params.exceptionDetails; const t = `${x.text} ${x.exception?.description?.split("\n")[0] ?? ""}`.slice(0, 180); s.errors[t] = (s.errors[t] ?? 0) + 1; } };
const gpuPid = async () => { const r = await send("SystemInfo.getProcessInfo"); for (const q of r.result?.processInfo ?? []) if (q.type.toLowerCase() === "gpu") gpu.add(q.id); return r.result?.processInfo?.length; };
await gpuPid(); const open = []; let n = 0;
while (Date.now() < end && code === null) {
  const url = SITES[n % SITES.length], name = `${n >= SITES.length ? "2 " : ""}${url.slice(8, 60)}`; n++; const s = sites[name] = { errors: {} };
  const t = await send("Target.createTarget", { url: "about:blank" }); if (!t.result) { s.failed = t.error; await sleep(1000); continue; }
  const a = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true }), q = a.result?.sessionId; if (!q) { s.failed = "attach"; continue; } bySession[q] = name; open.push(t.result.targetId);
  await send("Runtime.enable", {}, q); await send("Page.enable", {}, q); const nav = await send("Page.navigate", { url }, q, 30000); s.nav = nav.result?.errorText ?? (nav.error ? "late" : "ok");
  await sleep(5000);
  for (const [type, x, y, dy] of [["mouseMoved", 300, 300], ["mouseWheel", 640, 400, 700], ["mouseWheel", 640, 400, 900], ["mouseWheel", 640, 400, -400]]) { await send("Input.dispatchMouseEvent", { type, x, y, ...(dy ? { deltaX: 0, deltaY: dy } : {}) }, q, 5000); await sleep(500); }
  const e = await send("Runtime.evaluate", { expression: `JSON.stringify([document.title.slice(0,60), document.body?.innerText.length, document.querySelectorAll("*").length, [...document.querySelectorAll("video")].map(v=>[v.readyState,v.currentTime>0.5,v.error?.code??0]).slice(0,3)])`, returnByValue: true }, q, 8000);
  s.page = e.result?.result?.value ?? "no answer"; await gpuPid(); if (open.length > 10) await send("Target.closeTarget", { targetId: open.shift() }, undefined, 5000);
}
const info = await send("SystemInfo.getInfo"); const res = { minutes: +((Date.now() - t0) / 60000).toFixed(1), opened: n, exit: code, crashed, gpuProcesses: gpu.size, renderer: info.result?.gpu?.auxAttributes?.glRenderer, sites };
writeFileSync(out, JSON.stringify(res, null, 1)); console.log(out.split(/[\\/]/).pop(), "opened", n, "crashed tabs", crashed.length, "gpu processes", gpu.size, "browser exit", code); p.kill("SIGKILL"); process.exit(0);
