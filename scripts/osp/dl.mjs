// dl.mjs <out.json> <chrome> <flags file|-> <seconds> [more flags]: a new profile behind a counting proxy: which of Chrome's own parts arrive, and what went through the proxy
import { spawn } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import http from "node:http"; import net from "node:net"; import { chromium } from "playwright-core";
const [, , out, exe, flags, seconds, ...more] = process.argv; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const free = () => new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const through = {}, files = []; const row = (k) => (through[k] ??= { n: 0, bytes: 0 });
const proxy = http.createServer((q, s) => {
  let u; try { u = new URL(q.url); } catch { s.writeHead(400).end(); return; }
  const r = row(`http ${u.host}`); r.n++; const f = { at: at(), host: u.host, path: u.pathname.split("/").slice(-2).join("/").slice(0, 120), method: q.method, bytes: 0 }; files.push(f);
  const headers = { ...q.headers }; delete headers["proxy-connection"];
  const up = http.request({ host: u.hostname, port: u.port || 80, path: u.pathname + u.search, method: q.method, headers }, (a) => { f.status = a.statusCode; s.writeHead(a.statusCode, a.headers); a.on("data", (d) => { r.bytes += d.length; f.bytes += d.length; }); a.pipe(s); });
  up.on("error", () => s.destroy()); s.on("close", () => up.destroy()); q.pipe(up);
});
proxy.on("connect", (q, c, head) => {
  const i = q.url.lastIndexOf(":"), r = row(`tls ${q.url.slice(0, i)}`); r.n++;
  const up = net.connect(Number(q.url.slice(i + 1)), q.url.slice(0, i), () => { c.write("HTTP/1.1 200 OK\r\n\r\n"); if (head.length) up.write(head); up.pipe(c); c.pipe(up); });
  up.on("data", (d) => { r.bytes += d.length; }); up.on("error", () => c.destroy()); c.on("error", () => up.destroy()); c.on("close", () => up.destroy());
});
proxy.on("clientError", (e, c) => c.destroy());
await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
const start = Date.now(); function at() { return Math.round((Date.now() - start) / 1000); }
const port = await free(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hm-")); const given = flags === "-" ? [] : fs.readFileSync(flags, "utf8").split("\n").filter(Boolean);
const err = fs.openSync(out.replace(".json", ".stderr"), "w");
const child = spawn(exe, [`--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--use-mock-keychain", `--remote-debugging-port=${port}`, "--enable-logging=stderr", "--vmodule=*component_updater*=1,*update_client*=2,*downloader*=2", ...given, `--proxy-server=http://127.0.0.1:${proxy.address().port}`, ...more, "about:blank"], { stdio: ["ignore", "ignore", err] });
const result = { pid: child.pid, looks: [] };
const dirs = () => { const r = []; for (const n of fs.readdirSync(dir)) { try { for (const k of fs.readdirSync(path.join(dir, n))) if (/^\d+(\.\d+)*$/.test(k)) r.push(`${n}/${k}`); } catch {} } return r; };
const save = () => fs.writeFileSync(out, JSON.stringify({ ...result, through, files }));
try {
  for (const s of [45, 90, 130, 170, 210].filter((x) => x <= Number(seconds))) {
    while (at() < s) await sleep(400);
    try { const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); const p = await b.contexts()[0].newPage(); await p.goto("chrome://components"); await p.waitForTimeout(1200); const text = await p.evaluate(() => { const all = (r) => [...r.querySelectorAll("*")].flatMap((e) => [e, ...(e.shadowRoot ? all(e.shadowRoot) : [])]); return document.body.innerText || all(document).map((e) => e.shadowRoot ? e.shadowRoot.textContent : "").join("\n"); });
      const version = s < 60 ? await p.goto("chrome://version").then(() => p.evaluate(() => navigator.userAgent)) : undefined; await p.close(); await b.close(); result.looks.push({ at: at(), text, dirs: dirs(), version }); }
    catch (e) { result.looks.push({ at: at(), error: String(e).slice(0, 300), dirs: dirs() }); }
    save();
  }
} finally { save(); child.kill(); await sleep(1500); child.kill("SIGKILL"); }
process.exit(0);
