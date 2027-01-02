// hm.mjs <out.json> <chrome> <flags file|-> <page.js> [seconds]: opens a new profile as a user does (component updates on), says when Chrome's dictionaries arrive, then asks the page
import { spawn } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { createServer } from "node:net"; import { chromium } from "playwright-core";
const [, , out, exe, flags, pageFile, seconds = "420"] = process.argv; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = await new Promise((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hm-")); const given = flags === "-" ? [] : fs.readFileSync(flags, "utf8").split("\n").filter(Boolean);
const child = spawn(exe, [`--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--use-mock-keychain", `--remote-debugging-port=${port}`, ...given, "about:blank"], { stdio: "ignore" });
const start = Date.now(), at = () => Math.round((Date.now() - start) / 1000); const parts = {}; const result = { given: given.filter((x) => /platform|noise/.test(x)) };
const look = () => { for (const name of fs.readdirSync(dir)) { let kids = []; try { kids = fs.readdirSync(path.join(dir, name)).filter((x) => /^\d+(\.\d+)*$/.test(x)); } catch {} for (const k of kids) parts[`${name}/${k}`] ??= at(); } };
const ask = async () => { const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); const p = await b.contexts()[0].newPage(); await p.goto("about:blank"); const r = await p.evaluate(fs.readFileSync(pageFile, "utf8")); await p.close(); await b.close(); return r; };
try {
  await sleep(8000); try { result.before = await ask(); } catch (e) { result.before = String(e).slice(0, 300); }
  while (at() < Number(seconds)) { look(); if (Object.keys(parts).some((x) => x.startsWith("hyphen-data/"))) break; await sleep(2000); }
  result.waited = at(); await sleep(5000); look(); result.parts = parts;
  try { result.files = fs.readdirSync(path.join(dir, "hyphen-data", Object.keys(parts).find((x) => x.startsWith("hyphen-data/")).split("/")[1])).length; } catch { result.files = 0; }
  try { result.after = await ask(); } catch (e) { result.after = String(e).slice(0, 300); }
} finally { fs.writeFileSync(out, JSON.stringify(result)); child.kill(); await sleep(1500); child.kill("SIGKILL"); }
process.exit(0);
