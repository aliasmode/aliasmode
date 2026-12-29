import { expect, test } from "bun:test";
import { createServer, type RequestListener } from "node:http";
import {
  callFirefoxOwner,
  firefoxEndpoint,
  firefoxOwnerReady,
  readReady,
  forgetFirefoxOwner,
  keepFirefoxWorkerReady,
  reserveFirefoxOwner,
  startFirefoxOwner,
  type FirefoxOwner,
} from "./firefox-runtime.ts";
import { captureFingerprint } from "./fingerprint-capture.ts";
import { runPlaywrightWorker } from "./playwright-runtime.ts";
import { camouEnvironment, downloadsDirectory, firefoxLaunchOptions, reserveDownloadPath, saveDownload, saveFirefoxDownloads, zoneIdentifier, observedFirefoxCaptureUrl, trackFirefoxPages, waitForProfileUnlocked } from "./firefox-worker.mjs";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function ownerServer(handler: RequestListener) {
  const server = createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("test server did not bind");
  const owner: FirefoxOwner = {
    endpoint: `http://127.0.0.1:${address.port}/`,
    token: "private-owner-token",
    generation: "generation-1",
    pid: 12,
    browserPid: 34,
  };
  return { server, owner };
}

test("a Firefox start uses the waiting worker, and the next start gets a new one", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aliasmode-spare-worker-"));
  const executablePath = join(dir, "firefox");
  writeFileSync(executablePath, "not a browser", { mode: 0o755 });
  const executableSha256 = createHash("sha256").update("not a browser").digest("hex");
  // The app always has its server running. With nothing that runs, Bun on Windows misses the end of a waiting worker.
  const running = setInterval(() => {}, 1000);
  const start = async () => {
    const reservation = await reserveFirefoxOwner();
    let spawned: FirefoxOwner | undefined;
    const exit = Promise.withResolvers<string>();
    const failed = await startFirefoxOwner(
      { profileId: "p", executablePath, executableSha256, userDataDir: join(dir, "data"), config: {}, headless: true, timeoutMs: 20_000 },
      { reservation, onSpawn: (owner) => { spawned = owner; }, onExit: ({ stderrTail }) => exit.resolve(stderrTail) },
    ).then(() => false, () => true);
    expect(failed).toBe(true);
    // The worker had the request: it tried to start the browser and says why that failed.
    expect((await exit.promise).trim()).not.toBe("");
    return { spare: spawned!.generation !== reservation.generation, generation: spawned!.generation, endpoint: spawned!.endpoint === reservation.endpoint };
  };
  expect(await start()).toMatchObject({ spare: false, endpoint: true });
  const stop = keepFirefoxWorkerReady(true);
  try {
    const first = await start();
    const second = await start();
    expect([first.spare, first.endpoint, second.spare, second.endpoint]).toEqual([true, true, true, true]);
    expect(second.generation).not.toBe(first.generation);
    // A browser gets the worker's environment, so a worker from before a change is not used.
    process.env.SPARE_WORKER_TEST = "changed";
    expect((await start()).spare).toBe(false);
  } finally {
    delete process.env.SPARE_WORKER_TEST;
    stop();
  }
  expect((await start()).spare).toBe(false);
  clearInterval(running);
}, 60_000);

