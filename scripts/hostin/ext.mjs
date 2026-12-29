// node ext.mjs <chrome> [flags…]: a page and an extension (../xlab/cr) in a new profile, loaded over the debugging pipe
import { spawn } from "node:child_process"; import { mkdtempSync, rmSync } from "node:fs"; import http from "node:http"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { fileURLToPath } from "node:url";
const [chrome, ...flags] = process.argv.slice(2), dir = mkdtempSync(join(tmpdir(), "osp-")); let child;
const end = (c) => { child.kill("SIGKILL"); s.close(); setTimeout(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch {} process.exit(c); }, 500); };
const s = http.createServer((q, r) => { if (q.url === "/r") { let b = ""; q.on("data", (d) => b += d); q.on("end", () => { r.setHeader("Access-Control-Allow-Origin", "*"); r.end(); console.log(b); setTimeout(() => end(0), 200); }); return; } r.setHeader("content-type", "text/html"); r.end("<!doctype html><title>x</title>x"); });
s.listen(0, "127.0.0.1", () => {
  child = spawn(chrome, [`--user-data-dir=${dir}`, "--no-first-run", "--window-size=1200,800", "--remote-debugging-pipe", "--enable-unsafe-extension-debugging", ...flags, "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  let id = 0; const wait = new Map(); let buf = ""; const send = (method, params) => new Promise((r) => { wait.set(++id, r); child.stdio[3].write(JSON.stringify({ id, method, params }) + "\0"); });
  child.stdio[4].on("data", (d) => { buf += d; const p = buf.split("\0"); buf = p.pop(); for (const x of p) { const m = JSON.parse(x); if (m.id) wait.get(m.id)(m); } });
  (async () => { const l = await send("Extensions.loadUnpacked", { path: fileURLToPath(new URL("./cr", import.meta.url)) }); console.error(JSON.stringify(l).slice(0, 200)); await send("Target.createTarget", { url: `http://127.0.0.1:${s.address().port}/` }); })();
  setTimeout(() => { console.error("no answer"); end(1); }, 60000); });
