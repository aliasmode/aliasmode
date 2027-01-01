import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, createReadStream, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { rename, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MAX_BYTES, VERSION, operatePersistentContext, pageAnswer } from "./playwright-worker.mjs";
import { createHand } from "./human-input.mjs";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const require = createRequire(import.meta.url);
const ERROR_MESSAGES = {
  invalid_request: "Firefox owner request is invalid",
  invalid_response: "Firefox owner response is invalid",
  operation_failed: "Firefox owner operation failed",
  runtime_unavailable: "Firefox owner runtime is unavailable",
  timeout: "Firefox owner operation timed out",
};

function typed(code, details) {
  const error = new Error(ERROR_MESSAGES[code] || ERROR_MESSAGES.operation_failed);
  error.code = code;
  if (details) error.details = details;
  return error;
}

async function sha256File(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function isLoopbackEndpoint(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:"
      && (url.hostname === "127.0.0.1" || url.hostname === "::1")
      && !!url.port
      && url.pathname === "/";
  } catch {
    return false;
  }
}

function validConfig(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

export function observedFirefoxCaptureUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return url;
  } catch {}
}

function setChunkedEnv(name, serialized) {
  for (const key of Object.keys(process.env)) {
    if (new RegExp(`^${name}(?:_\\d+)?$`, "i").test(key)) delete process.env[key];
  }
  for (let offset = 0; offset < serialized.length; offset += 2047) {
    process.env[`${name}_${Math.floor(offset / 2047) + 1}`] = serialized.slice(offset, offset + 2047);
  }
}

/** JSON with every non-ASCII character escaped, as Python's json.dumps writes it. */
function asciiJson(value) {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/**
 * The engine config (CAMOU_CONFIG_n) and its startup preferences (CAMOU_PREFS_n) as ASCII-only
 * JSON: the engine reads the preferences through the ANSI code page on Windows, and a chunk
 * boundary can never split a character (a profile name can hold an emoji).
 */
export function camouEnvironment(config, prefs) {
  setChunkedEnv("CAMOU_CONFIG", asciiJson(config));
  setChunkedEnv("CAMOU_PREFS", prefs && Object.keys(prefs).length ? asciiJson(prefs) : "");
}

async function readConfig() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > MAX_BYTES) throw typed("invalid_request");
    chunks.push(chunk);
    if (chunk.includes(10)) break;
  }
  let input;
  try { input = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw typed("invalid_request"); }
  if (input?.version !== VERSION
    || typeof input.profileId !== "string" || !input.profileId
    || typeof input.executablePath !== "string" || !input.executablePath
    || typeof input.executableSha256 !== "string" || !/^[a-f0-9]{64}$/.test(input.executableSha256)
    || typeof input.userDataDir !== "string" || !input.userDataDir
    || !validConfig(input.config)
    || (input.prefs !== undefined && !validConfig(input.prefs))
    || (input.fontconfigFile !== undefined && (typeof input.fontconfigFile !== "string" || !input.fontconfigFile))
    || (input.timezone !== undefined && (typeof input.timezone !== "string" || !input.timezone))
    || (input.shaderCache !== undefined && (typeof input.shaderCache !== "string" || !input.shaderCache))
    || !input.owner || !isLoopbackEndpoint(input.owner.endpoint)
    || typeof input.owner.token !== "string" || !input.owner.token
    || typeof input.owner.generation !== "string" || !input.owner.generation
    || (input.proxy !== undefined && (!validConfig(input.proxy) || typeof input.proxy.server !== "string" || !input.proxy.server))
    || (input.args !== undefined && (!Array.isArray(input.args) || input.args.some((arg) => typeof arg !== "string")))
    || (input.headless !== undefined && typeof input.headless !== "boolean")) {
    throw typed("invalid_request");
  }
  return input;
}

function sameToken(expected, actual) {
  if (typeof actual !== "string") return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readRequest(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_BYTES) throw typed("invalid_request");
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw typed("invalid_request"); }
  if (value?.version !== VERSION || typeof value.operation !== "string" || !value.payload || typeof value.payload !== "object") {
    throw typed("invalid_request");
  }
  return value;
}

