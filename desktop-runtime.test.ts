import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DESKTOP_PROTOCOL,
  DesktopCredentialBridge,
  ManagedDesktopRuntime,
  agentControlNonce,
  desktopHealthMetadata,
  desktopReadyRecord,
  isDesktopShutdownCommand,
} from "./desktop-runtime.ts";

const NONCE = "ab".repeat(32);

function admission(inFlight = 0, queued = 0): any {
  return { stats: () => ({ inFlight, queued }) };
}

test("desktop health metadata requires a nonce, version, and root", () => {
  expect(desktopHealthMetadata({}, undefined)).toBeNull();
  expect(desktopHealthMetadata({
    ALIASMODE_DESKTOP_NONCE: NONCE,
    ALIASMODE_DESKTOP_VERSION: "0.1.0-beta.1",
  }, "C:\\Users\\me\\AppData\\Roaming\\com.aliasmode.desktop")).toEqual({
    instance: NONCE,
    version: "0.1.0-beta.1",
    root: "C:\\Users\\me\\AppData\\Roaming\\com.aliasmode.desktop",
  });
  expect(() => desktopHealthMetadata({
    ALIASMODE_DESKTOP_NONCE: "not-a-nonce",
    ALIASMODE_DESKTOP_VERSION: "0.1.0-beta.1",
  }, "root")).toThrow("64 lowercase hexadecimal");
});

test("agent control uses a separate validated desktop nonce", () => {
  expect(agentControlNonce({})).toBeNull();
  expect(agentControlNonce({ ALIASMODE_AGENT_NONCE: NONCE })).toBe(NONCE);
  expect(() => agentControlNonce({ ALIASMODE_AGENT_NONCE: "invalid" }))
    .toThrow("ALIASMODE_AGENT_NONCE");
});

test("desktop readiness is emitted only for a valid owned port and pid", () => {
  expect(desktopReadyRecord(NONCE, 49_152, 42)).toEqual({
    protocol: DESKTOP_PROTOCOL,
    event: "ready",
    nonce: NONCE,
    pid: 42,
    port: 49_152,
  });
  expect(() => desktopReadyRecord(NONCE, 0, 42)).toThrow("port is invalid");
  expect(() => desktopReadyRecord(NONCE, 49_152, 0)).toThrow("pid is invalid");
});

test("desktop control accepts only the fixed nonce-bound shutdown command", () => {
  const valid = JSON.stringify({ protocol: DESKTOP_PROTOCOL, command: "shutdown", nonce: NONCE });
  expect(isDesktopShutdownCommand(valid, NONCE)).toBe(true);
  expect(isDesktopShutdownCommand(JSON.stringify({ protocol: DESKTOP_PROTOCOL, command: "shutdown", nonce: "cd".repeat(32) }), NONCE)).toBe(false);
  expect(isDesktopShutdownCommand(JSON.stringify({ protocol: DESKTOP_PROTOCOL, command: "run", nonce: NONCE }), NONCE)).toBe(false);
  expect(isDesktopShutdownCommand("not json", NONCE)).toBe(false);
});

test("desktop control gracefully shuts down when the parent stdin pipe closes", () => {
  const source = readFileSync(join(import.meta.dir, "cli.ts"), "utf8");
  expect(source).toContain('process.stdin.once("end", shutdown);');
  expect(source).toContain('process.stdin.once("close", shutdown);');
});

test("desktop Cloud automation API receives the shared Cloud browser lifecycle", () => {
  const source = readFileSync(join(import.meta.dir, "cli.ts"), "utf8");
  const cloudStart = source.indexOf('if (configuredMode.mode === "cloud")');
  const automationStart = source.indexOf("serveDesktopAutomationApi({", cloudStart);
  const automationEnd = source.indexOf("})", automationStart);
  const automationSetup = source.slice(automationStart, automationEnd);
  expect(automationSetup).toContain("cloudBrowser,");
});

test("desktop credential bridge waits for a nonce-bound parent acknowledgement", async () => {
  const output: string[] = [];
  const bridge = new DesktopCredentialBridge(NONCE, (line) => { output.push(line); });
  const stored = bridge.persistRefreshToken("rotated-refresh");
  const request = JSON.parse(output[0]!) as { request: number };
  expect(bridge.handleLine(JSON.stringify({
    protocol: DESKTOP_PROTOCOL,
    event: "credential-result",
    nonce: "cd".repeat(32),
    request: request.request,
    ok: true,
  }))).toBe(false);
  expect(bridge.handleLine(JSON.stringify({
    protocol: DESKTOP_PROTOCOL,
    event: "credential-result",
    nonce: NONCE,
    request: request.request,
    ok: true,
  }))).toBe(true);
  await stored;
});

