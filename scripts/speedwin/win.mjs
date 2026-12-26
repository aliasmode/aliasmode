// node win.mjs <rounds> <name>=<program>[|flag…] …: start time (first page loaded) and private memory (MB) of a whole browser with three tabs on Windows, in a used profile
import { spawn, spawnSync } from "node:child_process"; import { createServer } from "node:http"; import { mkdtempSync, rmSync } from "node:fs"; import { tmpdir } from "node:os"; import { join, basename } from "node:path";
const [rounds, ...defs] = process.argv.slice(2); let hit;
const w = "The quick brown fox jumps over the lazy dog. ".repeat(40);
const srv = createServer((q, r) => { if (q.url.startsWith("/x")) { hit?.(); return r.end("ok"); } r.setHeader("content-type", "text/html");
  r.end(`<!doctype html><title>x</title><style>p{font-family:Arial,Helvetica,sans-serif}h1{font-family:Georgia,serif}</style><canvas id=c width=400 height=200></canvas>${`<h1>Title</h1><p>${w}</p>`.repeat(30)}<script>const x=c.getContext('2d');x.font='20px Arial';x.fillText('Hello',10,50);const g=document.createElement('canvas').getContext('webgl');g&&g.clear(16384);addEventListener('load',()=>requestAnimationFrame(()=>fetch('/x')))</script>`); }).listen(0, "127.0.0.1"); await new Promise(r => srv.on("listening", r));
const u = `http://127.0.0.1:${srv.address().port}/`;
const E = defs.map(d => { const i = d.indexOf("="); const [exe, ...flags] = d.slice(i + 1).split("|"); return { name: d.slice(0, i), exe, flags, dir: mkdtempSync(join(tmpdir(), "speed-")), s: [], m: [], k: {} }; });
const mem = dir => { const id = basename(dir); const out = spawnSync("powershell", ["-NoProfile", "-Command", `$p=@{}; Get-CimInstance Win32_PerfRawData_PerfProc_Process | ForEach-Object { $p[[int]$_.IDProcess]=$_.WorkingSetPrivate }; Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${id}*' -and $_.Name -eq 'chrome.exe' } | ForEach-Object { $t='browser'; if ($_.CommandLine -match '--type=([a-z-]+)') { $t=$Matches[1] }; "$t $($p[[int]$_.ProcessId])" }`], { encoding: "utf8" }).stdout;
  const k = {}; let sum = 0; for (const l of out.split(/\r?\n/)) { const [t, v] = l.split(" "); if (!v) continue; k[t] = (k[t] ?? 0) + v / 1048576; sum += v / 1048576; } return [sum, k]; };
const flagsOf = e => [`--user-data-dir=${e.dir}`, "--no-first-run", "--no-default-browser-check", "--window-size=1200,900", ...e.flags];
const stop = async p => { spawnSync("taskkill", ["/PID", String(p.pid)]); await Promise.race([new Promise(r => p.on("exit", r)), new Promise(r => setTimeout(r, 2500))]); spawnSync("taskkill", ["/F", "/T", "/PID", String(p.pid)]); await new Promise(r => setTimeout(r, 700)); };
async function start(e, keep) { const t0 = performance.now(); const done = new Promise(r => { hit = () => r(performance.now() - t0); }); const p = spawn(e.exe, [...flagsOf(e), u + "a"], { stdio: "ignore" }); const t = await Promise.race([done, new Promise(r => setTimeout(() => r(99999), 25000))]); hit = null; if (keep) e.s.push(t); await new Promise(r => setTimeout(r, 1200)); await stop(p); }
async function memory(e) { const p = spawn(e.exe, [...flagsOf(e), u + "a", u + "b", u + "c"], { stdio: "ignore" }); await new Promise(r => setTimeout(r, 12000)); const [s, k] = mem(e.dir); e.m.push(s); for (const x in k) (e.k[x] ??= []).push(k[x]); await stop(p); }
const med = a => [...a].sort((x, y) => x - y)[a.length >> 1] ?? 0;
for (const e of E) await start(e, false);
for (let i = 0; i < +rounds; i++) for (const e of E) await start(e, true);
for (let i = 0; i < Math.max(2, rounds >> 1); i++) for (const e of E) await memory(e);
for (const e of E) console.log("RESULT", e.name.padEnd(30), "start", med(e.s).toFixed(0).padStart(5), "ms   memory", med(e.m).toFixed(0).padStart(5), "MB  ", Object.entries(e.k).map(([k, v]) => `${k} ${med(v).toFixed(0)}`).join("  "), "  starts:", e.s.map(x => x.toFixed(0)).join(" "), "  memory:", e.m.map(x => x.toFixed(0)).join(" "));
process.exit(0);