function powerShellLiteral(value) {
  return `'${value.replace(/'/g, "''")}'`;
}

async function browserPidOf(context, input) {
  const serverBrowser = context?._connection?.toImpl?.(context)?._browser;
  const serverProcess = serverBrowser?.options?.browserProcess?.process;
  if (Number.isSafeInteger(serverProcess?.pid) && serverProcess.pid > 0) return serverProcess.pid;
  const browser = context.browser?.();
  const launched = typeof browser?.process === "function"
    ? browser.process()
    : browser?._process ?? browser?._browserProcess;
  if (Number.isSafeInteger(launched?.pid) && launched.pid > 0) return launched.pid;
  if (process.platform !== "win32") throw typed("runtime_unavailable");
  const executable = powerShellLiteral(input.executablePath);
  const directory = powerShellLiteral(input.userDataDir);
  const command = `$exe = ${executable}; $directory = ${directory}; $profile = '(?i)(?:^|\\s)-profile\\s+(?:"' + [regex]::Escape($directory) + '"|' + [regex]::Escape($directory) + ')(?=\\s|$)'; Get-CimInstance Win32_Process -Filter "ParentProcessId = ${process.pid}" | Where-Object { $_.ExecutablePath -ieq $exe -and $_.CommandLine -match $profile } | Select-Object -First 1 -ExpandProperty ProcessId`;
  try {
    const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], { windowsHide: true });
    const pid = Number(String(stdout).trim());
    if (Number.isSafeInteger(pid) && pid > 0) return pid;
  } catch {}
  throw typed("runtime_unavailable");
}

function responseBody(response) {
  const body = JSON.stringify(response);
  if (Buffer.byteLength(body) <= MAX_BYTES) return body;
  return JSON.stringify({ version: VERSION, ok: false, error: { code: "operation_failed", message: ERROR_MESSAGES.operation_failed } });
}

function send(response, status, body) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(body);
}

// The engine copies every response body and every WebSocket frame for Playwright, which made
// WebSocket-heavy sites (Telegram Web) several times slower. The app reads neither; a script or MCP
// client may, so the owner turns this on while one is attached (Browser.setNetworkDetail).
const NETWORK_DETAIL_OFF = { "juggler.networkDetail": false };

export function firefoxLaunchOptions(input) {
  // A stored graphics identity must show on every computer, also where the browser would turn WebGL off.
  const everywhere = {
    ...NETWORK_DETAIL_OFF,
    ...(input.config?.["webGl:vendor"] ? { "webgl.force-enabled": true } : {}),
    // A Windows server has its animations off, so every profile there told pages that it wants less motion.
    "ui.prefersReducedMotion": 0,
  };
  return {
    executablePath: input.executablePath,
    viewport: null,
    // Pages see the computer's colour scheme, contrast and forced colours, as in stock Firefox.
    // Playwright otherwise emulates light, no-preference and none in every page; null ("no-override")
    // leaves them to the system, as upstream Camoufox's STOCK_MEDIA_DEFAULTS do.
    colorScheme: null,
    reducedMotion: null,
    forcedColors: null,
    contrast: null,
    ...(input.proxy ? {
      proxy: input.proxy,
      firefoxUserPrefs: {
        "media.peerconnection.ice.proxy_only": true,
        "media.peerconnection.ice.default_address_only": true,
        // A plain http:// page made Firefox ask this computer's DNS for the site's HTTPS record before
        // the page's proxy was known (HTTPS-First's background check). Behind a proxy Firefox uses no
        // such record, so it asks for none.
        "network.dns.native_https_query": false,
        // When the proxy fails, Firefox's own update, Widevine and OpenH264 requests fail too, instead
        // of going around it. Only Firefox's own requests can go around a proxy; a page's never do.
        "network.proxy.failover_direct": false,
        ...everywhere,
      },
    } : {
      // No proxy: keep WebRTC on the default route so a system VPN's IP is used, not the real NIC.
      firefoxUserPrefs: { "media.peerconnection.ice.default_address_only": true, ...everywhere },
    }),
    ...(input.headless === undefined ? {} : { headless: input.headless }),
    ...(input.args ? { args: input.args } : {}),
  };
}

