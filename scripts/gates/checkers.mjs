/**
 * Release gates for AliasMode's engines, run on a real computer of the OS under test against stock browsers.
 *   P  host check (also the first step of C): OS input reaches a stock Chrome window that is visible and focused.
 *   A  stock diff: the site's /check/ page and the detection lab (271 probes) in our engines vs stock Chrome and
 *      Firefox on this computer (scripts/engine-audit/audit.ts). Every lab difference beyond stock-vs-stock noise
 *      must be listed in expected.json with a reason.
 *   B  cross-profile linking: 3 profiles with different seeds, opened twice each the app's way; every signal in
 *      linking.json must differ between the profiles and stay the same across restarts. --buckets N instead opens N
 *      profiles once and reports how many distinct values each signal takes (real-variation measurement, info).
 *   C  logged-out anti-bot pages (sites.json): stock first, then ours, on the same proxy IP, a fresh profile per
 *      visit, at least 5 minutes between visits to one site from one IP, plain launch and OS-level input only.
 * Usage (from the app checkout, after `bun install --frozen-lockfile`; on Linux run scripts/gates/linux-setup.sh once):
 *   bun scripts/gates/gates.mjs <engine-build> <os> [--proxy bench:<k>|env:<VAR>|home] [--spare-proxy ...]
 *     [--only p,a,b,c] [--sites id,id] [--switch name=off ...] [--site <aliasmode-site checkout>] [--buckets N]
 *     [--sha256 <hex>] [--out <dir>] [--runtimes <dir>]
 *   <engine-build>: released (the app's pins) | stock (controls only) | chromium:<src> and/or firefox:<src>,
 *     comma separated; <src> = an unpacked build folder or executable, a .zip/.tar.zst archive, an https URL, or a
 *     release tag (v158.0.8127.90-aliasmode.1, aliasmode-runtime-159.0-beta.43-r1, gates-candidate-<name>; the asset
 *     for this computer is found by platform in the release's SHA256SUMS and checked against it).
 *   <os>: linux | windows | macos | macos-intel, and it must be this computer's OS (personas follow the host OS).
 *   --switch name=off turns one internal switch off for bisecting (the app code reads ALIASMODE_SWITCHES_OFF=name,...);
 *     a name with no switchOff("name") call in this checkout's app sources stops the run.
 * Output: <out>/summary.json and summary.md (default $GATES_RESULTS or ~/gates-results, /gates-<date>-<engine>-<os>/;
 * never commit them: the repo is public). Proxy addresses never reach the output: an exit IP appears only as a short
 * hash. Every blocker names the switch to bisect with (switches.json). Exit code 0 only when every gate that ran passed.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createTcpServer, connect } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { defaultChromiumRuntime, ensureAliasmodeChromium, linuxChromiumSandboxBlocked } from "../../aliasmode-chromium.ts";
import { sha256File, windowsSystemTool } from "../../browser-install.ts";
import { firefoxBuildForHost } from "../../firefox-install.ts";
import { buildProfile, HOST_OS, installFirefoxRelease, ownBrowserPid, PINNED_FIREFOX_RELEASE, readHostGpu } from "../engine-audit/audit.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const AUDIT = join(ROOT, "scripts", "engine-audit", "audit.ts");
const WIN = process.platform === "win32", MAC = process.platform === "darwin";
const HOST = WIN ? "windows" : MAC ? (process.arch === "arm64" ? "macos" : "macos-intel") : "linux";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Page texts can echo addresses (block pages, checkers): logs and summaries keep none, also after a "/" (URLs).
// (Version numbers stay: they have an octet over 255 or end in .0.0.0.)
const redact = (text) => text.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (ip) =>
  ip.split(".").some((o) => Number(o) > 255) || ip.endsWith(".0.0.0") || /^(127|10|0)\.|^192\.168\./.test(ip) ? ip : "[ip]");
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), redact(a.join(" ")));
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
// The internal switch a blocker names for bisecting (switches.json).
const HINTS = readJson(join(HERE, "switches.json")).hints;
const switchHint = (id) => HINTS.find((h) => new RegExp(h.match).test(id))?.switch ?? "none";
const short = (v) => { const s = JSON.stringify(v) ?? "undefined"; return s.length > 160 ? `${s.slice(0, 157)}...` : s; };

// ---------- arguments ----------
const argv = process.argv.slice(2);
const positional = [], opts = { switch: [] };
for (let i = 0; i < argv.length; i++) {
  if (!argv[i].startsWith("--")) { positional.push(argv[i]); continue; }
  const name = argv[i].slice(2);
  if (name === "switch") opts.switch.push(argv[++i]); else opts[name] = argv[++i];
}
const [engineBuild, os] = positional;
if (!engineBuild || !os) { console.error("usage: gates.mjs <engine-build> <linux|windows|macos|macos-intel> [options] (see the header)"); process.exit(2); }
if (os !== HOST) { console.error(`<os> is ${os} but this computer is ${HOST}; the gates must run on the OS under test`); process.exit(2); }
const only = new Set((opts.only ?? "a,b,c").split(","));
const switchesOff = opts.switch.map((s) => s.replace(/=off$/, ""));
// A switch this checkout never reads would make a bisect run change nothing and wrongly clear that switch.
const appSources = readdirSync(ROOT).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => readFileSync(join(ROOT, f), "utf8")).join("\n");
const notHere = switchesOff.filter((name) => !appSources.includes(`switchOff("${name}"`));
if (notHere.length) { console.error(`switch ${notHere.join(", ")}: this checkout has no switchOff("${notHere[0]}") call; run the gates from a branch that implements it`); process.exit(2); }
if (switchesOff.length) process.env.ALIASMODE_SWITCHES_OFF = [process.env.ALIASMODE_SWITCHES_OFF, ...switchesOff].filter(Boolean).join(",");
const date = new Date().toISOString().slice(0, 10);
const engineLabel = engineBuild.replace(/[^A-Za-z0-9.]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
// Results stay outside git: the repo is public and they name our engines' exact tells.
const OUT = resolve(opts.out ?? join(process.env.GATES_RESULTS ?? join(homedir(), "gates-results"), `gates-${date}-${engineLabel}-${os}`));
const RUNTIMES = resolve(opts.runtimes ?? join(tmpdir(), "aliasmode-engine-audit"));
const WORK = join(OUT, "work");
mkdirSync(WORK, { recursive: true });
// At once, so a crashed run inside a checkout never leaves work files (proxy exit IP, page texts) unignored.
writeFileSync(join(OUT, ".gitignore"), "*\n");

// Linux: the rootless X server, libraries and stock browsers from linux-setup.sh.
if (!WIN && !MAC) {
  const envFile = join(process.env.GATES_TOOLS ?? join(process.env.HOME, "tools", "gates"), "env.sh");
  if (!existsSync(envFile)) { console.error(`${envFile} is missing: run bash scripts/gates/linux-setup.sh`); process.exit(2); }
  const dump = spawnSync("bash", ["-c", `. "${envFile}" && env -0`], { encoding: "utf8" }).stdout;
  for (const line of dump.split("\0")) { const i = line.indexOf("="); if (i > 0) process.env[line.slice(0, i)] = line.slice(i + 1); }
}

// ---------- OS-level input ----------
const DRIVER = WIN ? ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(HERE, "input", "win-input.ps1")]
  : MAC ? ["osascript", "-l", "JavaScript", join(HERE, "input", "mac-input.js")] : ["bash", join(HERE, "input", "linux.sh")];
function input(...args) {
  const r = spawnSync(DRIVER[0], [...DRIVER.slice(1), ...args.map(String)], { encoding: "utf8", timeout: 120_000, env: process.env });
  if (r.status !== 0) log(`input ${args[0]} failed (${r.status ?? r.error?.message}): ${(r.stderr ?? "").trim().slice(-400)}`);
  return (r.stdout ?? "").trim();
}
let stopDisplay = () => {};
if (!WIN && !MAC) {
  // A display that is already in use belongs to another run: input there could reach its browser.
  const inUse = (n) => existsSync(`/tmp/.X${n}-lock`) || existsSync(`/tmp/.X11-unix/X${n}`);
  const display = [...Array(30).keys()].map((i) => 160 + ((process.pid + i) % 30)).find((n) => !inUse(n));
  if (display === undefined) { console.error("no free X display in :160-:189"); process.exit(2); }
  process.env.DISPLAY = `:${display}`;
  process.env.GATES_RUN = join(WORK, "x");
  if (!/up$/.test(input("display-start", display))) { console.error(`could not start X display :${display}`); process.exit(2); }
  process.on("exit", () => input("display-stop", display));
  stopDisplay = () => input("display-stop", display);
}

// ---------- engines ----------
const EXECUTABLE = {
  chromium: WIN ? "chrome.exe" : MAC ? "Chromium.app/Contents/MacOS/Chromium" : "chrome",
  firefox: firefoxBuildForHost().executablePath,
};
function findExecutable(dir, rel, depth = 3) {
  if (existsSync(join(dir, rel))) return join(dir, rel);
  if (depth === 0) return undefined;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.endsWith(".app")) continue;
    const found = findExecutable(join(dir, entry.name), rel, depth - 1);
    if (found) return found;
  }
}
async function download(url, file) {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`download failed: ${url} (${response.status})`);
  await pipeline(response.body, createWriteStream(file));
}
function extract(file, dir) {
  mkdirSync(dir, { recursive: true });
  const command = file.endsWith(".tar.zst") ? ["tar", "--zstd", "-xf", file, "-C", dir]
    : /\.tar\.(xz|gz)$/.test(file) ? ["tar", "-xf", file, "-C", dir]
    : WIN ? [windowsSystemTool("tar.exe"), "-xf", file, "-C", dir] : MAC ? ["ditto", "-x", "-k", file, dir] : ["unzip", "-q", file, "-d", dir];
  if (spawnSync(command[0], command.slice(1), { stdio: "inherit" }).status !== 0) throw new Error(`could not unpack ${file}`);
}
/** A release tag's archive for this computer (found by platform in the release's SHA256SUMS) and its SHA-256. */
async function releaseAsset(engine, tag) {
  const arm = process.arch === "arm64";
  const repo = engine === "chromium" ? "aliasmode-chromium" : "aliasmode-firefox";
  const pattern = engine === "chromium"
    ? new RegExp(`^aliasmode-chromium-[\\d.]+-${WIN ? "windows" : MAC ? "macos" : "linux"}-${arm ? "arm64" : "x64"}\\.${!WIN && !MAC ? "tar\\.zst" : "zip"}$`)
    : new RegExp(`^aliasmode-.+-${WIN ? "win\\.x86_64" : MAC ? `mac\\.${arm ? "arm64" : "x86_64"}` : "lin\\.x86_64"}\\.zip$`);
  const base = `https://github.com/aliasmode/${repo}/releases/download/${tag}`;
  // aliasmode-chromium publishes SHA256SUMS.txt, aliasmode-firefox SHA256SUMS.
  let sums = "";
  for (const name of ["SHA256SUMS.txt", "SHA256SUMS"]) { const r = await fetch(`${base}/${name}`); if (r.ok) { sums = await r.text(); break; } }
  const line = sums.split("\n").map((l) => l.trim().split(/\s+\*?/)).find(([, name]) => pattern.test(name ?? ""));
  if (!line) throw new Error(`no ${pattern} in ${tag}'s SHA256SUMS`);
  return { url: `${base}/${line[1]}`, sha: line[0] };
}
async function resolveBuild(engine, src) {
  let archive, sha = opts.sha256;
  if (/^(v\d+\.\d+\.\d+\.\d+-aliasmode\.\d+|aliasmode-runtime-.+-r\d+|gates-candidate-[\w.-]+)$/.test(src)) ({ url: src, sha } = await releaseAsset(engine, src));
  if (/^https:\/\//.test(src)) {
    archive = join(RUNTIMES, "gates-builds", basename(new URL(src).pathname));
    mkdirSync(dirname(archive), { recursive: true });
    if (!existsSync(archive)) { log(`downloading ${src}`); await download(src, archive); }
  } else if (statSync(src).isDirectory()) {
    const exe = findExecutable(resolve(src), EXECUTABLE[engine]);
    if (!exe) throw new Error(`no ${EXECUTABLE[engine]} under ${src}`);
    return exe;
  } else if (!/\.(zip|tar\.zst|tar\.xz|tar\.gz)$/.test(src)) return resolve(src);
  else archive = resolve(src);
  const actual = await sha256File(archive);
  if (sha && actual !== sha) throw new Error(`${archive}: SHA-256 ${actual} is not ${sha}`);
  const dir = join(RUNTIMES, "gates-builds", `${engine}-${actual.slice(0, 16)}`);
  if (!existsSync(dir)) { extract(archive, `${dir}.tmp`); spawnSync(WIN ? "cmd" : "mv", WIN ? ["/c", "move", `${dir}.tmp`, dir] : [`${dir}.tmp`, dir]); }
  const exe = findExecutable(dir, EXECUTABLE[engine]);
  if (!exe) throw new Error(`no ${EXECUTABLE[engine]} in ${src}`);
  return exe;
}
async function engines() {
  const out = {};
  if (engineBuild === "released") {
    // Hosts without an AliasMode Chromium build (Intel Macs before 159) test Firefox only.
    out.chromium = defaultChromiumRuntime() === "aliasmode" ? await ensureAliasmodeChromium(RUNTIMES) : undefined;
    out.firefox = await installFirefoxRelease(RUNTIMES, PINNED_FIREFOX_RELEASE);
    // The runtime folder's name (chromium-<version>-<release>, firefox-<version>-<rN>), also inside a Mac .app.
    const folder = (exe, prefix) => exe.split(/[\\/]/).find((part) => part.startsWith(prefix)) ?? basename(dirname(exe));
    out.versions = { chromium: out.chromium ? folder(out.chromium, "chromium-") : "none for this host", firefox: folder(out.firefox.path, "firefox-") };
    return out;
  }
  out.versions = {};
  for (const item of engineBuild === "stock" ? [] : engineBuild.split(",")) {
    const [engine, ...rest] = item.split(":");
    const src = rest.join(":");
    if (!["chromium", "firefox"].includes(engine) || !src) throw new Error(`bad engine build "${item}"`);
    const exe = await resolveBuild(engine, src);
    if (engine === "chromium") out.chromium = exe; else out.firefox = { path: exe, sha256: await sha256File(exe) };
    out.versions[engine] = `${src} (${(await sha256File(exe)).slice(0, 12)})`;
  }
  return out;
}

