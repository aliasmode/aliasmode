// node wfp.mjs <out.json> <chrome program> <switch file or -> <probe,probe…> [more switches…]: each probe in a page of its own, without a debugger; the page sends its result
import { spawn } from "node:child_process"; import { createServer } from "node:http"; import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs"; import { tmpdir } from "node:os"; import { join, dirname } from "node:path"; import { fileURLToPath } from "node:url";
const [out, exe, file, list, ...more] = process.argv.slice(2), names = list.split(","), here = process.env.PROBEDIR || dirname(fileURLToPath(import.meta.url)), results = {}, LIMIT = Number(process.env.PROBELIMIT || 60000);
const flags = [...(file === "-" ? [] : readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean)), ...more];
let at = 0, beat = Date.now(), done; const finished = new Promise((r) => { done = r; });
const page = (i) => `<!doctype html><title>x</title><body></body><script>addEventListener("load", async () => { await new Promise((r) => setTimeout(r, 700)); let r; try { const s = await (await fetch("/p/${i}")).text(); r = await Promise.race([(0, eval)(s), new Promise((r) => setTimeout(r, ${LIMIT}, { error: "no answer" }))]); } catch (e) { r = { error: String(e), stack: String(e.stack) }; } await fetch("/r/${i}", { method: "POST", body: JSON.stringify(r ?? null) }); ${i + 1 < names.length ? `location.href = "/?${i + 1}";` : ""} });</script>`;
const server = createServer((q, s) => { let body = ""; q.setEncoding("utf8"); q.on("data", (c) => { body += c; }); q.on("end", () => { beat = Date.now(); const [, a, b] = q.url.split("/");
  if (a === "lang") { s.end(String(q.headers["accept-language"])); return; }
  if (a === "r") { try { results[names[b]] = JSON.parse(body); } catch { results[names[b]] = { error: "no JSON" }; } at = Number(b) + 1; s.end("ok"); if (at >= names.length) done(); return; }
  if (a === "p") { s.setHeader("content-type", "text/plain; charset=utf-8"); s.end(readFileSync(join(here, `${names[b]}.js`))); return; }
  if (a.startsWith("?")) { s.setHeader("content-type", "text/html; charset=utf-8"); s.setHeader("document-policy", "js-profiling"); s.end(page(Number(a.slice(1)))); return; }
  s.setHeader("content-type", "text/html; charset=utf-8"); s.end("ok"); }); });
await new Promise((r) => server.listen(0, "127.0.0.1", r)); const base = `http://127.0.0.1:${server.address().port}/`;
let child, dir; const dirs = [];
const start = () => { dir = mkdtempSync(join(tmpdir(), "wfp-")); dirs.push(dir); beat = Date.now(); child = spawn(exe, [...(process.env.SANDBOX ? [] : ["--no-sandbox"]), `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=0", ...flags, `${base}?${at}`], { stdio: "ignore", env: process.env }); };
start(); let again = 0;
const watch = setInterval(() => { if (Date.now() - beat < LIMIT + 30000) return; if (at < names.length) { results[names[at]] ??= { error: "the page did not answer" }; at++; } try { child.kill("SIGKILL"); } catch {} if (at >= names.length || ++again > 6) done(); else start(); }, 1000);
await finished; clearInterval(watch); writeFileSync(out, JSON.stringify(results)); if (process.env.HIST) try { // Chrome's own counters of this start
  const [port] = readFileSync(join(dir, "DevToolsActivePort"), "utf8").split("\n"), v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(), w = new WebSocket(v.webSocketDebuggerUrl); await new Promise((ok) => { w.onopen = ok; w.onerror = ok; });
  const h = await new Promise((ok) => { w.onmessage = (m) => ok(JSON.parse(m.data).result?.histograms ?? []); w.send(JSON.stringify({ id: 1, method: "Browser.getHistograms", params: {} })); setTimeout(() => ok([]), 30000); });
  writeFileSync(process.env.HIST, JSON.stringify(Object.fromEntries(h.map((q) => [q.name, [q.count, q.sum, q.buckets.slice(0, /UseCounter/.test(q.name) ? 9999 : 40).map((x) => [x.low, x.high, x.count])]])))); console.error("counters", h.length, "starts", again + 1); } catch (e) { console.error("no counters", String(e)); } try { child.kill("SIGKILL"); } catch {} await new Promise((r) => setTimeout(r, 900));
for (const d of dirs) try { rmSync(d, { recursive: true, force: true, maxRetries: 4, retryDelay: 400 }); } catch {} process.exit(0);
