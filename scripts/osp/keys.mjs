// node keys.mjs <browser> [flags...]: what a page sees of real key presses and clicks (OS input, nothing in the browser)
import { spawn, execFileSync } from "node:child_process"; import { createServer } from "node:http"; import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join, dirname } from "node:path"; import { fileURLToPath } from "node:url";
const [exe, ...flags] = process.argv.slice(2), here = dirname(fileURLToPath(import.meta.url)), os = process.platform, log = [], sleep = ms => new Promise(r => setTimeout(r, ms));
const page = `<!doctype html><title>keys</title><style>body{margin:0;font:20px sans-serif}textarea{display:block;width:400px;height:120px;margin:20px}a{display:inline-block;margin:20px;padding:20px;background:#cde}</style>
<textarea id=t>some words to copy</textarea><a id=a href="/other">link</a><script>
const K=["keydown","keypress","keyup"],M=["mousedown","mouseup","click","auxclick","contextmenu","wheel"],O=["copy","paste","beforeinput"];
const send=o=>{const x=new XMLHttpRequest;x.open("POST","/e",false);x.send(JSON.stringify(o))};
const mods=e=>["ctrlKey","metaKey","shiftKey","altKey"].filter(k=>e[k]).map(k=>k[0]).join("")+"|"+["Control","Meta","Shift","Accel"].filter(k=>e.getModifierState(k)).map(k=>k[0]).join("");
for(const n of K)addEventListener(n,e=>send([n,e.key,e.code,e.keyCode,e.charCode,e.location,mods(e),e.repeat?"repeat":""]),true);
for(const n of M)addEventListener(n,e=>{send([n,e.button,e.buttons,mods(e)]);if(n=="contextmenu")e.preventDefault()},true);
for(const n of O)addEventListener(n,e=>send([n,e.inputType||""]),true);
t.focus();t.select();document.title="keys "+[t,a].map(e=>{const r=e.getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]}).join(",");
send(["frame",outerWidth-innerWidth,outerHeight-innerHeight,screenX,screenY,"syn",[new KeyboardEvent("x",{metaKey:true}).getModifierState("Accel"),new KeyboardEvent("x",{ctrlKey:true}).getModifierState("Accel"),new KeyboardEvent("x",{metaKey:true}).metaKey]]);
</script>`;
let frame; const srv = createServer((q, r) => { let b = ""; q.on("data", d => b += d); q.on("end", () => { if (q.url === "/e") { const v = JSON.parse(b); if (v[0] === "frame") frame = v; log.push(v); return r.end("ok"); } r.setHeader("content-type", "text/html"); r.end(q.url === "/" ? page : "<title>other</title>"); }); }).listen(0, "127.0.0.1"); await new Promise(r => srv.on("listening", r));
const url = `http://127.0.0.1:${srv.address().port}/`, dir = mkdtempSync(join(tmpdir(), "keys-"));
const p = spawn(exe, ["--no-sandbox", `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--window-size=900,700", "--window-position=60,40", ...flags, url], { stdio: "ignore", env: process.env });
const tool = (...a) => { try { return String(os === "win32" ? execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(here, "input/win-input.ps1"), ...a]) : os === "darwin" ? execFileSync("osascript", ["-l", "JavaScript", join(here, "input/mac-input.js"), ...a]) : execFileSync("bash", [join(here, "input/linux.sh"), ...a])).trim(); } catch (e) { log.push(["tool", a[0], String(e.stderr || e).slice(0, 200)]); return ""; } };
for (let i = 0; i < 100 && !frame; i++) await sleep(200);
await sleep(1500); log.push(["window", tool("activate")]); await sleep(700);
const at = (x, y) => [frame[3] + (os === "win32" ? 8 : 0) + x, frame[4] + frame[2] - (os === "win32" ? 8 : 0) + y].map(String);
const T = { darwin: { z: 6, one: 18, slash: 44, a: 0, enter: 36, left: 123 }, win32: { z: "z", one: "1", slash: "slash", a: "a", enter: "Return", left: "Left" }, linux: { z: "z", one: "1", slash: "slash", a: "a", enter: "Return", left: "Left" } }[os];
const mac = os === "darwin", accel = { darwin: "cmd", win32: "lctrl", linux: "ctrl" }[os], shift = { darwin: "shift", win32: "lshift", linux: "shift" }[os], alt = { darwin: "alt", win32: "lalt", linux: "alt" }[os], press = c => mac ? ["seq", c] : ["key", c];
const steps = [["textarea", "click", ...at(220, 80)], ["a", ...press(`${T.a}`)], ["accel+a", ...press(`${accel}+${T.a}`)], ["accel+c", "key", "ctrl+c"], ["accel+v", "key", "ctrl+v"], ...["z", "one"].map(k => [`accel+shift+${k}`, ...press(`${accel}+${shift}+${T[k]}`)]), ["accel+alt+a", ...press(`${accel}+${alt}+${T.a}`)], ["accel+left", ...press(`${accel}+${T.left}`)], ["accel+enter", ...press(`${accel}+${T.enter}`)],
  ...(mac ? [["caps, accel+a", "seq", "caps+cmd+0"], ["caps, accel+shift+z", "seq", "caps+cmd+shift+6"], ["right accel+a", "seq", "rcmd+0"], ["control+a", "seq", "control+0"], ["control+shift+z", "seq", "control+shift+6"]] : [["caps on", "key", os === "linux" ? "Caps_Lock" : "caps"], ["caps, accel+a", ...press(`${accel}+a`)], ["caps, accel+shift+z", ...press(`${accel}+${shift}+z`)], ["caps off", "key", os === "linux" ? "Caps_Lock" : "caps"], ["right accel+a", "key", os === "linux" ? "Control_R+a" : "rctrl+a"]]),
  ["accel+click link", "accelclick", ...at(50, 200)], ...["slash"].map(k => [`accel+shift+${k}`, ...press(`${accel}+${shift}+${T[k]}`)])];
for (const [name, ...a] of steps) { log.push(["--", name]); tool(...a); await sleep(os === "darwin" ? 1200 : 500); }
for (const l of log) console.log(JSON.stringify(l)); p.kill(); srv.close(); process.exit(0);