// ---------- stock browsers ----------
const STOCK = {
  chrome: process.env.CHROME_BIN ?? (WIN ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" : MAC ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "google-chrome"),
  firefox: process.env.FIREFOX_BIN ?? (WIN ? "C:\\Program Files\\Mozilla Firefox\\firefox.exe" : MAC ? "/Applications/Firefox.app/Contents/MacOS/firefox" : "firefox"),
};
function stockVersion(name) {
  try {
    if (name === "firefox") {
      const ini = [join(dirname(STOCK.firefox), "application.ini"), join(dirname(STOCK.firefox), "..", "Resources", "application.ini")].find(existsSync);
      return readFileSync(ini, "utf8").match(/^Version=(.+)$/m)[1].trim();
    }
    if (WIN) return readdirSync(dirname(STOCK.chrome)).find((d) => /^\d+\.\d+\.\d+\.\d+$/.test(d));
    const out = spawnSync(STOCK.chrome, ["--version"], { encoding: "utf8", env: process.env }).stdout.trim();
    return `${out.match(/\d+\.\d+\.\d+\.\d+/)?.[0] ?? "unknown"}${/beta/i.test(out) ? " beta" : ""}`;
  } catch { return "unknown"; }
}
const noSandbox = !WIN && !MAC && linuxChromiumSandboxBlocked();

// ---------- proxy: a loopback forwarder that adds the login, so no browser command line carries it ----------
function proxyUrl(spec) {
  if (!spec) return undefined;
  if (spec.startsWith("env:")) return process.env[spec.slice(4)] || undefined;
  if (spec === "home") {
    const file = join(process.env.HOME, ".config", "aliasmode-test", "home-proxy.env");
    return readFileSync(file, "utf8").match(/^ALIASMODE_TEST_PROXY=(.+)$/m)?.[1].trim();
  }
  if (spec.startsWith("bench:")) {
    const helper = process.env.GATES_BENCH_FIELD ?? join(process.env.HOME, "adbench", "scripts", "proxy-field.sh");
    return spawnSync(helper, [spec.slice(6), "url"], { encoding: "utf8" }).stdout || undefined;
  }
  throw new Error(`bad --proxy ${spec}`);
}
async function startForwarder(raw) {
  const up = new URL(raw);
  if (up.protocol !== "http:") throw new Error("only http:// proxies are supported");
  const auth = up.username ? `Proxy-Authorization: Basic ${Buffer.from(`${decodeURIComponent(up.username)}:${decodeURIComponent(up.password)}`).toString("base64")}\r\n` : "";
  const server = createTcpServer((client) => {
    let head = Buffer.alloc(0);
    const onData = (chunk) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) { if (head.length > 65536) client.destroy(); return; }
      client.off("data", onData);
      client.pause();
      const lines = head.subarray(0, end).toString("latin1").split("\r\n");
      const keep = lines.slice(1).filter((l) => l && !/^(proxy-authorization|proxy-connection|connection):/i.test(l));
      const plain = !/^CONNECT /i.test(lines[0]);
      const upstream = connect(Number(up.port || 80), up.hostname, () => {
        upstream.write(`${lines[0]}\r\n${keep.map((l) => `${l}\r\n`).join("")}${auth}${plain ? "Connection: close\r\n" : ""}\r\n`);
        const rest = head.subarray(end + 4);
        if (rest.length) upstream.write(rest);
        client.pipe(upstream); upstream.pipe(client); client.resume();
      });
      upstream.on("error", () => client.destroy());
      client.on("error", () => upstream.destroy());
    };
    client.on("data", onData);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const info = await (await fetch("https://ipinfo.io/json", { proxy: `http://127.0.0.1:${port}`, signal: AbortSignal.timeout(30_000) })).json();
  return {
    port, close: () => server.close(), ip: info.ip, timezone: info.timezone ?? "UTC",
    id: createHash("sha256").update(String(info.ip)).digest("hex").slice(0, 10),
  };
}

// ---------- launching ----------
function killTree(pid) {
  if (!pid) return;
  if (WIN) { spawnSync("taskkill", ["/T", "/F", "/PID", String(pid)], { stdio: "ignore" }); return; }
  for (const target of [-pid, pid]) try { process.kill(target, "SIGKILL"); } catch {}
}
/**
 * Windows: browsers can leave processes that taskkill /T misses (stock Firefox; a browser that relaunched itself).
 * Left running, they pile up over a Gate C run until the hosted runner starves. Kill everything that uses the folder.
 */
function killProfileProcesses(dir) {
  if (WIN) spawnSync("powershell.exe", ["-NoProfile", "-Command", `Get-CimInstance Win32_Process | ? { $_.CommandLine -like '*${dir}*' } | % { Stop-Process -Id $_.ProcessId -Force }`], { stdio: "ignore" });
}
/** Opens one profile the app's way (audit.ts open); returns a stop function that closes it the app's way. */
function openOurs(E, engine, mode, profile, dir, url, extra = {}) {
  mkdirSync(dir, { recursive: true });
  const spec = {
    label: profile.id, mode, profile, runtimes: RUNTIMES, chromium: E.chromium ?? "", ...(engine === "firefox" ? { firefox: E.firefox } : {}),
    baseArgs: [`--aliasmode-launcher-pid=${process.pid}`, ...(noSandbox ? ["--no-sandbox"] : [])], pidFile: join(dir, "pids.json"), ...extra,
  };
  writeFileSync(join(dir, "spec.json"), JSON.stringify(spec));
  rmSync(`${spec.pidFile}.stop`, { force: true });
  const child = spawn(process.execPath, [AUDIT, "open", join(dir, "spec.json"), dir, url], { stdio: ["ignore", "ignore", "pipe"], detached: !WIN, env: process.env });
  let err = "", done = false; child.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
  const exited = new Promise((r) => child.on("exit", () => { done = true; r(); }));
  return {
    exited,
    error: () => err,
    stop: async () => {
      writeFileSync(`${spec.pidFile}.stop`, "");
      await Promise.race([exited, sleep(20_000)]);
      // Only live processes of ours: an exited one's pid may already belong to another process.
      if (!done) killTree(child.pid);
      if (existsSync(spec.pidFile)) for (const pid of readJson(spec.pidFile)) if (ownBrowserPid(pid)) killTree(pid);
      killProfileProcesses(dir);
    },
  };
}
function openStock(name, dir, url, proxy) {
  mkdirSync(dir, { recursive: true });
  const env = { ...process.env, ...(!WIN && (proxy || globalThis.CHK_TZ) ? { TZ: proxy?.timezone ?? globalThis.CHK_TZ } : {}) };
  let args;
  if (name === "chrome") {
    args = [`--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--lang=en-US", "--window-position=0,0", "--window-size=1600,900",
      ...(proxy ? [`--proxy-server=http://127.0.0.1:${proxy.port}`] : []), ...(noSandbox ? ["--no-sandbox"] : []), url];
  } else {
    // Proxy and first-run prefs only; no policies.json (that switches on enterprise mode).
    const prefs = { "browser.shell.checkDefaultBrowser": false, "browser.aboutwelcome.enabled": false, "datareporting.policy.firstRunURL": "",
      "browser.startup.homepage_override.mstone": "ignore", "trailhead.firstrun.didSeeAboutWelcome": true, "app.update.auto": false,
      // The terms-of-use screen a new user accepts once; without this it replaces the first page.
      "termsofuse.acceptedVersion": 4, "termsofuse.acceptedDate": String(Date.now()), "termsofuse.bypassNotification": true,
      "datareporting.policy.dataSubmissionPolicyBypassNotification": true,
      // No update check during a run: on a writable install its "Update available" panel takes the keyboard focus.
      "app.update.lastUpdateTime.background-update-timer": Math.floor(Date.now() / 1000), "app.update.timerFirstInterval": 86_400_000,
      ...(proxy ? { "network.proxy.type": 1, "network.proxy.http": "127.0.0.1", "network.proxy.http_port": proxy.port, "network.proxy.ssl": "127.0.0.1",
        "network.proxy.ssl_port": proxy.port, "network.proxy.share_proxy_settings": true } : {}) };
    writeFileSync(join(dir, "user.js"), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("\n"));
    args = ["-profile", dir, "-no-remote", "-width", "1600", "-height", "900", url];
  }
  const child = spawn(STOCK[name], args, { stdio: "ignore", env, detached: !WIN });
  let done = false; child.on("exit", () => { done = true; });
  return {
    error: () => "",
    stop: async () => {
      if (!done) killTree(child.pid);
      killProfileProcesses(dir);
      await sleep(1500);
    },
  };
}



// ---------- one checker, many visits (throwaway): a new browser profile per visit, variants in shuffled blocks ----------
const visits = Number(opts.visits ?? 16), deadline = Date.now() + 38 * 60_000;
const E = await engines();
const info = await (await fetch("https://ipinfo.io/json", { signal: AbortSignal.timeout(30_000) })).json();
const tz = info.timezone ?? "UTC";
log(`engines ${JSON.stringify(E.versions)} stock ${stockVersion("chrome")} zone ${tz} gpu ${JSON.stringify(await readHostGpu()).slice(0, 200)}`);
const variants = (opts.targets ?? "stock,rand,fixed,claimed,screen").split(",");
const shuffle = (a) => a.map((v) => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
const blank = createHttpServer((q, r) => { r.setHeader("content-type", "text/html"); r.end("<title>New Tab</title>"); });
await new Promise((r) => blank.listen(0, "127.0.0.1", r));
const start = `http://127.0.0.1:${blank.address().port}/blank`;
const rows = [];
let queue = [];
for (let n = 1; n <= visits && Date.now() < deadline; n++) {
  if (!queue.length) queue = shuffle(variants);
  const variant = queue.shift(), dir = join(WORK, `v${n}`);
  const seed = variant === "fixed" ? 104729 : 1 + Math.floor(Math.random() * 2 ** 31);
  process.env.CHK_SOFT = variant === "claimed" ? "0" : "1";
  let browser;
  if (variant === "stock") browser = openStock("chrome", dir, start, undefined);
  else {
    const profile = buildProfile("chromium", "windows", `chk-${n}-${seed}`, seed, tz);
    if (variant === "screen") Object.assign(profile, { screenWidth: 1024, screenHeight: 768 });
    browser = openOurs(E, "chromium", "plain", profile, dir, start);
  }
  const t0 = Date.now(); let win = "none";
  while (Date.now() - t0 < 60_000 && (win = input("activate")) === "none") await sleep(1500);
  if (win === "none") { log(`VISIT ${n} ${variant} seed ${seed} no window ${browser.error().slice(-200)}`); await browser.stop(); continue; }
  await sleep(2500);
  input("activate"); input("open", "https://iphey.com/"); await sleep(25_000);
  const file = join(OUT, `v${n}-${variant}.txt`);
  let text = "", verdict = "none";
  for (let i = 0; i < 12; i++) {
    input("copytext", file); text = existsSync(file) ? readFileSync(file, "utf8") : "";
    verdict = /Detected an? [^\n]*/.exec(text)?.[0].trim() ?? (/No suspicious signals/.test(text) ? "clean" : "none");
    if (verdict !== "none") break;
    await sleep(4000);
  }
  const mx = /MX Score\s+(\d+)/.exec(text)?.[1], word = /^(Trustworthy|Suspicious|Unreliable)\s*$/m.exec(text)?.[1];
  const get = (k) => new RegExp(`^${k}\\s*\\n([^\\n]+)`, "m").exec(text)?.[1].trim();
  const row = { n, variant, seed, verdict, word, mx, screen: get("Resolution"), gpu: get("GPU")?.slice(0, 60), cores: get("Hardware Concurrency"), mem: get("Device Memory"), canvas: get("Canvas")?.slice(9, 25), audio: get("Audio"), webgl: get("WebGL") };
  rows.push(row); log(`VISIT ${JSON.stringify(row)}`);
  writeFileSync(join(OUT, "visits.json"), JSON.stringify(rows, null, 1));
  await browser.stop();
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 700 }); } catch {}
}
log("done"); process.exit(0);
