// node fp.mjs <out.json> <chrome> [flags...]: opens Fingerprint Pro's playground, reads the answer of its server API. PROXY=http://host:port, WAIT ms
import { spawn, spawnSync } from "node:child_process"; import { mkdtempSync, existsSync, readFileSync, writeFileSync } from "node:fs"; import { join } from "node:path"; import { tmpdir } from "node:os";
const [out, exe, ...flags] = process.argv.slice(2); const dir = process.env.UDD || mkdtempSync(join(tmpdir(), "fpro-")); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const args = [`--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--password-store=basic", "--use-mock-keychain", "--remote-debugging-port=0", ...(process.platform === "linux" ? ["--no-sandbox", "--test-type"] : []), ...(process.env.PROXY ? [`--proxy-server=${process.env.PROXY}`] : []), ...flags, "about:blank"];
const p = spawn(exe, args, { stdio: "ignore", detached: process.platform !== "win32" });
let port; for (let i = 0; i < 200 && !port; i++) { await sleep(100); const f = join(dir, "DevToolsActivePort"); if (existsSync(f)) port = readFileSync(f, "utf8").split("\n")[0]; }
let t; for (let i = 0; i < 100 && !t; i++) { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === "page"); if (!t) await sleep(100); }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let id = 0; const w = new Map(), seen = [], got = {};
const send = (method, params = {}) => new Promise((r) => { w.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
ws.onmessage = async (e) => { const m = JSON.parse(e.data); if (m.id) { w.get(m.id)?.(m); return; }
  if (m.method === "Network.responseReceived") seen.push([m.params.requestId, m.params.response.url, m.params.response.status, m.params.response.mimeType]);
  if (m.method === "Network.loadingFinished") { const s = seen.find((x) => x[0] === m.params.requestId); if (s && /json/.test(s[3]) && /fingerprint/.test(s[1])) { const b = await send("Network.getResponseBody", { requestId: s[0] }); got[s[1].slice(0, 160)] = b.result?.body?.slice(0, 200000); } } };
await send("Network.enable", { maxTotalBufferSize: 2e7, maxResourceBufferSize: 1e7 }); await send("Page.enable"); await send("Page.navigate", { url: "https://demo.fingerprint.com/playground" });
const end = Date.now() + +(process.env.WAIT || 45000); let text = "";
while (Date.now() < end) { await sleep(1500); const r = await send("Runtime.evaluate", { expression: "document.body.innerText", returnByValue: true }); text = r.result?.result?.value || ""; if (/Browser Tampering\s*\n\s*\S+/.test(text)) { await sleep(2500); break; } }
const one = (k) => (text.match(new RegExp("^" + k + "\\s*\\n\\s*(.+)$", "m")) || [])[1];
writeFileSync(out, JSON.stringify({ flags, text, got, seen: seen.map((x) => x.slice(1, 3)).filter((x) => /fingerprint/.test(x[0])).slice(0, 60) }, null, 1));
console.log(out, "bot", one("Bot"), "| tampering", one("Browser Tampering"), "| vm", one("Virtual Machine"), "| json", Object.keys(got).length);
if (process.platform === "win32") spawnSync("taskkill", ["/T", "/F", "/PID", String(p.pid)]); else try { process.kill(-p.pid, "SIGKILL"); } catch {} await sleep(200); process.exit(0);
