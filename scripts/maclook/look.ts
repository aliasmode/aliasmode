// bun scripts/maclook/look.ts <chromium executable> [stock executable]: values of a page on a Mac with hidden and with fixed scroll bars
import { spawn } from "node:child_process"; import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const [ours, stock] = process.argv.slice(2) as string[]; const PORT = 23779; const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const page = `<!doctype html><title>look</title><style>.l{color-scheme:light}.d{color-scheme:dark}.s{overflow:scroll;width:100px;height:100px}</style><body style="height:9000px">
<div id=a class=s></div><div id=t class=s style="scrollbar-width:thin"></div>
<select id=ll class=l multiple size=4><option selected>a<option>b</select><select id=ld class=d multiple size=4><option selected>a<option>b</select><script>(async()=>{
const w=e=>e.offsetWidth-e.clientWidth, $=i=>document.getElementById(i), r={};
r.page=innerWidth-document.documentElement.clientWidth;r.auto=w($("a"));r.thin=w($("t"));
for(const c of ["l","d"]){const e=document.createElement("i");e.className=c;document.body.append(e);for(const k of ["SelectedItem","SelectedItemText","Highlight","HighlightText","AccentColor","ButtonFace","Mark","ActiveText"]){e.style.color=k;r[c+"."+k]=getComputedStyle(e).color}
 const s=$("l"+c),o=s.options[0],q=()=>getComputedStyle(o).backgroundColor+" "+getComputedStyle(o).color;r[c+".inactive"]=q();s.focus();r[c+".active"]=q();s.blur()}
r.image="image" in Notification.prototype;
const ch=new MessageChannel();let n=0,on=true;ch.port1.onmessage=()=>{if(on){n++;ch.port2.postMessage(0)}};ch.port2.postMessage(0);const t0=performance.now();const b=await navigator.getBattery();on=false;r.battery=[n,+(performance.now()-t0).toFixed(2),b.charging,b.level];
try{r.platformKey=await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();r.caps=JSON.stringify(await PublicKeyCredential.getClientCapabilities())}catch(e){r.platformKey=String(e)}
r.ld=[];const s0=performance.now();let last;while(performance.now()-s0<24000){let v;try{v=await LanguageDetector.availability()}catch(e){v=String(e)}if(v!==last){r.ld.push([Math.round(performance.now()-s0),v]);last=v}await new Promise(d=>setTimeout(d,100))}
await fetch("/r?who="+encodeURIComponent(new URLSearchParams(location.search).get("who")),{method:"POST",body:JSON.stringify(r)})})()</script>`;
const got: any = {};
Bun.serve({ port: PORT, hostname: "127.0.0.1", async fetch(q) { const u = new URL(q.url); if (u.pathname === "/r") { got[u.searchParams.get("who")!] = await q.json(); return new Response("ok"); } return u.pathname === "/" ? new Response(page, { headers: { "content-type": "text/html" } }) : new Response("", { status: 404 }); } });
const NOFLAG: string[] = []; const OFF = ["--disable-features=OverlayScrollbar"];
const runs: [string, string, string[], string][] = [];
for (const style of ["WhenScrolling", "Always"]) {
  if (stock) { runs.push([`stock ${style}`, stock, NOFLAG, style]); if (style === "WhenScrolling") runs.push([`stock ${style} off`, stock, OFF, style]); }
  for (const os of ["windows", "macos"]) { runs.push([`ours ${os} ${style}`, ours, [`--fingerprint=7919`, `--fingerprint-platform=${os}`], style]); if (style === "WhenScrolling") runs.push([`ours ${os} ${style} off`, ours, [`--fingerprint=7919`, `--fingerprint-platform=${os}`, ...OFF], style]); }
}
for (const style of ["WhenScrolling", "Always"]) {
  spawn("defaults", ["write", "-g", "AppleShowScrollBars", "-string", style], { stdio: "inherit" }); await sleep(1500);
  const list = runs.filter((r) => r[3] === style); const ps = [];
  for (const [who, exe, flags] of list) { const dir = mkdtempSync(join(tmpdir(), "look-")); ps.push(spawn(exe, [`--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--use-mock-keychain", ...flags, `http://127.0.0.1:${PORT}/?who=${encodeURIComponent(who)}`], { stdio: "ignore" })); await sleep(2500); }
  for (let i = 0; i < 300 && list.some(([who]) => !got[who]); i++) await sleep(200);
  for (const p of ps) p.kill("SIGKILL"); await sleep(500);
}
const keys = [...new Set(Object.values<any>(got).flatMap((g) => Object.keys(g)))];
console.log("LOOK runs", JSON.stringify(Object.keys(got)), "missing", JSON.stringify(runs.map((r) => r[0]).filter((w) => !got[w])));
for (const k of keys) { const by = new Map<string, string[]>(); for (const [w, g] of Object.entries<any>(got)) { const v = JSON.stringify(g[k]); by.set(v, [...(by.get(v) ?? []), w]); } for (const [v, ws] of by) console.log("LOOK", k, "=", v, "|", by.size === 1 ? "all" : ws.join("; ")); }
process.exit(0);
