// hc.mjs <out.json> <chrome> <flags file|-> <seconds> [more flags]: what chrome://components says while a new profile runs
import { spawn } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { createServer } from "node:net"; import { chromium } from "playwright-core";
const [, , out, exe, flags, seconds, ...more] = process.argv; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = await new Promise((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hm-")); const given = flags === "-" ? [] : fs.readFileSync(flags, "utf8").split("\n").filter(Boolean); const err = fs.openSync(out.replace(".json", ".stderr"), "w");
const child = spawn(exe, [`--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--use-mock-keychain", `--remote-debugging-port=${port}`, "--enable-logging=stderr", "--vmodule=*component_updater*=3,*update_client*=3,*component_installer*=3,*unzip*=3,*crx_file*=3,*utility*=2", ...given, ...more, "about:blank"], { stdio: ["ignore", "ignore", err] });
const start = Date.now(), at = () => Math.round((Date.now() - start) / 1000); const result = { looks: [] };
const dirs = () => { const r = []; for (const n of fs.readdirSync(dir)) { try { for (const k of fs.readdirSync(path.join(dir, n))) if (/^\d+(\.\d+)*$/.test(k)) r.push(`${n}/${k}`); } catch {} } return r; };
try {
  for (const s of [20, 75, 130, 190, 260, 340].filter((x) => x <= Number(seconds))) {
    while (at() < s) await sleep(500);
    try { const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); const p = await b.contexts()[0].newPage(); await p.goto("chrome://components"); await p.waitForTimeout(1500); const text = await p.evaluate(() => { const all = (r) => [...r.querySelectorAll("*")].flatMap((e) => [e, ...(e.shadowRoot ? all(e.shadowRoot) : [])]); return document.body.innerText || all(document).map((e) => e.shadowRoot ? e.shadowRoot.textContent : "").join("\n"); });
      await p.goto("about:blank"); const keys = await p.evaluate(async () => { try { const a = await navigator.requestMediaKeySystemAccess("com.widevine.alpha", [{ initDataTypes: ["cenc"], videoCapabilities: [{ contentType: 'video/mp4;codecs="avc1.42E01E"' }] }]); return a.keySystem; } catch (e) { return String(e).slice(0, 90); } }).catch((e) => String(e).slice(0, 90)); await p.close(); await b.close(); result.looks.push({ at: at(), text, keys, dirs: dirs() }); }
    catch (e) { result.looks.push({ at: at(), error: String(e).slice(0, 300), dirs: dirs() }); }
    fs.writeFileSync(out, JSON.stringify(result));
  }
  result.files = {}; for (const f of fs.readdirSync(dir)) result.files[f] = fs.statSync(path.join(dir, f)).isDirectory() ? "dir" : fs.statSync(path.join(dir, f)).size;
} finally { fs.writeFileSync(out, JSON.stringify(result)); child.kill(); await sleep(1500); child.kill("SIGKILL"); }
process.exit(0);
