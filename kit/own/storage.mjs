// node storage.mjs <app checkout> <chromium|firefox> <program>: do odd names and values of localStorage survive a save and a restore in another browser.
// Two ways to save: the site has a tab ("live") or was closed before ("closed"). Env ONLY=<name of a case> for one case.
import http from "node:http"; import { mkdtempSync } from "node:fs"; import { spawn } from "node:child_process"; import { createRequire } from "node:module";
const [app, engine, exe] = process.argv.slice(2); const ff = engine === "firefox"; const pw = createRequire(`${app}/package.json`)("playwright-core"); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const worker = await import(`${app}/playwright-worker.mjs`); let seen = null;
const CASES = {
  names: `for (const n of ["", " ", "length", "key", "getItem", "setItem", "clear", "__proto__", "constructor", "toString", "0", "1", "ü你😀", "a.b[c]"]) localStorage.setItem(n, "v:" + n);`,
  oddnames: `localStorage.setItem("\\ud800", "half"); localStorage.setItem("n\\0ul", "nul"); localStorage.setItem("x".repeat(20000), "long");`,
  text: `localStorage.setItem("empty", ""); localStorage.setItem("nul", "a\\0b"); localStorage.setItem("bom", "\\ufeffx"); localStorage.setItem("lines", "a\\r\\nb\\u2028c"); localStorage.setItem("emoji", "😀".repeat(1000)); localStorage.setItem("json", JSON.stringify({ a: "\\u0000", b: "<\\/script>" }));`,
  binary: `let s = ""; for (let i = 0; i < 65536; i++) s += String.fromCharCode(i); localStorage.setItem("all units", s); localStorage.setItem("half", "\\udc00a\\ud800");`,
  many: `for (let i = 0; i < 12000; i++) localStorage.setItem("k" + i, "value " + i);`,
  bigascii: `localStorage.setItem("big", "x".repeat(5000000));`,
  bigwide: `localStorage.setItem("big", "你".repeat(2400000));`,
  full: `const part = "y".repeat(100000); let i = 0; try { for (;;) localStorage.setItem("p" + i++, part); } catch {} try { for (;;) localStorage.setItem("q" + i++, "z"); } catch {}`,
};
const page = (script) => `<!doctype html><title>x</title><script>${script}
const all = []; for (let i = 0; i < localStorage.length; i++) { const n = localStorage.key(i); all.push([n, localStorage.getItem(n)]); }
const units = (t) => { let h = 5381, l = t.length; for (let i = 0; i < l; i++) h = (h * 33 + t.charCodeAt(i)) | 0; return l + ":" + (h >>> 0).toString(16); };
fetch("/seen", { method: "POST", body: JSON.stringify(all.map(([n, v]) => [encodeURI(n.replace(/[\\ud800-\\udfff]/g, "?")).slice(0, 30) + " " + units(n), units(v)]).sort()) });</script>`;
const server = http.createServer((q, r) => { if (q.url === "/seen") { let b = ""; q.on("data", (d) => b += d); q.on("end", () => { seen = JSON.parse(b); r.end(); }); return; }
  r.writeHead(200, { "content-type": "text/html; charset=utf-8" }); const c = /^\/set\/(\w+)/.exec(q.url)?.[1]; r.end(page(c ? CASES[c] : "")); });
await new Promise((r) => server.listen(0, "127.0.0.1", r)); const port = server.address().port;
async function open() {
  const dir = mkdtempSync(process.env.OWNTMP ?? "/tmp/own-"); let browser, context, child;
  if (ff) { context = await pw.firefox.launchPersistentContext(dir, { executablePath: exe, headless: false, viewport: null }); browser = context.browser(); }
  else { const debug = 9560 + Math.floor(Math.random() * 60); child = spawn(exe, [`--user-data-dir=${dir}`, `--remote-debugging-port=${debug}`, "--no-first-run", "--no-sandbox", "--password-store=basic", "--fingerprint=77", `--fingerprint-platform=${process.env.CLAIM ?? "linux"}`, "about:blank"], { stdio: "ignore" });
    for (let i = 0; i < 60; i++) { await sleep(500); if (await fetch(`http://127.0.0.1:${debug}/json/version`).then((r) => r.ok).catch(() => false)) break; } browser = await worker.connectChromium(pw.chromium, `http://127.0.0.1:${debug}`, 20000); context = browser.contexts()[0]; }
  return { browser, context, async close() { await (ff ? context : browser).close().catch(() => {}); child?.kill(); } };
}
const look = async (context, url, keep) => { seen = null; const p = await context.newPage(); await p.goto(url, { timeout: 25000 }).catch((e) => console.log("visit failed", String(e.message).slice(0, 80))); for (let i = 0; i < 100 && !seen; i++) await sleep(50); if (!keep) await p.close(); return seen; };
const native = { nativeStorage: ff, originReadTimeoutMs: 20000 }; const names = Object.keys(CASES).filter((n) => !process.env.ONLY || process.env.ONLY.split(",").includes(n));
const a = await open(); const saved = [];
for (const [i, name] of names.entries()) { const origin = `http://127.0.0.${i + 1}:${port}`; for (const way of ["live", "closed"]) saved.push({ name, way, origin, want: null }); }
await new Promise((r) => server.close(r)); // listen on every address, so that each case has its own site
await new Promise((r) => server.listen(port, "0.0.0.0", r));
for (const s of saved) { if (s.way === "live") { s.want = await look(a.context, `${s.origin}/set/${s.name}`, true); } else s.want = saved.find((o) => o.origin === s.origin).want;
  const t = performance.now(); try { s.bundle = await worker.captureSession(a.browser, { captureSeed: { origins: [s.origin] } }, native); } catch (e) { s.error = `save failed: ${e.message} ${JSON.stringify(e.details ?? {})}`; } s.saveMs = Math.round(performance.now() - t);
  if (s.way === "live") for (const p of a.context.pages()) if (p.url().startsWith(s.origin)) await p.close(); }
await a.close(); const b = await open(); let good = 0;
for (const s of saved) { if (!s.error) { const t = performance.now(); const full = JSON.parse(s.bundle); if (full.unreadableOrigins?.length) s.error = "unreadable"; else { full.origins = full.origins.filter((o) => o.origin === s.origin); full.tabs = [];
    s.error = await worker.restoreSession(b.browser, b.context, { bundle: JSON.stringify(full), urls: [] }, native).then(() => "", (e) => `restore FAILED: ${e.message} ${JSON.stringify(e.details ?? {})}`); s.restoreMs = Math.round(performance.now() - t); } }
  const got = await look(b.context, `${s.origin}/`); const w = new Map(s.want), g = new Map(got ?? []); const lost = [...w].filter(([n, v]) => g.get(n) !== v), more = [...g].filter(([n]) => !w.has(n));
  if (!s.error && !lost.length && !more.length) good++; console.log(`${s.name.padEnd(9)} ${s.way.padEnd(6)} ${String(w.size).padStart(5)} entries, save ${s.saveMs} ms, restore ${s.restoreMs ?? "-"} ms: ${s.error || "ok"}${lost.length ? ` | lost or changed ${lost.length}: ${lost.slice(0, 7).map(([n]) => n).join(", ")}` : ""}${more.length ? ` | new ${more.length}` : ""}`); }
console.log(`${good} of ${saved.length} right`); await b.close(); server.close(); setTimeout(() => process.exit(0), 300);