/** The user's Downloads folder: XDG_DOWNLOAD_DIR on Linux, else ~/Downloads. */
export function downloadsDirectory(env = process.env, home = homedir(), platform = process.platform) {
  if (platform === "linux") {
    try {
      const config = env.XDG_CONFIG_HOME || join(home, ".config");
      const line = readFileSync(join(config, "user-dirs.dirs"), "utf8").match(/^\s*XDG_DOWNLOAD_DIR="([^"\n]+)"/m);
      if (line) {
        const raw = line[1];
        const dir = /^\$HOME(\/|$)/.test(raw) ? join(home, raw.slice(5)) : raw;
        if (isAbsolute(dir) && resolve(dir) !== resolve(home)) return dir;
      }
    } catch {}
  }
  return join(home, "Downloads");
}

/** A free path in `dir` for `name`, as "name (1).ext" when taken. The empty file reserves the name. */
export function reserveDownloadPath(dir, name) {
  mkdirSync(dir, { recursive: true });
  const safe = basename(String(name || "").replace(/\\/g, "/")) || "download";
  const ext = extname(safe);
  const stem = ext ? safe.slice(0, -ext.length) : safe;
  for (let i = 0; ; i++) {
    const path = join(dir, i ? `${stem} (${i})${ext}` : safe);
    try { writeFileSync(path, "", { flag: "wx" }); return path; }
    catch (error) { if (error?.code !== "EEXIST") throw error; }
  }
}

/** The NTFS "downloaded from the Internet" mark, as stock Firefox writes it. */
export function zoneIdentifier(url) {
  const host = /^https?:\/\//i.test(url || "") ? url : "about:internet";
  return `[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=${host}\r\n`;
}

// Windows and macOS warn before opening a file marked as downloaded; errors are not important.
async function markDownloaded(path, url) {
  try {
    if (process.platform === "win32") await writeFile(`${path}:Zone.Identifier`, zoneIdentifier(url));
    else if (process.platform === "darwin") {
      const stamp = Math.floor(Date.now() / 1000).toString(16);
      await promisify(execFile)("xattr", ["-w", "com.apple.quarantine", `0081;${stamp};AliasMode;`, path]);
    }
  } catch {}
}

// The engine saves downloads under a temporary name that goes away on close. Copy each one to the
// Downloads folder under its real name; script and MCP clients still receive the download event.
// The copy gets its real name only when whole, so a failed download leaves no file behind.
export async function saveDownload(download, directory = downloadsDirectory) {
  let path;
  try {
    path = reserveDownloadPath(directory(), download.suggestedFilename());
    await download.saveAs(`${path}.part`);
    await rename(`${path}.part`, path);
  } catch {
    if (path) await Promise.all([unlink(`${path}.part`), unlink(path)].map((job) => job.catch(() => {})));
    return;
  }
  await markDownloaded(path, download.url());
}

export function saveFirefoxDownloads(context, directory = downloadsDirectory) {
  const watch = (page) => page.on?.("download", (download) => { void saveDownload(download, directory); });
  for (const page of context.pages()) watch(page);
  context.on?.("page", watch);
}

/**
 * Whether the browser may still show a page. The engine drops a tab from the page list when its
 * content process crashes, yet the tab stays in its window (the crashed-tab page) and nothing adds it
 * back. After a crash an empty list is no proof that the user closed the last window, and the app
 * would close a browser the user still sees.
 */
export function trackFirefoxPages(context) {
  let crashed = false;
  const watch = (page) => page.once?.("crash", () => { crashed = true; });
  for (const page of context.pages()) watch(page);
  context.on?.("page", watch);
  return () => crashed || context.pages().length > 0;
}

