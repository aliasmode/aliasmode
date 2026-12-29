// node pwaw.mjs <chrome.exe> [flags…]: installs a small web app over CDP and prints the shortcuts and uninstall entries that Windows then has for it
import { spawn, execFileSync } from "node:child_process"; import { tmpdir } from "node:os"; import { createServer } from "node:http"; import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs"; import { join } from "node:path"; import { deflateSync } from "node:zlib";
const [exe, ...flags] = process.argv.slice(2); const dir = mkdtempSync(join(tmpdir(), "pwa-")); const home = join(dir, "home"); mkdirSync(join(home, "Desktop"), { recursive: true });
const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; }); const crc = (b) => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4), e = Buffer.alloc(4), b = Buffer.concat([Buffer.from(t), d]); l.writeUInt32BE(d.length); e.writeUInt32BE(crc(b)); return Buffer.concat([l, b, e]); };
const png = (s) => { const h = Buffer.alloc(13); h.writeUInt32BE(s, 0); h.writeUInt32BE(s, 4); h[8] = 8; h[9] = 2; const raw = Buffer.alloc(s * (1 + 3 * s), 120); for (let y = 0; y < s; y++) raw[y * (1 + 3 * s)] = 0; return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", h), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]); };
const server = createServer((q, s) => { const u = q.url.split("?")[0]; if (u === "/i.png") { s.setHeader("content-type", "image/png"); return s.end(png(512)); }
  if (u === "/m.json") { s.setHeader("content-type", "application/manifest+json"); return s.end(JSON.stringify({ name: "Shop Test App", short_name: "Shop", start_url: "/", scope: "/", id: "/", display: "standalone", icons: [{ src: "/i.png", sizes: "512x512", type: "image/png" }] })); }
  s.setHeader("content-type", "text/html"); s.end("<!doctype html><title>Shop</title><link rel=manifest href=/m.json><p>shop"); });
await new Promise((r) => server.listen(0, "127.0.0.1", r)); const url = `http://localhost:${server.address().port}/`;
const child = spawn(exe, [`--user-data-dir=${dir}/p`, "--no-first-run", "--no-default-browser-check", "--no-sandbox", "--remote-debugging-pipe", "--password-store=basic", ...flags, "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], env: { ...process.env, HOME: home, XDG_DATA_HOME: `${home}/.local/share`, XDG_CONFIG_HOME: `${home}/.config` } });
let id = 0, buf = ""; const wait = new Map(); child.stdio[4].on("data", (d) => { buf += d; for (let i; (i = buf.indexOf("\0")) >= 0;) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (m.id) wait.get(m.id)?.(m); } });
const send = (method, params = {}, sessionId) => new Promise((r) => { const n = ++id; wait.set(n, r); child.stdio[3].write(JSON.stringify({ id: n, method, params, sessionId }) + "\0"); });
const { result: { targetId } } = await send("Target.createTarget", { url }); await new Promise((r) => setTimeout(r, 2500));
console.log("install", JSON.stringify(await send("PWA.install", { manifestId: url, installUrlOrBundleUrl: url })).slice(0, 200));
const st = await send("PWA.getOsAppState", { manifestId: url }); console.log("state", JSON.stringify(st).slice(0, 200));
const l = await Promise.race([send("PWA.launch", { manifestId: url }), new Promise((r) => setTimeout(() => r("late"), 12000))]); console.log("launch", JSON.stringify(l).slice(0, 160)); await new Promise((r) => setTimeout(r, 2500));
const ps = `$t=(Get-Date).AddMinutes(-2); $w=New-Object -ComObject WScript.Shell
Get-ChildItem ([Environment]::GetFolderPath('Desktop')),([Environment]::GetFolderPath('StartMenu')),"$env:APPDATA\\Microsoft\\Internet Explorer\\Quick Launch" -Recurse -Filter *.lnk -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -gt $t } | ForEach-Object { $s=$w.CreateShortcut($_.FullName); 'link ' + $_.FullName + ' => ' + $s.TargetPath + ' ' + $s.Arguments }
Get-ChildItem HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall -ErrorAction SilentlyContinue | ForEach-Object { $p=Get-ItemProperty $_.PSPath; if($p.DisplayName -like 'Shop*'){ 'uninstall entry ' + $p.UninstallString } }
'listed'`;
await new Promise((r) => setTimeout(r, 4000)); console.log(execFileSync("powershell", ["-NoProfile", "-Command", ps]).toString().replaceAll(dir, "<folder>"));
await send("Browser.close"); child.kill(); server.close(); process.exit(0);