test("a waiting Firefox worker takes its request while the pipe stays open, and ends when the app closes it", async () => {
  const spawnWorker = () => Bun.spawn(["node", join(import.meta.dir, "firefox-worker.mjs"), "--aliasmode-firefox-owner=g"], { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  const open = spawnWorker();
  open.stdin.write("{}\n");
  open.stdin.flush();
  expect(JSON.parse(await new Response(open.stdout).text())).toMatchObject({ ok: false, error: { code: "invalid_request" } });
  await open.exited;
  const idle = spawnWorker();
  idle.stdin.end();
  expect(await idle.exited).toBe(1);
}, 30_000);

test("a crashed Firefox tab never reads as a closed last window", () => {
  // As Playwright does: a crashed page emits "crash", then leaves the context's page list.
  const context = Object.assign(new EventEmitter(), { list: [] as EventEmitter[], pages() { return this.list; } });
  const first = new EventEmitter();
  context.list.push(first);
  const hasPages = trackFirefoxPages(context);
  expect(hasPages()).toBe(true);
  const second = new EventEmitter();
  context.list.push(second);
  context.emit("page", second);
  // The user closes a tab: one page is left.
  context.list = [first];
  expect(hasPages()).toBe(true);
  // The last tab's content process crashes: the tab still shows in its window.
  first.emit("crash");
  context.list = [];
  expect(hasPages()).toBe(true);

  const closed = Object.assign(new EventEmitter(), { list: [new EventEmitter()], pages() { return this.list; } });
  const closedHasPages = trackFirefoxPages(closed);
  closed.list = [];
  expect(closedHasPages()).toBe(false);
});

test("Firefox owner passes native proxy preferences", () => {
  const proxy = { server: "http://proxy.example:8080" };
  expect(firefoxLaunchOptions({ executablePath: "firefox.exe", proxy })).toMatchObject({
    executablePath: "firefox.exe",
    viewport: null,
    proxy,
    firefoxUserPrefs: {
      "media.peerconnection.ice.proxy_only": true,
      "media.peerconnection.ice.default_address_only": true,
      // Behind a proxy no DNS query leaves this computer, and Firefox's own requests never go around a failed proxy.
      "network.dns.native_https_query": false,
      "network.proxy.failover_direct": false,
      // Response bodies and WebSocket frames for Playwright stay off until a script or MCP client attaches.
      "juggler.networkDetail": false,
    },
  });
  expect(firefoxLaunchOptions({ executablePath: "firefox.exe", proxy })).not.toHaveProperty("firefoxUserPrefs.browser.startup.page");
  // Pages follow the computer's colour scheme and contrast, never Playwright's light defaults.
  expect(firefoxLaunchOptions({ executablePath: "firefox.exe" })).toMatchObject({
    colorScheme: null, reducedMotion: null, forcedColors: null, contrast: null,
  });
  // A stored graphics identity keeps WebGL on, so the same card shows on every computer.
  expect(firefoxLaunchOptions({ executablePath: "firefox.exe", config: { "webGl:vendor": "Google Inc. (Intel)" } }).firefoxUserPrefs)
    .toMatchObject({ "webgl.force-enabled": true });
  expect(firefoxLaunchOptions({ executablePath: "firefox.exe", config: {} }).firefoxUserPrefs).not.toHaveProperty("webgl.force-enabled");
  expect(firefoxLaunchOptions({ executablePath: "firefox.exe" }).firefoxUserPrefs).toEqual({
    "media.peerconnection.ice.default_address_only": true,
    "juggler.networkDetail": false,
    "ui.prefersReducedMotion": 0,
  });
});

test("Firefox owner sends the config and ASCII-only startup preferences in chunks and drops stale ones", () => {
  const saved = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith("CAMOU_")));
  const chunks = (name: string) => Object.keys(process.env).filter((key) => key.startsWith(`${name}_`)).sort((a, b) => Number(a.split("_")[2]) - Number(b.split("_")[2]))
    .map((key) => process.env[key]!).join("");
  try {
    process.env.CAMOU_PREFS_3 = "stale";
    const config = { voices: Array.from({ length: 120 }, (_, i) => ({ name: `Amélie ${i}`, lang: "fr-CA" })) };
    camouEnvironment(config, { "intl.locale.requested": "fr-CA", label: "Zoë" });
    expect(chunks("CAMOU_CONFIG")).toMatch(/^[\x00-\x7f]*$/);
    expect(JSON.parse(chunks("CAMOU_CONFIG"))).toEqual(config);
    expect(process.env.CAMOU_CONFIG_2).toBeString();
    const prefs = chunks("CAMOU_PREFS");
    expect(prefs).toMatch(/^[\x00-\x7f]*$/);
    expect(JSON.parse(prefs)).toEqual({ "intl.locale.requested": "fr-CA", label: "Zoë" });
    expect(process.env.CAMOU_PREFS_3).toBeUndefined();
    camouEnvironment({}, undefined);
    expect(Object.keys(process.env).filter((key) => key.startsWith("CAMOU_PREFS"))).toEqual([]);
  } finally {
    for (const key of Object.keys(process.env)) if (key.startsWith("CAMOU_")) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test("Firefox owner keeps only web addresses in its capture history", () => {
  expect(observedFirefoxCaptureUrl("http://aliasmode-fixture.test:8080/first")?.origin).toBe("http://aliasmode-fixture.test:8080");
  expect(observedFirefoxCaptureUrl("about:blank")).toBeUndefined();
});

test("Firefox owner preserves pre-readiness worker error codes", () => {
  const error = (() => {
    try {
      firefoxOwnerReady({ version: 1, ok: false, error: { code: "runtime_unavailable" } });
    } catch (failure) {
      return failure;
    }
  })();
  expect(error).toMatchObject({ name: "FirefoxOwnerError", code: "runtime_unavailable", message: "Firefox owner failed before ready" });
});

test("a cancelled Firefox start ends its worker instead of waiting for it", async () => {
  const start = () => {
    let kills = 0;
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill: () => { kills++; return true; } });
    return { child: child as any, kills: () => kills };
  };
  const waiting = start();
  const cancel = new AbortController();
  const ready = readReady(waiting.child, 60_000, cancel.signal);
  expect(waiting.kills()).toBe(0);
  cancel.abort();
  await expect(ready).rejects.toThrow("Firefox start was cancelled");
  expect(waiting.kills()).toBe(1);

  const late = start();
  await expect(readReady(late.child, undefined, cancel.signal)).rejects.toThrow("Firefox start was cancelled");
  expect(late.kills()).toBe(1);

  // A browser that was ready before the cancel stays: the launcher closes it cleanly.
  const started = start();
  const later = new AbortController();
  const owner = readReady(started.child, undefined, later.signal);
  const result = { endpoint: "http://127.0.0.1:1234/", generation: "generation-1", pid: 12, browserPid: 34 };
  started.child.stdout.emit("data", `${JSON.stringify({ version: 1, ok: true, result })}\n`);
  await owner;
  later.abort();
  expect(started.kills()).toBe(0);
});

test("Firefox owner endpoints are opaque and route worker operations privately", async () => {
  let authorization = "";
  let request: any;
  const { server, owner } = await ownerServer(async (incoming, response) => {
    authorization = incoming.headers.authorization ?? "";
    request = JSON.parse(await new Response(incoming as any).text());
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ version: 1, ok: true, result: { injected: true } }));
  });
  try {
    const endpoint = firefoxEndpoint(owner);
    expect(endpoint).toBe(`firefox://127.0.0.1:${new URL(owner.endpoint).port}/generation-1`);
    expect(endpoint).not.toContain(owner.token);
    await expect(runPlaywrightWorker<{ injected: boolean }>("ensure-cookies", {
      endpoint,
      cookies: [],
    })).resolves.toEqual({ injected: true });
    expect(authorization).toBe(`Bearer ${owner.token}`);
    expect(request).toEqual({
      version: 1,
      operation: "ensure-cookies",
      payload: { endpoint, cookies: [], ownerGeneration: owner.generation },
    });
  } finally {
    forgetFirefoxOwner(owner);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("the start check of an empty Firefox page gets the hashes that a secure page gives", async () => {
  // An empty page has no crypto.subtle, so the probe returns the text itself.
  const { server, owner } = await ownerServer((_incoming, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ version: 1, ok: true, result: { platform: "Win32", canvasHash: "raw:data:image/png;base64,AA", audioHash: "raw:124.5" } }));
  });
  try {
    const hash = (text: string) => createHash("sha256").update(text).digest("hex");
    expect(await captureFingerprint(firefoxEndpoint(owner))).toEqual({
      platform: "Win32", canvasHash: hash("data:image/png;base64,AA"), audioHash: hash("124.5"),
    });
  } finally {
    forgetFirefoxOwner(owner);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("Firefox owner forwards RPC details to worker callers", async () => {
  const { server, owner } = await ownerServer((_incoming, response) => {
    response.writeHead(400, { "content-type": "application/json" });
    response.end(JSON.stringify({
      version: 1,
      ok: false,
      error: { code: "operation_failed", message: "capture failed", details: { operation: "origin_storage", outcome: "failure" } },
    }));
  });
  try {
    const endpoint = firefoxEndpoint(owner);
    const error = await runPlaywrightWorker("session-capture", { endpoint, captureSeed: { origins: [] } })
      .then(() => null, (failure) => failure);
    expect(error).toMatchObject({
      code: "operation_failed",
      details: { operation: "origin_storage", outcome: "failure" },
    });
  } finally {
    forgetFirefoxOwner(owner);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("Firefox owner honors caller-provided RPC timeouts", async () => {
  const { server, owner } = await ownerServer(() => {});
  try {
    const endpoint = firefoxEndpoint(owner);
    const error = await runPlaywrightWorker("session-capture", {
      endpoint,
      captureSeed: { origins: [] },
    }, { timeoutMs: 1 }).then(() => null, (failure) => failure);
    expect(error).toMatchObject({ code: "timeout" });
    await expect(callFirefoxOwner(owner, "status", {}, { timeoutMs: 1 })).rejects.toMatchObject({ code: "timeout" });
  } finally {
    forgetFirefoxOwner(owner);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("Firefox owner reservations keep tokens out of their endpoint", async () => {
  const reservation = await reserveFirefoxOwner();
  expect(reservation.endpoint).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
  expect(reservation.endpoint).not.toContain(reservation.token);
  expect(reservation.generation).not.toContain(reservation.token);
});

test("downloads go to the XDG or home Downloads folder", () => {
  const home = mkdtempSync(join(tmpdir(), "dl-home-"));
  expect(downloadsDirectory({}, home, "linux")).toBe(join(home, "Downloads"));
  mkdirSync(join(home, ".config"));
  writeFileSync(join(home, ".config", "user-dirs.dirs"), '# x\nXDG_DOWNLOAD_DIR="$HOME/Telechargements"\n');
  expect(downloadsDirectory({}, home, "linux")).toBe(join(home, "Telechargements"));
  writeFileSync(join(home, ".config", "user-dirs.dirs"), 'XDG_DOWNLOAD_DIR="$HOME/"\n');
  expect(downloadsDirectory({}, home, "linux")).toBe(join(home, "Downloads"));
  expect(downloadsDirectory({}, home, "win32")).toBe(join(home, "Downloads"));
  expect(downloadsDirectory({ XDG_CONFIG_HOME: join(home, "none") }, home, "linux")).toBe(join(home, "Downloads"));
});

test("a download keeps its name and never overwrites a file", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "dl-")), "Downloads");
  expect(reserveDownloadPath(dir, "a.tar.gz")).toBe(join(dir, "a.tar.gz"));
  expect(reserveDownloadPath(dir, "a.tar.gz")).toBe(join(dir, "a.tar (1).gz"));
  expect(reserveDownloadPath(dir, "../../etc/a.tar.gz")).toBe(join(dir, "a.tar (2).gz"));
  expect(reserveDownloadPath(dir, "noext")).toBe(join(dir, "noext"));
  expect(reserveDownloadPath(dir, "noext")).toBe(join(dir, "noext (1)"));
  expect(reserveDownloadPath(dir, "")).toBe(join(dir, "download"));
});

test("firefox downloads are saved for existing and new pages", async () => {
  const home = mkdtempSync(join(tmpdir(), "dl-save-"));
  {
    const first = new EventEmitter();
    const context = Object.assign(new EventEmitter(), { pages: () => [first] });
    saveFirefoxDownloads(context, () => join(home, "Downloads"));
    const saved: string[] = [];
    const download = (name: string) => ({
      suggestedFilename: () => name,
      url: () => "https://example.test/f",
      saveAs: async (path: string) => { writeFileSync(path, name); saved.push(path); },
    });
    first.emit("download", download("one.txt"));
    const second = new EventEmitter();
    context.emit("page", second);
    second.emit("download", download("one.txt"));
    await Bun.sleep(50);
    expect(saved.length).toBe(2);
    expect(readFileSync(join(home, "Downloads", "one.txt"), "utf8")).toBe("one.txt");
    expect(existsSync(join(home, "Downloads", "one (1).txt"))).toBe(true);
  }
});

test("a failed download leaves no file in the Downloads folder", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "dl-fail-")), "Downloads");
  const failing = {
    suggestedFilename: () => "x.zip",
    url: () => "",
    saveAs: async (path: string) => { writeFileSync(path, "partial"); throw new Error("canceled"); },
  };
  await saveDownload(failing, () => dir);
  expect(readdirSync(dir)).toEqual([]);
});