/**
 * On Windows a running Firefox holds parent.lock open. A second Firefox on the same profile then
 * waits for the first without any error until the launch limit (180 s), which the app reports as
 * "cdp_readiness". An instance that is still closing frees the lock in seconds: wait for that, and
 * fail at once when it stays held.
 */
export async function waitForProfileUnlocked(directory, { platform = process.platform, timeoutMs = 20_000, intervalMs = 250 } = {}) {
  if (platform !== "win32") return;
  const path = join(directory, "parent.lock");
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { closeSync(openSync(path, "r+")); return; }
    catch (error) {
      if (error?.code !== "EBUSY" && error?.code !== "EPERM" && error?.code !== "EACCES") return;
      if (Date.now() >= deadline) throw typed("operation_failed");
      await new Promise((done) => setTimeout(done, intervalMs));
    }
  }
}

async function launchOwner(input, driver) {
  if (await sha256File(input.executablePath) !== input.executableSha256) throw typed("operation_failed");
  camouEnvironment(input.config, input.prefs);
  // Firefox reads its font settings through fontconfig, from this file in every process.
  if (input.fontconfigFile) process.env.FONTCONFIG_FILE = input.fontconfigFile;
  if (input.timezone) process.env.TZ = input.timezone;
  // macOS then gives every process of this Firefox the folder of that name inside its own three for the user.
  if (input.shaderCache) process.env.DIRHELPER_USER_DIR_SUFFIX = input.shaderCache;
  // Fontconfig chooses serif, sans-serif and monospace by the language of the computer: all profiles on a
  // Japanese Linux had the same Japanese fonts. The profile's own language decides.
  if (process.platform === "linux") {
    process.env.FC_LANG = input.prefs?.["intl.locale.requested"] ?? "en-US";
    // The graphics driver's own cache, as driverCacheEnv in launcher.ts does for Chromium.
    const driverCache = join(input.userDataDir, "driver-shader-cache");
    mkdirSync(driverCache, { recursive: true });
    process.env.MESA_SHADER_CACHE_DIR = process.env.__GL_SHADER_DISK_CACHE_PATH = driverCache;
  }
  process.env.ALIASMODE_FIREFOX_SESSION_GENERATION = input.sessionGeneration ?? input.owner.generation;
  let runtime;
  try { runtime = await driver; } catch { throw typed("runtime_unavailable"); }
  if (!runtime.firefox) throw typed("runtime_unavailable");
  await waitForProfileUnlocked(input.userDataDir);
  try {
    return await runtime.firefox.launchPersistentContext(input.userDataDir, firefoxLaunchOptions(input));
  } catch (error) {
    const lines = String(error?.message ?? error).split("\n").map((line) => line.trim()).filter((line) => line && !line.includes("<launching>"));
    throw Object.assign(typed("operation_failed"), { reason: [lines[0], ...lines.slice(1).slice(-4)].join("\n") });
  }
}

/** A spare worker can wait for hours. It ends with the app, also when another process holds a copy of its input pipe. */
function endWithApp() {
  const app = process.ppid;
  const timer = setInterval(() => {
    try {
      if (process.ppid === app) { process.kill(app, 0); return; }
    } catch (error) { if (error?.code !== "ESRCH") return; }
    process.exit(0);
  }, 5_000);
  return () => clearInterval(timer);
}

