// Runs as a program of its own (Bun's http server knows no CONNECT); connect() starts it. The page server (direct) and the proxy of the browser. The proxy answers for *.example.com by itself and tunnels everything else. It keeps the names that it was asked for.
import http from "node:http"; import net from "node:net"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url"; import { spawn } from "node:child_process";
const HERE = path.dirname(fileURLToPath(import.meta.url)), file = (n) => fs.readFileSync(path.join(HERE, n));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const WAV = (() => { const n = 8000, b = Buffer.alloc(44 + n * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(3000 * Math.sin(i / 5)), 44 + i * 2); return b; })();
const KINDS = { png: ["image/png", PNG], css: ["text/css", "@import url(http://css2.example.com/b.css); body{background-image:url(http://cssbg.example.com/a.png)}"], js: ["text/javascript", "1"], html: ["text/html", '<!doctype html><title>x</title><img src="http://sub.example.com/a.png">sub'], wav: ["audio/wav", WAV], webm: ["video/webm", file("a.webm")], ts: ["video/mp2t", file("s.ts")], m3u8: ["application/vnd.apple.mpegurl", "#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nhttp://hlsseg.example.com/s.ts\n#EXT-X-ENDLIST\n"], vtt: ["text/vtt", "WEBVTT\n\n00:00.000 --> 00:01.000\nx\n"] };
async function serve() {
  const proxied = {}, answers = new Map(), note = (k) => { proxied[k] = (proxied[k] ?? 0) + 1; };
  const pages = http.createServer((q, s) => {
    const u = new URL(q.url, "http://localhost");
    if (u.pathname === "/r") { let t = ""; q.on("data", (d) => (t += d)).on("end", () => { answers.set(u.search.slice(1), t || "null"); s.writeHead(204).end(); }); return; }
    if (u.pathname === "/got" || u.pathname === "/proxied") { s.writeHead(200, { "content-type": "application/json" }); s.end(u.pathname === "/got" ? answers.get(u.search.slice(1)) ?? "" : JSON.stringify(proxied)); return; }
    const [type, body] = u.pathname === "/acts.js" ? ["text/javascript", file("acts.js")] : u.pathname === "/sw.js" ? ["text/javascript", "self.addEventListener('fetch', () => {});"] : ["text/html", `<!doctype html><meta charset=utf-8><title>t</title><body style="min-height:900px">page<script src="/acts.js"></script><script>addEventListener("click", async () => { document.documentElement.dataset.go = 1; const n = location.search.slice(1); let r; try { r = await ACTS[n](); } catch (e) { r = [e.name, String(e.message).slice(0, 80)]; } fetch("/r?" + n, { method: "POST", body: JSON.stringify(r ?? null) }); }, { once: true });</script>`];
    s.writeHead(200, { "content-type": type }); s.end(body);
  });
  const proxy = http.createServer((q, s) => {
    let u; try { u = new URL(q.url); } catch { s.writeHead(400).end(); return; }
    note(u.host);
    if (!u.hostname.endsWith(".example.com")) { const headers = { ...q.headers }; delete headers["proxy-connection"]; const up = http.request({ host: u.hostname, port: u.port || 80, path: u.pathname + u.search, method: q.method, headers }, (a) => { s.writeHead(a.statusCode, a.headers); a.pipe(s); }); up.on("error", () => s.destroy()); q.pipe(up); return; }
    const end = u.pathname.split(".").pop(), kind = KINDS[end], more = { "access-control-allow-origin": "*", "cache-control": "no-store" };
    if (kind) { s.writeHead(200, { ...more, "content-type": kind[0], "content-length": Buffer.byteLength(kind[1]) }); s.end(kind[1]); }
    else if (/^(exe|dmg|zip|pdf|docm|url|webloc)$/.test(end)) { const b = Buffer.alloc(70000); b.write(end === "exe" ? "MZ" : end === "pdf" ? "%PDF-1.4\n" : "PK"); s.writeHead(200, { ...more, "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${u.pathname.slice(1)}"`, "content-length": b.length }); s.end(b); }
    else { s.writeHead(404, more); s.end(); }
  });
  proxy.on("connect", (q, c, head) => {
    const i = q.url.lastIndexOf(":"), host = q.url.slice(0, i); note(`tls ${q.url}`); c.on("error", () => 0);
    if (host.endsWith("example.com") || !host.includes(".") || /aliasx/.test(host)) { c.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"); return; }
    const up = net.connect(Number(q.url.slice(i + 1)), host, () => { c.write("HTTP/1.1 200 OK\r\n\r\n"); if (head.length) up.write(head); up.pipe(c); c.pipe(up); });
    up.on("error", () => c.destroy()); c.on("error", () => up.destroy()); c.on("close", () => up.destroy());
  });
  proxy.on("clientError", (e, c) => c.destroy());
  const open = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(s.address().port)));
  console.log(JSON.stringify({ page: await open(pages), proxy: await open(proxy) }));
}
if (process.argv[1]?.endsWith("serve.mjs")) await serve();
export async function connect() {
  const child = spawn(process.env.NODE ?? "node", [fileURLToPath(import.meta.url)], { stdio: ["ignore", "pipe", "inherit"] });
  const at = JSON.parse(await new Promise((r) => child.stdout.once("data", (d) => r(String(d))))), ask = (p) => fetch(`http://localhost:${at.page}${p}`).then((r) => r.text()).catch(() => "");
  return { ...at, proxied: async () => JSON.parse((await ask("/proxied")) || "{}"), stop: () => child.kill(), result: async (n, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { const t = await ask(`/got?${n}`); if (t) return JSON.parse(t); } return "TIME"; } };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Runs the functions one after the other, each in a page of its own right after a click. */
export async function walk(srv, newPage, save, names, shot) {
  const all = fs.readFileSync(path.join(HERE, "acts.js"), "utf8"), list = names ?? [...all.slice(all.indexOf("const ACTS")).matchAll(/(?:^  |, )(\w+): (?:async \(|shareOf)/gm)].map((m) => m[1]), steps = {}, start = Date.now();
  for (const n of list) {
    const at = new Date().toISOString().slice(11, 19); let page;
    try { page = await newPage(); await page.goto(`http://localhost:${srv.page}/?${n}`); for (let i = 0; i < 6; i++) { await page.mouse.click(200, 200); await sleep(250); if (await page.evaluate("document.documentElement.dataset.go").catch(() => 1)) break; console.log(n, "click again"); await page.bringToFront().catch(() => 0); await sleep(500); } steps[n] = [at, await srv.result(n, n.startsWith("share") && n !== "shares" ? 9000 : 11000)]; if (n.startsWith("share") && n !== "shares") await shot?.(n); }
    catch (e) { steps[n] = [at, `ERROR ${String(e).slice(0, 160)}`]; }
    await Promise.race([page?.close().catch(() => 0), sleep(4000)]); save({ steps, proxied: await srv.proxied(), seconds: Math.round((Date.now() - start) / 1000) });
  }
  for (const u of names ? [] : ["https://incomplete-chain.badssl.com/", "https://revoked.badssl.com/", "https://www.youtube.com/watch?v=aqz-KE-bpKQ"]) {
    const at = new Date().toISOString().slice(11, 19); let page;
    try { page = await newPage(); const r = await page.goto(u, { timeout: 20000 }).then((x) => x?.status() ?? 0, (e) => String(e).split("\n")[0].slice(0, 120)); await page.mouse.click(400, 300).catch(() => 0); await sleep(u.includes("youtube") ? 12000 : 2000); steps[u] = [at, r, await page.title().catch(() => "")]; } catch (e) { steps[u] = [at, `ERROR ${String(e).slice(0, 160)}`]; }
    await Promise.race([page?.close().catch(() => 0), sleep(4000)]); save({ steps, proxied: await srv.proxied() });
  }
}