test("desktop credential bridge surfaces Credential Manager rejection", async () => {
  const output: string[] = [];
  const bridge = new DesktopCredentialBridge(NONCE, (line) => { output.push(line); });
  const stored = bridge.persistRefreshToken("rotated-refresh");
  const request = JSON.parse(output[0]!) as { request: number };
  bridge.handleLine(JSON.stringify({
    protocol: DESKTOP_PROTOCOL,
    event: "credential-result",
    nonce: NONCE,
    request: request.request,
    ok: false,
  }));
  await expect(stored).rejects.toThrow("Credential Manager rejected");
});

test("desktop credential bridge clears refresh and device credentials", async () => {
  const output: string[] = [];
  const bridge = new DesktopCredentialBridge(NONCE, (line) => { output.push(line); });
  const cleared = bridge.clearCloudSessionCredentials();
  const refresh = JSON.parse(output[0]!) as { request: number; event: string; key: string };
  expect(refresh).toMatchObject({ event: "credential-delete", key: "refresh_token" });
  bridge.handleLine(JSON.stringify({
    protocol: DESKTOP_PROTOCOL,
    event: "credential-result",
    nonce: NONCE,
    request: refresh.request,
    ok: true,
  }));
  await Promise.resolve();
  const device = JSON.parse(output[1]!) as { request: number; event: string; key: string };
  expect(device).toMatchObject({ event: "credential-delete", key: "device_credential" });
  bridge.handleLine(JSON.stringify({
    protocol: DESKTOP_PROTOCOL,
    event: "credential-result",
    nonce: NONCE,
    request: device.request,
    ok: true,
  }));
  await cleared;
  expect(output.map((line) => JSON.parse(line).key)).toEqual(["refresh_token", "device_credential"]);
  expect(output.join("\n")).not.toContain("queue_encryption_key");
});

test("desktop credential bridge attempts both Cloud credential deletes after one rejection", async () => {
  const output: string[] = [];
  const bridge = new DesktopCredentialBridge(NONCE, (line) => { output.push(line); });
  const cleared = bridge.clearCloudSessionCredentials();
  expect(output).toHaveLength(2);
  const requests = output.map((line) => JSON.parse(line) as { request: number; key: string });
  for (const request of requests) {
    bridge.handleLine(JSON.stringify({
      protocol: DESKTOP_PROTOCOL,
      event: "credential-result",
      nonce: NONCE,
      request: request.request,
      ok: request.key === "device_credential",
    }));
  }
  await expect(cleared).rejects.toThrow("could not clear Cloud credentials");
  expect(requests.map((request) => request.key)).toEqual(["refresh_token", "device_credential"]);
  expect(output.join("\n")).not.toContain("queue_encryption_key");
});

test("desktop shutdown coalesces and closes both listeners before authoritative local launches", async () => {
  const events: string[] = [];
  const runtime = new ManagedDesktopRuntime({
    server: { stop: async () => { events.push("dashboard"); } },
    automationServer: { stop: async () => { events.push("automation"); } },
    admission: admission(),
    store: {
      listLaunches: () => [{ profileId: "one" }, { profileId: "two" }],
      close: () => { events.push("store"); },
    },
    launcher: { stop: async (id) => { events.push(`stop:${id}`); return true; } },
    stopInbox: () => { events.push("inbox"); },
  });

  const first = runtime.shutdown();
  const second = runtime.shutdown();
  expect(first).toBe(second);
  await first;
  expect(events.slice(0, 2).sort()).toEqual(["automation", "dashboard"]);
  expect(events.slice(2)).toEqual(["inbox", "stop:one", "stop:two", "store"]);
});

test("desktop shutdown stops script workers before browser capture and store close", async () => {
  const events: string[] = [];
  const runtime = new ManagedDesktopRuntime({
    server: { stop: async () => { events.push("server"); }, stopScripts: async () => { events.push("scripts"); } },
    admission: admission(),
    store: { listLaunches: () => [{ profileId: "one" }], close: () => { events.push("store"); } },
    launcher: { stop: async () => { events.push("browser"); return true; } },
  });
  await runtime.shutdown();
  expect(events).toEqual(["server", "scripts", "browser", "store"]);
});

test("desktop shutdown ends opens in progress before it waits for requests", async () => {
  const events: string[] = [];
  const gate = admission();
  const stats = gate.stats.bind(gate);
  let opening = true;
  gate.stats = () => ({ ...stats(), inFlight: opening ? 1 : 0 });
  const runtime = new ManagedDesktopRuntime({
    server: { stop: async () => { events.push("server"); } },
    admission: gate,
    store: { listLaunches: () => [], close: () => { events.push("store"); } },
    launcher: { stop: async () => true },
    cancelOpens: () => { events.push("cancel"); opening = false; },
  });
  await runtime.shutdown();
  expect(events).toEqual(["cancel", "server", "store"]);
});

