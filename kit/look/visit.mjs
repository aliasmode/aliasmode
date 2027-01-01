// node visit.mjs <out.json> <address in base64> <chrome> [flags...]: opens a page as a person does (address on the command line, nothing attached) and reads its text at the end. WAIT ms, PORT
import { spawn, spawnSync } from "node:child_process"; import { mkdtempSync, writeFileSync, rmSync } from "node:fs"; import { join } from "node:path"; import { tmpdir } from "node:os";
const [out, what, exe, ...flags] = process.argv.slice(2), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const url = Buffer.from(what, "base64").toString().replace("repo:", "file://" + process.cwd() + "/"), dir = mkdtempSync(join(tmpdir(), "hands-")), port = +(process.env.PORT || 30000 + Math.floor(Math.random() * 9000));
const args = [`--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--password-store=basic", "--use-mock-keychain", `--remote-debugging-port=${port}`, ...flags, url];
const p = spawn(exe, args, { stdio: "ignore", detached: true }); await sleep(+(process.env.WAIT || 30000));
let t; for (let i = 0; i < 60 && !t; i++) { try { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === "page" && /^(http|file)/.test(x.url)); } catch {} if (!t) await sleep(500); }
let text = "", last = -1, same = 0, gl = null;
if (t) { const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let id = 0; const w = new Map(); ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) w.get(m.id)?.(m); };
  const ask = async (expression) => (await new Promise((r) => { w.set(++id, r); ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true } })); })).result?.result?.value;
  for (let i = 0; i < 45 && same < 6; i++) { text = (await ask("document.body.innerText")) || ""; same = text.length === last && text.length > 400 ? same + 1 : 0; last = text.length; await sleep(1000); }
  gl = await ask(`(() => { const g = document.createElement("canvas").getContext("webgl2"); const e = g && g.getExtension("WEBGL_debug_renderer_info"); return g && g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER); })()`); }
writeFileSync(out, JSON.stringify({ gl, flags, text }));
if (process.platform === "win32") spawnSync("taskkill", ["/T", "/F", "/PID", String(p.pid)], { stdio: "ignore" }); else try { process.kill(-p.pid, "SIGKILL"); } catch {} await sleep(400); try { rmSync(dir, { recursive: true, force: true }); } catch {} process.exit(0);
