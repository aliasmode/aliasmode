// metal.mjs <chrome> <out.json>: is a compiled Metal shader of one profile ready in another, and what does a start without the cache cost
import { createRequire } from "node:module"; import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs"; import { join, resolve } from "node:path"; import { execSync } from "node:child_process";
const require = createRequire(resolve("package.json")); const { chromium } = require("playwright-core");
const [,, exe, out] = process.argv; const root = mkdtempSync(join(process.env.RUNNER_TEMP ?? "/tmp", "metal-")); const probe = readFileSync("scripts/osp/shc.js", "utf8");
const page0 = "data:text/html,<body style='background:linear-gradient(red,blue)'><h1 style='filter:blur(1px)'>x</h1><canvas></canvas>";
const res = { exe, runs: [] };
const C = execSync("getconf DARWIN_USER_CACHE_DIR").toString().trim(), T = execSync("getconf DARWIN_USER_TEMP_DIR").toString().trim();
res.dirs = { C, T, tmp: process.env.TMPDIR, helper: execSync("DIRHELPER_USER_DIR_SUFFIX=probe-one getconf DARWIN_USER_CACHE_DIR 2>&1 || true").toString().trim() };
async function run(name, dir, more, key, wants, own) {
  const suffix = own && `aliasmode-${own}`; const byEngine = process.env.SWITCH; if (own && !byEngine) for (const d of [C, T]) mkdirSync(join(d, suffix), { recursive: true });
  const at = performance.now(); const c = await chromium.launchPersistentContext(join(root, dir), { executablePath: exe, headless: false, chromiumSandbox: true, env: { ...process.env, ...(own && !byEngine ? { DIRHELPER_USER_DIR_SUFFIX: suffix } : {}) }, args: ["--test-type", "--fingerprint=42", "--fingerprint-platform=macos", ...(own && byEngine ? [`--aliasmode-shader-cache=${suffix}`] : []), ...more] });
  const page = c.pages()[0]; await page.goto(page0); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); const drawn = Math.round(performance.now() - at);
  const gl = Math.round(await page.evaluate(() => { const t = performance.now(); const g = document.createElement("canvas").getContext("webgl"); g.clear(g.COLOR_BUFFER_BIT); const b = new Uint8Array(4); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, b); return performance.now() - t; }));
  const row = { name, drawn, gl }; if (!res.gpu) { res.gpu = execSync("ps -axww -o command | grep -- --type=gpu-process | grep -v grep | head -1").toString().match(/--(no-sandbox|disable-metal-shader-cache|use-angle=\S+|gpu-sandbox\S*)/g); }
  if (more.length && !res.gpuFlag) res.gpuFlag = execSync("ps -axww -o command | grep -- --type=gpu-process | grep -v grep | head -1").toString().includes("disable-metal-shader-cache");
  if (wants) row.text = await page.evaluate(() => { const c = document.createElement("canvas").getContext("2d"); let h = 0; for (const f of ["system-ui", "Helvetica", "PingFang SC", "Menlo", "Zapfino", "serif", "Apple Color Emoji", "Hiragino Sans"]) { c.font = `20px ${f}`; h = (h * 31 + Math.round(c.measureText("Hello \u4f60\u597d \ud83d\ude00 mm").width * 1000)) >>> 0; } return h; });
  if (wants) row.shader = await page.evaluate(probe.replace("7102", key)); await c.close(); res.runs.push(row); console.log(JSON.stringify(row).slice(0, 300)); }
const off = ["--disable-metal-shader-cache"];
await run("warm up", "w", [], 1, false);
await run("cache shared, profile A writes", "a", [], "7201", true); await run("cache shared, profile B reads", "b", [], "7201", true);
await run("own folder, profile A writes", "c", [], "7301", true, "one"); await run("own folder, profile B reads", "d", [], "7301", true, "two"); await run("own folder, profile A again", "c", [], "7301", true, "one");
for (let i = 0; i < 5; i++) { await run("start, cache shared", "s1", [], 0, false); await run("start, own folder", "s2", [], 0, false, "three"); if (i < 3) { await run("new profile, cache shared", "n" + i, [], 0, false); await run("new profile, own folder", "m" + i, [], 0, false, "new" + i); } }
const tree = (d) => existsSync(d) ? execSync(`cd "${d}"; find . -maxdepth 4 | head -60; du -sk .`).toString().split("\n") : "missing";
res.C = tree(C); res.T = tree(T); res.shared = execSync(`ls "${C}" | head -40; csrutil status`).toString().split("\n");
writeFileSync(out, JSON.stringify(res, null, 1)); rmSync(root, { recursive: true, force: true });