test("desktop shutdown closes the browsers although a request and a script never end", async () => {
  const events: string[] = [];
  const web = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Promise<Response>(() => {}) });
  void fetch(web.url).catch(() => {});
  await Bun.sleep(50);
  const runtime = new ManagedDesktopRuntime({
    server: { stop: (force) => web.stop(force), stopScripts: () => new Promise(() => {}) },
    admission: admission(),
    store: { listLaunches: () => [{ profileId: "one" }], close: () => { events.push("store"); } },
    launcher: { stop: async (id) => { events.push(`stop:${id}`); return true; } },
    settleMs: { requests: 50, scripts: 50 },
  });
  await runtime.shutdown();
  expect(events).toEqual(["stop:one", "store"]);
});

test("desktop shutdown attempts both listener stops when one fails", async () => {
  const events: string[] = [];
  const runtime = new ManagedDesktopRuntime({
    server: { stop: async () => { events.push("dashboard"); } },
    automationServer: { stop: async () => { events.push("automation"); throw new Error("automation stop failed"); } },
    admission: admission(),
    store: { listLaunches: () => [], close: () => { events.push("store"); } },
    launcher: { stop: async () => true },
  });

  await expect(runtime.shutdown()).rejects.toThrow("automation stop failed");
  expect(events.slice(0, 2).sort()).toEqual(["automation", "dashboard"]);
  expect(events.at(-1)).toBe("store");
});

test("desktop shutdown delegates remote capture and release to the coordinator drain", async () => {
  const events: string[] = [];
  let remainingMs = 0;
  const runtime = new ManagedDesktopRuntime({
    server: { stop: async () => { events.push("server"); } },
    admission: admission(),
    store: { listLaunches: () => [], close: () => { events.push("store"); } },
    launcher: { stop: async () => { throw new Error("local stop must not run"); } },
    remoteShutdown: async (remaining) => { remainingMs = remaining; events.push("releaseAll"); },
  });
  await runtime.shutdown();
  expect(events).toEqual(["server", "releaseAll", "store"]);
  expect(remainingMs).toBeGreaterThan(0);
});

test("desktop shutdown attempts every local browser after one stop throws", async () => {
  const attempted: string[] = [];
  const runtime = new ManagedDesktopRuntime({
    server: { stop: async () => {} },
    admission: admission(),
    store: {
      listLaunches: () => [{ profileId: "one" }, { profileId: "two" }],
      close: () => {},
    },
    launcher: {
      stop: async (id) => {
        attempted.push(id);
        if (id === "one") throw new Error("stop failed");
        return true;
      },
    },
  });
  await expect(runtime.shutdown()).rejects.toThrow("browser teardown was not confirmed");
  expect(attempted).toEqual(["one", "two"]);
});

test("desktop shutdown fails closed when browser teardown is unconfirmed", async () => {
  let storeClosed = false;
  const runtime = new ManagedDesktopRuntime({
    server: { stop: async () => {} },
    admission: admission(),
    store: { listLaunches: () => [{ profileId: "one" }], close: () => { storeClosed = true; } },
    launcher: { stop: async () => false },
  });
  await expect(runtime.shutdown()).rejects.toThrow("browser teardown was not confirmed");
  expect(storeClosed).toBe(true);
});

test("the Windows installer stops a leftover sidecar before overwriting it", () => {
  const hooks = readFileSync(
    join(import.meta.dir, "src-tauri", "windows", "installer-hooks.nsh"),
    "utf8",
  );
  expect(hooks).toContain("!macro NSIS_HOOK_PREINSTALL");
  // A graceful attempt first, then force: a locked sidecar aborts the install.
  expect(hooks).toContain(`nsExec::Exec 'taskkill /IM "aliasmode-sidecar.exe"'`);
  expect(hooks).toContain(`nsExec::Exec 'taskkill /F /T /IM "aliasmode-sidecar.exe"'`);
  // An AI client can hold the MCP helper launcher open as well. It goes first, and without its
  // process tree: the helper may have started the desktop app.
  const helperKill = hooks.indexOf(`nsExec::Exec 'taskkill /F /IM "aliasmode-mcp.exe"'`);
  expect(helperKill).toBeGreaterThan(0);
  expect(helperKill).toBeLessThan(hooks.indexOf(`taskkill /IM "aliasmode-sidecar.exe"`));
  expect(hooks).not.toContain(`/T /IM "aliasmode-mcp.exe"`);
  // An update removes the Python runtime that earlier versions bundled.
  expect(hooks).toContain(`RMDir /r "$INSTDIR\\playwright\\python"`);
  // It also removes the Start menu entry of the bare Firefox engine.
  expect(hooks).toContain(`Delete "$SMPROGRAMS\\AliasMode Private Browsing.lnk"`);
});