async function run() {
  // Load the driver before the request is here: this is most of the time that a worker needs.
  const driver = import(pathToFileURL(join(ROOT, "node_modules", "playwright-core", "index.mjs")).href);
  driver.catch(() => {});
  const requested = endWithApp();
  const input = await readConfig().finally(requested);
  if (!process.argv.includes(`--aliasmode-firefox-owner=${input.owner.generation}`)) throw typed("invalid_request");
  const context = await launchOwner(input, driver);
  const browser = context.browser?.();
  let browserPid;
  try { browserPid = await browserPidOf(context, input); }
  catch (error) { await context.close().catch(() => {}); throw error; }
  const pageIds = new WeakMap();
  let nextPageId = 1;
  const observedOrigins = new Set();
  // Closed-origin storage last read by capture; a page load of that origin invalidates it.
  const storageCache = new Map();
  let observedTelegramClient;
  const observeUrl = (value) => {
    const url = observedFirefoxCaptureUrl(value);
    if (!url) return;
    observedOrigins.add(url.origin);
    storageCache.delete(url.origin);
    if (url.origin === "https://web.telegram.org") {
      if (url.pathname === "/a" || url.pathname.startsWith("/a/")) observedTelegramClient = "a";
      if (url.pathname === "/k" || url.pathname.startsWith("/k/")) observedTelegramClient = "k";
    }
  };
  const observePage = (page) => {
    try { observeUrl(page.url()); } catch {}
    // Only the page itself counts. An embedded frame has its own partitioned storage, and a capture
    // of its origin would open a window for it at every checkpoint.
    page.on?.("framenavigated", (frame) => {
      try { if (frame === page.mainFrame()) observeUrl(frame.url()); } catch {}
    });
  };
  for (const page of context.pages()) observePage(page);
  context.on?.("page", observePage);
  const hasPages = trackFirefoxPages(context);
  saveFirefoxDownloads(context);
  let official;
  let sync;
  let closed = false;
  let closing = false;
  let queue = Promise.resolve();
  const pageTargets = () => context.pages().map((page) => {
    let id = pageIds.get(page);
    if (!id) { id = `page-${nextPageId++}`; pageIds.set(page, id); }
    let url = "";
    try { url = page.url(); } catch {}
    return { id, url };
  });
  let playwrightServer;
  let playwrightEndpoint;
  // Clients connected to the Playwright server. The Local API hands its URL out on every start,
  // so full network detail follows connected clients, not the server's existence.
  let playwrightClients = 0;
  // Without a listener the driver answers a page's dialogs (alert, confirm, prompt, "leave page?") at once,
  // so the user never gets to. A connected script keeps the driver's own behaviour, as in Chromium.
  const leaveToUser = () => {};
  const updateDialogs = () => {
    context.off?.("dialog", leaveToUser);
    if (!playwrightClients) context.on?.("dialog", leaveToUser);
  };
  updateDialogs();
  // An engine before the lean network build does not know the method; it keeps full detail.
  const updateNetworkDetail = () => context?._connection?.toImpl?.(context)?._browser?.session
    ?.send("Browser.setNetworkDetail", { enabled: !!(official || playwrightClients) })
    .catch(() => {});
  const closeOfficial = async () => {
    const current = official;
    official = undefined;
    await current?.client.close().catch(() => {});
    await current?.server.close().catch(() => {});
    if (current) await updateNetworkDetail();
  };
  const closePlaywrightServer = async () => {
    const current = playwrightServer;
    playwrightServer = undefined;
    playwrightEndpoint = undefined;
    playwrightClients = 0;
    updateDialogs();
    try {
      await current?.close();
    } finally {
      if (current) await updateNetworkDetail();
    }
  };
  const initializePlaywrightServer = async () => {
    if (playwrightEndpoint) return playwrightEndpoint;
    const serverContext = context?._connection?.toImpl?.(context);
    const serverBrowser = serverContext?._browser;
    if (!serverBrowser) throw typed("runtime_unavailable");
    let PlaywrightServer;
    try { ({ PlaywrightServer } = require(join(ROOT, "node_modules", "playwright-core", "lib", "remote", "playwrightServer.js"))); }
    catch { throw typed("runtime_unavailable"); }
    const bridge = new PlaywrightServer({
      mode: "launchServerShared",
      path: `/${randomBytes(32).toString("hex")}`,
      maxConnections: Infinity,
      preLaunchedBrowser: serverBrowser,
    });
    try {
      playwrightEndpoint = await bridge.listen(0, "127.0.0.1");
      playwrightServer = bridge;
      bridge._wsServer?._wsServer?.on("connection", (ws) => {
        playwrightClients++;
        updateDialogs();
        void updateNetworkDetail();
        ws.once("close", () => {
          if (playwrightServer !== bridge) return;
          playwrightClients--;
          updateDialogs();
          void updateNetworkDetail();
        });
      });
      return playwrightEndpoint;
    } catch (error) {
      await bridge.close().catch(() => {});
      throw error;
    }
  };
  let server;
  const closeServer = () => !server
    ? Promise.resolve()
    : new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  const stopContext = async () => {
    if (closing) return;
    closing = true;
    closed = true;
    try {
      await closeOfficial();
      await closePlaywrightServer().catch(() => {});
      await context.close();
    } catch (error) {
      closing = false;
      closed = false;
      throw error;
    }
  };
  const shutdown = async () => {
    try {
      await stopContext();
    } finally {
      await closePlaywrightServer().catch(() => {});
      await closeServer().catch(() => {});
    }
  };
  const initializeOfficial = async () => {
    if (official) return official;
    // Loaded on first use: @playwright/mcp and the MCP SDK cost about 0.8 s at worker start.
    const { connectOfficial, nonClosingContext } = await import("./agent/playwright-proxy.mjs");
    official = await connectOfficial("aliasmode-firefox-owner", async () => nonClosingContext(context));
    await updateNetworkDetail();
    return official;
  };
  const operation = async (name, payload) => {
    if (closed) throw typed("runtime_unavailable");
    if (payload.ownerGeneration !== input.owner.generation) throw typed("runtime_unavailable");
    if (name === "session-capture") {
      const seed = payload.captureSeed;
      if (seed === undefined || (seed && typeof seed === "object" && !Array.isArray(seed) && Array.isArray(seed.origins))) {
        const origins = new Set([...(seed?.origins ?? []), ...(seed?.openTabsOnly ? [] : observedOrigins)]);
        payload = {
          ...payload,
          captureSeed: {
            ...(seed ?? {}),
            origins: [...origins],
            ...(seed?.telegramClient || !observedTelegramClient ? {} : { telegramClient: observedTelegramClient }),
          },
        };
      }
    }
    if (name === "close") return null;
    if (name === "synchronize") {
      sync ??= (await import("./synchronizer-worker.mjs")).createSyncOwner(context);
      return sync.handle(payload);
    }
    if (name === "status") return {
      generation: input.owner.generation,
      directory: input.userDataDir,
      executablePath: input.executablePath,
      pid: process.pid,
      browserPid,
      profileId: input.profileId,
      pageTargets: pageTargets(),
      hasPages: hasPages(),
    };
    if (name === "list-tabs") {
      const targets = pageTargets();
      return Promise.all(context.pages().map(async (page, index) => ({
        ...targets[index], title: await pageAnswer(page.title()).catch(() => ""),
      })));
    }
    if (name === "bring-to-front") {
      const pageFor = (target) => target && context.pages().find((item) => pageIds.get(item) === target.id);
      const targets = pageTargets();
      const pages = targets.map(pageFor).filter(Boolean);
      // Raising a page also selects its tab, so without a target raise the tab already shown.
      let page = payload.targetId ? pageFor(targets.find((item) => item.id === payload.targetId)) : undefined;
      if (!payload.targetId) {
        // A tab with an open dialog does not answer. When no other says that it is shown, it is the one.
        let silent;
        for (const candidate of pages) {
          const shown = pageAnswer(candidate.evaluate(() => document.visibilityState === "visible"));
          if (await shown.catch(() => { silent ??= candidate; return false; })) { page = candidate; break; }
        }
        page ??= silent ?? pages[0];
      }
      if (!page) throw typed("operation_failed");
      await page.bringToFront();
      return null;
    }
    if (name === "mcp-list") {
      const bridge = await initializeOfficial();
      return bridge.tools.filter((tool) => !/pdf/i.test(tool.name));
    }
    if (name === "mcp-call") {
      if (typeof payload.name !== "string" || /pdf/i.test(payload.name)) throw typed("invalid_request");
      const bridge = await initializeOfficial();
      if (!bridge.tools.some((tool) => tool.name === payload.name && !/pdf/i.test(tool.name))) throw typed("invalid_request");
      // While a tool runs, mouse moves and clicks are a hand's. Scripts that connect share this context.
      const own = context._connection?.toImpl?.(context);
      if (own) own.aliasmodeHand = createHand("firefox");
      try {
        return await bridge.client.callTool({ name: payload.name, arguments: payload.arguments ?? {} });
      } finally {
        if (own) delete own.aliasmodeHand;
      }
    }
    if (name === "detach") {
      await closeOfficial();
      return null;
    }
    if (name === "playwright-endpoint") return { endpoint: await initializePlaywrightServer() };
    if (name === "session-restore") storageCache.clear();
    return operatePersistentContext(browser, context, name, payload, { nativeStorage: true, storageCache });
  };

  server = createServer((request, response) => {
    void (async () => {
      if (request.method !== "POST" || request.url !== "/"
        || !sameToken(input.owner.token, request.headers.authorization?.replace(/^Bearer /, ""))) {
        send(response, 401, responseBody({ version: VERSION, ok: false, error: { code: "runtime_unavailable", message: ERROR_MESSAGES.runtime_unavailable } }));
        return;
      }
      try {
        const requestValue = await readRequest(request);
        // status only reads memory. Behind a capture (up to minutes) it timed out, and a running
        // browser read as gone. Every other operation runs one at a time.
        // The synchronizer's requests wait for the user's next action and must not hold up the rest.
        const direct = requestValue.operation === "status" || requestValue.operation === "synchronize";
        const runOperation = direct
          ? operation(requestValue.operation, requestValue.payload)
          : queue.then(() => operation(requestValue.operation, requestValue.payload));
        if (!direct) queue = runOperation.catch(() => {});
        const result = await runOperation;
        if (requestValue.operation === "close") {
          await stopContext();
          send(response, 200, responseBody({ version: VERSION, ok: true, result }));
          await closeServer();
          return;
        }
        send(response, 200, responseBody({ version: VERSION, ok: true, result }));
      } catch (error) {
        const code = ERROR_MESSAGES[error?.code] ? error.code : "operation_failed";
        send(response, 400, responseBody({ version: VERSION, ok: false, error: { code, message: ERROR_MESSAGES[code], ...(error?.details ? { details: error.details } : {}) } }));
      }
    })();
  });
  const address = new URL(input.owner.endpoint);
  try {
    const listen = (port) => new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, address.hostname, () => { server.off("error", reject); resolve(); });
    });
    await listen(Number(address.port)).catch((error) => {
      if (error?.code !== "EADDRINUSE" && error?.code !== "EACCES") throw error;
      return listen(0);
    });
    address.port = String(server.address().port);
  } catch (error) {
    await context.close().catch(() => {});
    throw error;
  }
  const ready = { version: VERSION, ok: true, result: { endpoint: address.href, pid: process.pid, browserPid, generation: input.owner.generation } };
  process.stdout.write(`${JSON.stringify(ready)}\n`);
  // An error nobody caught ends Node, and Firefox with it. The user's open browser is worth more than
  // one lost driver event: keep both, and leave the reason for the app's log.
  const keepOpen = (error) => console.error(`kept Firefox open after: ${String(error?.stack ?? error).split("\n").slice(0, 3).join("\n")}`);
  process.on("uncaughtException", keepOpen);
  process.on("unhandledRejection", keepOpen);
  browser?.once?.("disconnected", () => { if (!closing) void shutdown(); });
  context.once?.("close", () => { if (!closing) void shutdown(); });
}

if (process.argv.some((argument) => argument.startsWith("--aliasmode-firefox-owner="))) {
  try {
    await run();
  } catch (error) {
    const code = ERROR_MESSAGES[error?.code] ? error.code : "operation_failed";
    // The app logs stderr's last lines when the worker ends. Without this, a failed start has no reason there.
    console.error(error?.reason ?? String(error?.stack ?? error).split("\n").slice(0, 3).join("\n"));
    process.stdout.write(`${JSON.stringify({ version: VERSION, ok: false, error: { code, message: ERROR_MESSAGES[code] } })}\n`);
    process.exitCode = 1;
  }
}