test("the Zone.Identifier mark names the source", () => {
  expect(zoneIdentifier("https://a.test/f")).toBe("[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=https://a.test/f\r\n");
  expect(zoneIdentifier("blob:https://a.test/1")).toContain("HostUrl=about:internet");
});

test("a worker exit is logged with its code, signal and last stderr lines", async () => {
  const { firefoxOwnerExitLine } = await import("./firefox-runtime.ts");
  const line = firefoxOwnerExitLine({ code: 1, signal: null, stderrTail: "a\nb\nError: boom\n" });
  expect(line).toContain("code=1");
  expect(line).toContain("signal=none");
  expect(line).toContain("Error: boom");
  expect(firefoxOwnerExitLine({ code: null, signal: "SIGKILL", stderrTail: "" })).toBe("Firefox owner exited code=none signal=SIGKILL");
});

test("a Windows Firefox start waits for a closing instance's profile lock and fails fast when it stays held", async () => {
  const { chmodSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "aliasmode-lock-"));
  try {
    await waitForProfileUnlocked(dir, { platform: "win32", timeoutMs: 50 }); // no lock file: free
    const lock = join(dir, "parent.lock");
    writeFileSync(lock, "");
    chmodSync(lock, 0o000); // stands in for Windows' EBUSY: the open fails while the lock is held
    if (process.getuid?.() === 0) return;
    await waitForProfileUnlocked(dir, { platform: "linux", timeoutMs: 50 }); // other systems do not wait
    await expect(waitForProfileUnlocked(dir, { platform: "win32", timeoutMs: 100, intervalMs: 20 })).rejects.toThrow();
    const released = waitForProfileUnlocked(dir, { platform: "win32", timeoutMs: 5_000, intervalMs: 20 });
    setTimeout(() => chmodSync(lock, 0o600), 100);
    await released;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reserves a port that the system does not hand out by itself", async () => {
  const ports = await Promise.all(Array.from({ length: 5 }, async () => Number(new URL((await reserveFirefoxOwner()).endpoint).port)));
  for (const port of ports) expect(port >= 21_000 && port < 32_000).toBe(true);
});
