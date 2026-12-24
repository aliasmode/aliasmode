// node mouse.mjs <browser> [flags...]: places and wheel steps a page sees of real mouse input (OS input, nothing in the browser)
import { spawn, execFileSync } from "node:child_process"; import { createServer } from "node:http"; import { mkdtempSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join, dirname } from "node:path"; import { fileURLToPath } from "node:url";
const [exe, ...flags] = process.argv.slice(2), here = dirname(fileURLToPath(import.meta.url)), os = process.platform, log = [], sleep = ms => new Promise(r => setTimeout(r, ms));
const page = `<!doctype html><title>mouse</title><style>body{margin:0;height:9000px;width:4000px}</style><script>
const Q=[],send=o=>Q.push(o),flush=()=>{if(Q.length)navigator.sendBeacon("/e",JSON.stringify(Q.splice(0)))};setInterval(flush,60);addEventListener("pagehide",flush);
const P=e=>[e.clientX,e.clientY,e.screenX,e.screenY,e.movementX,e.movementY];
for(const n of ["pointermove","mousemove","pointerrawupdate","pointerdown","mousedown","click"])addEventListener(n,e=>send([n,...P(e),...(e.getCoalescedEvents?[e.getCoalescedEvents().length]:[])]),true);
addEventListener("wheel",e=>send(["wheel",{mode:e.deltaMode,dx:e.deltaX,dy:e.deltaY,wx:e.wheelDeltaX,wy:e.wheelDeltaY,w:e.wheelDelta,at:[e.clientX,e.clientY,e.screenX,e.screenY],mod:["ctrlKey","metaKey","shiftKey","altKey"].filter(k=>e[k]).join()}]),{capture:true,passive:true});
let last=0;addEventListener("scrollend",()=>send(["scrolled",scrollX,scrollY]));
send(["frame",outerWidth-innerWidth,outerHeight-innerHeight,screenX,screenY,devicePixelRatio,self.mozInnerScreenX===undefined?null:[mozInnerScreenX,mozInnerScreenY],navigator.userAgent]);
</script>`;
let frame; const srv = createServer((q, r) => { let b = ""; q.on("data", d => b += d); q.on("end", () => { if (q.url === "/e") { for (const v of JSON.parse(b)) { if (v[0] === "frame") frame = v; log.push(v); } return r.end("ok"); } r.setHeader("content-type", "text/html"); r.end(q.url === "/" ? page : ""); }); });
await new Promise(r => srv.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${srv.address().port}/`, dir = mkdtempSync(join(tmpdir(), "mouse-")), ff = /firefox|aliasmode/i.test(exe) && !/chrom/i.test(exe);
if (ff) writeFileSync(join(dir, "user.js"), Object.entries({ "browser.aboutwelcome.enabled": false, "browser.startup.homepage_override.mstone": "ignore", "datareporting.policy.dataSubmissionEnabled": false, "browser.shell.checkDefaultBrowser": false, "termsofuse.bypassNotification": true, "browser.preonboarding.enabled": false }).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("\n"));
const p = spawn(exe, ff ? ["-no-remote", "-profile", dir, "--width", "900", "--height", "700", ...flags, url] : ["--no-sandbox", `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--use-mock-keychain", "--password-store=basic", "--window-size=900,700", "--window-position=60,40", ...flags, url], { stdio: "ignore", env: { ...process.env, GOOGLE_API_KEY: "no", GOOGLE_DEFAULT_CLIENT_ID: "no", GOOGLE_DEFAULT_CLIENT_SECRET: "no" } });
const tool = (...a) => { a = a.map(String); try { return String(os === "win32" ? execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(here, "input/win-input.ps1"), ...a]) : os === "darwin" ? execFileSync("osascript", ["-l", "JavaScript", join(here, "input/mac-input.js"), ...a]) : execFileSync("bash", [join(here, "input/linux.sh"), ...a])).trim(); } catch (e) { return "error " + String(e.stderr || e).slice(0, 300); } };
for (let i = 0; i < 100 && !frame; i++) await sleep(200);
await sleep(1500); log.push(["window", tool("activate")]); await sleep(700);
if (!frame) { console.log("no page"); p.kill(); process.exit(1); }
const at = (x, y) => ff ? [frame[6][0] + x, frame[6][1] + y] : [frame[3] + (os === "win32" ? 8 : 0) + x, frame[4] + frame[2] - (os === "win32" ? 8 : 0) + y];
const steps = [["moves", "moves", ...at(200, 200), ...at(210.25, 205.5), ...at(220.6, 211.1), ...at(300.37, 240.9)], ["click", "click", ...at(301.3, 241.7)],
  ["wheel down", "wheel", "line", -1], ["wheel down 3", "wheel", "line", -3], ["wheel up", "wheel", "line", 1],
  ...(os === "darwin" ? [["wheel down, shift", "wheel", "line", -1, "shift"], ["wheel down, control", "wheel", "line", -1, "control"], ["wheel down, cmd", "wheel", "line", -1, "cmd"], ["pixels down", "wheel", "px", -7], ["pixels up", "wheel", "px", 30]] : [])];
for (const [name, ...a] of steps) { log.push(["--", name]); const r = tool(...a); if (r) log.push(["tool", r]); await sleep(700); }
for (const l of log) console.log(JSON.stringify(l)); p.kill(); srv.close(); process.exit(0);
