import { expect, test } from "bun:test";
import {
  AGENT_CONTROL_MAX_MESSAGE_BYTES,
  AGENT_CONTROL_PROTOCOL,
  AgentControlHub,
  AgentControlSession,
  parseAgentControlRequest,
  validAgentAuthorization,
} from "./agent-control.ts";
import type { ProxyReplacementsRequest } from "./contracts/cloud-v1.ts";
import { CloudApiError } from "./cloud-client.ts";
import { buildNewProfile } from "./create.ts";
import { encodePortableProfile } from "./portable-profile.ts";
import { ProfileStore } from "./store.ts";

function wire(method: string, params: Record<string, unknown> = {}, id = 1): string {
  return JSON.stringify({ protocol: AGENT_CONTROL_PROTOCOL, id, method, params });
}

function harness(options: {
  active?: boolean;
  firefox?: boolean;
  stopResult?: boolean;
  temporary?: boolean;
} = {}) {
  const events: string[] = [];
  let launch = options.active
    ? {
        profileId: "profile1",
        pid: 11,
        debugPort: 9333,
        ws: "ws://127.0.0.1:9333/devtools/browser/test",
        startedAt: 1,
        headless: true,
        ...(options.firefox ? {
          engine: "firefox" as const,
          firefoxOwner: { endpoint: "http://127.0.0.1:9444/", token: "private-token", pid: 12, browserPid: 13, generation: "generation" },
        } : {}),
      }
    : null;
  let profileExists = true;
  let temporary = options.temporary ?? false;
  let cacheClearing = false;
  const store = {
    getLaunch: (id: string) => id === "profile1" ? launch : null,
    setProxyCheckProfile: () => {},
    listAgentTemporary: () => temporary ? ["profile1"] : [],
    clearAgentTemporary: (id: string) => {
      events.push(`clear-temp:${id}`);
      temporary = false;
    },
    getProfile: (id: string) => id === "profile1" && profileExists ? { id } : null,
    listProfiles: () => [],
    deleteProfile: (id: string) => {
      events.push(`delete:${id}`);
      profileExists = false;
      temporary = false;
      return true;
    },
    trashProfile: (id: string) => {
      events.push(`trash:${id}`);
      return true;
    },
  };
  const launcher = {
    certifiedActive: async () => options.active ?? false,
    start: async (_id: string, _urls: string[], open: { headless?: boolean }) => {
      events.push(`start:${open.headless ?? false}`);
      launch = {
        profileId: "profile1",
        pid: 12,
        debugPort: 9444,
        ws: "ws://127.0.0.1:9444/devtools/browser/new",
        startedAt: 2,
        headless: open.headless,
      } as typeof launch;
      return {
        ws: "ws://127.0.0.1:9444/devtools/browser/new",
        port: 9444,
      };
    },
    stop: async (id: string) => {
      events.push(`stop:${id}`);
      if (options.stopResult === false) return false;
      launch = null;
      cacheClearing = true;
      return true;
    },
    // The post-stop cache delete blocks deletion until it ends.
    cacheCleanupSettled: async (id: string) => { events.push(`cache-settled:${id}`); cacheClearing = false; },
    profileDeletionBlocked: () => cacheClearing,
    removeUserDataDir: (id: string) => events.push(`remove-data:${id}`),
  };
  const admission = {
    run: async (_operation: unknown, fn: () => Promise<unknown>) => await fn(),
  };
  const deps = {
    launcher: launcher as any,
    store: store as any,
    admission: admission as any,
  };
  return {
    deps,
    events,
    session: new AgentControlSession(deps),
    temporary: () => temporary,
    profileExists: () => profileExists,
    restoreTemporaryProfile: () => {
      temporary = true;
      profileExists = true;
    },
  };
}

test("agent protocol validates message shape, size, and authorization", () => {
  expect(parseAgentControlRequest(wire("profiles.list", {}, 7))).toEqual({
    protocol: AGENT_CONTROL_PROTOCOL,
    id: 7,
    method: "profiles.list",
    params: {},
  });
  expect(() => parseAgentControlRequest("{}"))
    .toThrow("invalid protocol shape");
  expect(() => parseAgentControlRequest(new Uint8Array(AGENT_CONTROL_MAX_MESSAGE_BYTES + 1)))
    .toThrow("request size is invalid");

  const nonce = "a".repeat(64);
  expect(validAgentAuthorization(`Bearer ${nonce}`, nonce)).toBe(true);
  expect(validAgentAuthorization(null, nonce)).toBe(false);
  expect(validAgentAuthorization(`Bearer ${"b".repeat(64)}`, nonce)).toBe(false);
});

test("hub cleanup runs at startup but not for each connection", async () => {
  const h = harness({ temporary: true });
  const hub = new AgentControlHub(h.deps);
  await hub.cleanupTemporaryProfiles();
  expect(h.profileExists()).toBe(false);

  h.restoreTemporaryProfile();
  hub.connect();
  await Bun.sleep(0);
  expect(h.profileExists()).toBe(true);
  expect(h.temporary()).toBe(true);
});

test("disconnect closes a browser opened by this connection", async () => {
  const h = harness();
  const response = await h.session.enqueue(wire("browser.open", {
    profileId: "profile1",
    headless: true,
  }));

  expect(response.ok).toBe(true);
  expect(response.result).toMatchObject({
    profileId: "profile1",
    headless: true,
    alreadyOpen: false,
    ownedByConnection: true,
  });

  await h.session.disconnect();
  expect(h.events).toEqual(["start:true", "stop:profile1"]);
});

test("an explicit detach transfers a CLI-opened browser out of connection cleanup", async () => {
  const h = harness();
  await h.session.enqueue(wire("browser.open", { profileId: "profile1" }));
  const detached = await h.session.enqueue(wire("browser.detach", { profileId: "profile1" }));
  expect(detached).toMatchObject({ ok: true, result: { detached: true } });

  await h.session.disconnect();
  expect(h.events).toEqual(["start:false"]);
});

test("disconnect detaches from an existing browser without closing it", async () => {
  const h = harness({ active: true });
  const response = await h.session.enqueue(wire("browser.open", {
    profileId: "profile1",
    headless: true,
  }));

  expect(response.result).toMatchObject({
    alreadyOpen: true,
    ownedByConnection: false,
  });
  await h.session.disconnect();
  expect(h.events).toEqual([]);
});

test("disconnect leaves a running browser alone when its status check missed and start reattached", async () => {
  const h = harness();
  const deps = {
    ...h.deps,
    launcher: {
      ...h.deps.launcher,
      start: async () => {
        h.events.push("reattach");
        return { ws: "ws://127.0.0.1:9333/devtools/browser/test", port: 9333, reattached: true };
      },
    },
  };
  const session = new AgentControlSession(deps as any);
  const response = await session.enqueue(wire("browser.open", { profileId: "profile1" }));

  expect(response.result).toMatchObject({ alreadyOpen: true, ownedByConnection: false });
  await session.disconnect();
  expect(h.events).toEqual(["reattach"]);
});

test("Firefox browser status and open keep the owner transport private", async () => {
  const h = harness({ active: true, firefox: true });
  const session = new AgentControlSession({
    ...h.deps,
    firefoxCall: async () => ({ tools: [] }),
  });

  const status = await session.enqueue(wire("browser.status", { profileId: "profile1" }));
  const opened = await session.enqueue(wire("browser.open", { profileId: "profile1" }));

  for (const result of [status, opened]) {
    const text = JSON.stringify(result);
    expect(text).toContain('"engine":"firefox"');
    expect(text).not.toContain("firefoxOwner");
    expect(text).not.toContain("private-token");
    expect(text).not.toContain("firefox://");
    expect(text).not.toContain("debugPort");
    expect(text).not.toContain('"port"');
    expect(text).not.toContain('"ws"');
  }
  await session.disconnect();
});

test("Firefox MCP relays official schemas and calls through the authenticated manager", async () => {
  const h = harness({ active: true, firefox: true });
  const calls: Array<{ operation: string; payload: Record<string, unknown> }> = [];
  const session = new AgentControlSession({
    ...h.deps,
    firefoxCall: async (_owner, operation, payload) => {
      calls.push({ operation, payload });
      return operation === "mcp-list" ? [{ name: "browser_snapshot" }] : { content: [] };
    },
  });

  expect(await session.enqueue(wire("firefox.tools.list", { profileId: "profile1" }))).toMatchObject({
    ok: true, result: { tools: [{ name: "browser_snapshot" }] },
  });
  expect(await session.enqueue(wire("firefox.tools.call", {
    profileId: "profile1", name: "browser_snapshot", arguments: { compact: true },
  }))).toMatchObject({ ok: true, result: { content: [] } });
  expect(calls).toEqual([
    { operation: "mcp-list", payload: {} },
    { operation: "mcp-call", payload: { name: "browser_snapshot", arguments: { compact: true } } },
  ]);
});

test("Firefox gives the CLI script runner its private Playwright endpoint", async () => {
  const h = harness({ active: true, firefox: true });
  const operations: string[] = [];
  const session = new AgentControlSession({
    ...h.deps,
    firefoxCall: async (_owner, operation) => {
      operations.push(operation);
      return { endpoint: "ws://127.0.0.1:41234/secret" };
    },
  });
  expect(await session.enqueue(wire("firefox.playwrightEndpoint", { profileId: "profile1" }))).toMatchObject({
    ok: true, result: { endpoint: "ws://127.0.0.1:41234/secret" },
  });
  expect(operations).toEqual(["playwright-endpoint"]);
});

test("an existing browser rejects a launch-mode change", async () => {
  const h = harness({ active: true });
  const response = await h.session.enqueue(wire("browser.open", {
    profileId: "profile1",
    headless: false,
  }));

  expect(response).toMatchObject({
    ok: false,
    error: { code: "mode_conflict" },
  });
  await h.session.disconnect();
  expect(h.events).toEqual([]);
});

test("temporary profiles delete only after confirmed browser close", async () => {
  const h = harness({ active: true, temporary: true });
  const response = await h.session.enqueue(wire("browser.close", {
    profileId: "profile1",
  }));

  expect(response).toMatchObject({ ok: true, result: { closed: true, deleted: true } });
  expect(h.events).toEqual([
    "stop:profile1",
    "cache-settled:profile1",
    "remove-data:profile1",
    "delete:profile1",
  ]);
  expect(h.temporary()).toBe(false);
  expect(h.profileExists()).toBe(false);
});

test("deleting a Local profile moves it to Trash; temporary profiles are removed", async () => {
  const kept = harness();
  expect(await kept.session.enqueue(wire("profiles.delete", { profileId: "profile1" })))
    .toMatchObject({ ok: true, result: { profileId: "profile1", deleted: true } });
  expect(kept.events).toEqual(["trash:profile1"]);
  expect(kept.profileExists()).toBe(true);

  const temporary = harness({ temporary: true });
  await temporary.session.enqueue(wire("profiles.delete", { profileId: "profile1" }));
  expect(temporary.events).toContain("delete:profile1");
});

test("an unconfirmed close retains the temporary profile marker", async () => {
  const h = harness({ active: true, temporary: true, stopResult: false });
  const response = await h.session.enqueue(wire("browser.close", {
    profileId: "profile1",
  }));

  expect(response).toMatchObject({
    ok: false,
    error: { code: "close_unconfirmed" },
  });
  expect(h.events).toEqual(["stop:profile1"]);
  expect(h.temporary()).toBe(true);
  expect(h.profileExists()).toBe(true);
});

test("Cloud close reports retained sync and preserves temporary profiles", async () => {
  for (const sync of ["pending", "conflict"] as const) {
    const h = harness({ active: true, temporary: true });
    const session = new AgentControlSession({
      ...h.deps,
      cloudBrowser: {
        async close() { return { closed: true as const, sync }; },
      } as any,
    });

    const response = await session.enqueue(wire("browser.close", { profileId: "profile1" }));

    expect(response).toEqual({
      protocol: AGENT_CONTROL_PROTOCOL,
      id: 1,
      ok: true,
      result: { profileId: "profile1", closed: true, sync, deleted: false },
    });
    expect(h.events).toEqual([]);
    expect(h.temporary()).toBe(true);
    expect(h.profileExists()).toBe(true);
  }
});

test("Cloud teardown uncertainty retains agent ownership", async () => {
  const h = harness({ active: true, temporary: true });
  const session = new AgentControlSession({
    ...h.deps,
    cloudBrowser: {
      async close() { return { closed: false as const, reason: "teardown_unconfirmed" as const }; },
    } as any,
  });

  const response = await session.enqueue(wire("browser.close", { profileId: "profile1" }));

  expect(response).toMatchObject({ ok: false, error: { code: "close_unconfirmed" } });
  expect(h.temporary()).toBe(true);
  expect(h.profileExists()).toBe(true);
});

test("MCP connector methods return the token once and use the current device URL", async () => {
  const h = harness();
  const calls: string[] = [];
  const connector = {
    id: "connector-id",
    deviceId: "device-id",
    label: "Linux Claude",
    createdAt: 1,
    lastUsedAt: null,
    revokedAt: null,
  };
  const session = new AgentControlSession({
    ...h.deps,
    cloudConnection: {
      deviceId: () => "device-id",
      client: {
        createMcpConnector: async (label: string) => {
          calls.push(`create:${label}`);
          return { ok: true, connector, token: "returned-once" };
        },
        listMcpConnectors: async () => ({ ok: true, connectors: [connector] }),
        revokeMcpConnector: async (id: string) => { calls.push(`revoke:${id}`); return { ok: true }; },
        remoteMcpUrl: (id: string) => `https://cloud.example.test/v1/mcp/devices/${id}`,
      },
    } as any,
  });

  const created = await session.enqueue(wire("mcp.connectors.create", { label: "Linux Claude" }));
  expect(created).toMatchObject({
    ok: true,
    result: {
      connectorId: "connector-id",
      deviceId: "device-id",
      url: "https://cloud.example.test/v1/mcp/devices/device-id",
      token: "returned-once",
    },
  });
  const listed = await session.enqueue(wire("mcp.connectors.list"));
  expect(JSON.stringify(listed)).not.toContain("returned-once");
  expect(listed).toMatchObject({ ok: true, result: { connectors: [connector] } });
  const revoked = await session.enqueue(wire("mcp.connectors.revoke", { connectorId: "connector-id" }));
  expect(revoked).toMatchObject({ ok: true, result: { connectorId: "connector-id", revoked: true } });
  expect(calls).toEqual(["create:Linux Claude", "revoke:connector-id"]);
});

function cloudEditHarness() {
  const h = harness();
  const profile = buildNewProfile({ name: "Cloud account", group: "accounts" }, () => false);
  profile.id = "profile1";
  profile.password = "old-password";
  profile.email = "keep@example.test";
  profile.cookies = [{ name: "auth_token", value: "session-secret", domain: ".x.com", path: "/" }];
  const payload = encodePortableProfile(profile);
  const authoritative = {
    profile: { id: profile.id, name: profile.name, group: profile.group, platform: "x.com", tags: [], version: 7, permission: "edit", activeOpens: [] as unknown[] },
    payload,
  };
  const updates: any[] = [];
  const client = {
    getProfile: async () => authoritative,
    updateProfile: async (profileId: string, request: unknown) => { updates.push({ profileId, request }); },
  };
  const deps = {
    ...h.deps,
    launcher: { ...h.deps.launcher, reconcileOrphans: async () => {} },
    cloudBrowser: { listRoster: async () => ({ profiles: [authoritative.profile] }) } as any,
    cloudConnection: { deviceId: () => "device-id", client } as any,
  };
  return { ...h, deps, client, authoritative, updates, session: new AgentControlSession(deps) };
}

test("Cloud profile edits use roster versions and preserve unedited credentials and sessions", async () => {
  const h = cloudEditHarness();
  const listed = await h.session.enqueue(wire("profiles.list"));
  expect(listed).toMatchObject({ ok: true, result: { profiles: [{ id: "profile1", expectedVersion: 7, permission: "edit" }] } });
  expect(JSON.stringify(listed)).not.toContain("old-password");

  const result = await h.session.enqueue(wire("profiles.update", {
    profileId: "profile1", expectedVersion: 7,
    set: { username: "matched-user", password: "new-password", twofa: "", tags: ["backfilled"] },
  }));
  expect(result).toMatchObject({ ok: true, result: { profileId: "profile1", updated: true } });
  expect(h.updates).toHaveLength(1);
  expect(h.updates[0].request.expectedVersion).toBe(7);
  expect(h.updates[0].request.payload.profile).toMatchObject({ username: "matched-user", password: "new-password", email: "keep@example.test", twofa: "", tags: ["backfilled"], fingerprintSeed: h.authoritative.payload.profile.fingerprintSeed });
  expect(h.updates[0].request.payload.session).toEqual(h.authoritative.payload.session);
  expect(JSON.stringify(result)).not.toContain("new-password");
  expect(JSON.stringify(result)).not.toContain("session-secret");
});

test("Cloud profile edits accept a boolean blockMedia and reject other types", async () => {
  const h = cloudEditHarness();
  const ok = await h.session.enqueue(wire("profiles.update", { profileId: "profile1", expectedVersion: 7, set: { blockMedia: true } }));
  expect(ok).toMatchObject({ ok: true });
  expect(h.updates[0].request.payload.profile.blockMedia).toBe(true);
  const bad = await h.session.enqueue(wire("profiles.update", { profileId: "profile1", expectedVersion: 7, set: { blockMedia: "yes" } }));
  expect(bad.ok).toBe(false);
});

test("Cloud profile edits reject open, stale, unsupported and malformed updates before PATCH", async () => {
  const h = cloudEditHarness();
  for (const params of [
    { expectedVersion: 6, set: { password: "new-password" } },
    { expectedVersion: -1, set: { password: "new-password" } },
    { expectedVersion: 7, set: {} },
    { expectedVersion: 7, set: { cookies: [] } },
    { expectedVersion: 7, set: { password: 123 } },
    { expectedVersion: 7, set: { extensions: "not-an-array" } },
  ]) {
    expect((await h.session.enqueue(wire("profiles.update", { profileId: "profile1", ...params }))).ok).toBe(false);
  }
  h.authoritative.profile.activeOpens = [{}];
  expect((await h.session.enqueue(wire("profiles.update", { profileId: "profile1", expectedVersion: 7, set: { password: "new-password" } }))).ok).toBe(false);
  expect(h.updates).toEqual([]);
});

test("Local profile edits apply to closed profiles and can copy another profile's proxy", async () => {
  const saved: any[] = [];
  const profiles: Record<string, any> = {
    profile1: { id: "profile1", name: "One", group: "", tags: [], proxy: null, timezoneManual: true },
    source: { id: "source", name: "Source", group: "", tags: [], proxy: { type: "socks5", host: "10.0.0.9", port: "1080", user: "u", pass: "p" } },
  };
  const h = harness();
  const session = new AgentControlSession({
    ...h.deps,
    store: { ...h.deps.store, getProfile: (id: string) => profiles[id] ?? null, upsertProfile: (profile: any) => saved.push(structuredClone(profile)) } as any,
  });
  expect(await session.enqueue(wire("profiles.update", { profileId: "profile1", proxyFrom: "source", set: { name: "Renamed", tags: "a, b" } })))
    .toMatchObject({ ok: true, result: { profileId: "profile1", updated: true } });
  expect(saved[0]).toMatchObject({ name: "Renamed", tags: ["a", "b"], proxy: { type: "socks5", host: "10.0.0.9", port: "1080", user: "u", pass: "p" } });
  expect((await session.enqueue(wire("profiles.update", { profileId: "missing", set: { name: "x" } }))).ok).toBe(false);
});

test("Cloud profile edits preserve Cloud error codes without retrying", async () => {
  for (const [code, status] of [["version_conflict", 409], ["folder_access_denied", 403]] as const) {
    const h = cloudEditHarness();
    let calls = 0;
    h.client.updateProfile = async () => { calls++; throw new CloudApiError("Cloud edit rejected", code, status); };
    const result = await h.session.enqueue(wire("profiles.update", { profileId: "profile1", expectedVersion: 7, set: { password: "new-password" } }));
    expect(result).toMatchObject({ ok: false, error: { code } });
    expect(calls).toBe(1);
    expect(JSON.stringify(result)).not.toContain("new-password");
  }
});

test("proxy replacement Agent Control method is Cloud-only and returns safe results", async () => {
  const h = harness();
  const calls: ProxyReplacementsRequest[] = [];
  const session = new AgentControlSession({
    ...h.deps,
    cloudBrowser: {} as any,
    cloudConnection: {
      deviceId: () => "device-id",
      client: {
        replaceProfileProxies: async (request: ProxyReplacementsRequest) => {
          calls.push(structuredClone(request));
          return {
            ok: true as const,
            dryRun: true,
            counts: { received: 1, matched: 1, ready: 1, updated: 0, unchanged: 0, missing: 0, skipped: 0 },
            results: [{ index: 0, status: "ready" as const, profileId: "profile-1", currentVersion: 4 }],
            missingUsernames: [],
          };
        },
      },
    } as any,
  });
  const replacement = {
    username: "exact-user",
    proxy: { type: "socks5" as const, host: "proxy.test", port: "1080", user: "proxy-user", pass: "private-pass" },
  };

  const result = await session.enqueue(wire("profiles.replaceProxies", { replacements: [replacement] }));

  expect(calls).toEqual([{ dryRun: true, replacements: [replacement] }]);
  expect(result).toMatchObject({
    ok: true,
    result: {
      dryRun: true,
      counts: { ready: 1 },
      results: [{ index: 0, status: "ready", profileId: "profile-1", currentVersion: 4 }],
    },
  });
  expect(JSON.stringify(result)).not.toContain("private-pass");
});

test("proxy replacement Agent Control method rejects non-Cloud and malformed calls", async () => {
  const h = harness();
  let calls = 0;
  const connection = {
    deviceId: () => "device-id",
    client: {
      replaceProfileProxies: async () => {
        calls++;
        throw new Error("must not call Cloud");
      },
    },
  } as any;
  for (const deps of [
    h.deps,
    { ...h.deps, cloudConnection: connection },
    { ...h.deps, cloudBrowser: {} as any },
  ]) {
    const result = await new AgentControlSession(deps).enqueue(wire("profiles.replaceProxies", {
      replacements: [{ username: "user", proxy: {} }],
    }));
    expect(result).toMatchObject({ ok: false, error: { code: "cloud_unavailable" } });
  }

  const malformed = await new AgentControlSession({
    ...h.deps,
    cloudBrowser: {} as any,
    cloudConnection: connection,
  }).enqueue(wire("profiles.replaceProxies", {
    dryRun: "false",
    replacements: [{ username: "user", proxy: {} }],
  }));
  expect(malformed).toMatchObject({ ok: false, error: { code: "invalid_request" } });
  expect(calls).toBe(0);
});

test("Local profiles.create sets the timezone from the proxy", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ status: "success", timezone: "Europe/Paris" })) as unknown as typeof fetch;
  try {
    const h = harness();
    const saved: any[] = [];
    const session = new AgentControlSession({ ...h.deps, store: { ...h.deps.store, upsertProfile: (profile: any) => saved.push(profile) } as any });
    const response = await session.enqueue(wire("profiles.create", {
      input: { name: "agent", proxy: { type: "http", host: "proxy.example", port: "8080" } },
    }));
    expect(response).toMatchObject({ ok: true });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ timezone: "Europe/Paris", locale: "fr-FR" });
  } finally {
    globalThis.fetch = realFetch;
  }
});

/** Runs `run` as if on Windows x64, Apple Silicon macOS, or Linux x64. */
async function onHost(platform: "win32" | "darwin" | "linux", run: () => Promise<void>): Promise<void> {
  const host = { platform: process.platform, arch: process.arch };
  Object.defineProperties(process, { platform: { value: platform }, arch: { value: platform === "darwin" ? "arm64" : "x64" } });
  try {
    await run();
  } finally {
    Object.defineProperties(process, { platform: { value: host.platform }, arch: { value: host.arch } });
  }
}

// The MCP create tool and `aliasmode-mcp profiles create` both send this request.
test.each([
  ["win32", "chromium", "aliasmode"],
  ["darwin", "firefox", undefined],
  ["linux", "firefox", undefined],
] as const)("profiles.create on %s defaults to %s, and an explicit browser request wins", async (platform, engine, runtime) => {
  const h = harness();
  const saved: any[] = [];
  const session = new AgentControlSession({ ...h.deps, store: { ...h.deps.store, upsertProfile: (profile: any) => saved.push(profile) } as any });
  await onHost(platform, async () => {
    for (const input of [{}, { chromiumRuntime: "cloakbrowser" }, { engine: "chromium" }, { engine: "firefox" }]) {
      expect(await session.enqueue(wire("profiles.create", { input: { name: "agent", ...input } }))).toMatchObject({ ok: true });
    }
  });
  expect(saved.map((profile) => [profile.engine, profile.chromiumRuntime])).toEqual([
    [engine, runtime],
    ["chromium", undefined],
    ["chromium", "aliasmode"],
    ["firefox", undefined],
  ]);
});

test("a new identity runs as cleanup and the connection keeps owning the browser it opened again", async () => {
  const store = new ProfileStore(":memory:");
  const profile = buildNewProfile({ engine: "chromium", chromiumRuntime: "cloakbrowser", name: "kept" }, () => false);
  store.upsertProfile(profile);
  const events: string[] = [];
  let generation = 0;
  const launcher = {
    certifiedActive: async () => false,
    start: async (id: string, _urls: string[], options: { headless?: boolean }) => {
      generation++;
      events.push(`start:${options.headless ?? false}`);
      const ws = `ws://127.0.0.1:9444/devtools/browser/${generation}`;
      store.recordLaunch({ profileId: id, pid: 12, debugPort: 9444, ws, startedAt: generation, headless: options.headless });
      return { ws, port: 9444 };
    },
    stop: async (id: string) => { events.push("stop"); store.clearLaunch(id); return true; },
    resetUserDataRefusal: () => undefined,
    resetUserData: async () => { events.push("reset"); },
  };
  const kinds: string[] = [];
  const session = new AgentControlSession({
    launcher: launcher as any,
    store,
    admission: { run: async (operation: { kind: string }, fn: () => Promise<unknown>) => { kinds.push(operation.kind); return await fn(); } } as any,
  });

  await session.enqueue(wire("browser.open", { profileId: profile.id, headless: true }));
  const reset = await session.enqueue(wire("profiles.newIdentity", { profileId: profile.id }));
  expect(reset).toMatchObject({ ok: true, result: { profileId: profile.id, reopened: true } });
  expect(kinds).toEqual(["start", "cleanup"]);
  expect(events).toEqual(["start:true", "stop", "reset", "start:true"]);
  expect(store.getProfile(profile.id)).toMatchObject({ name: "kept", cookies: [] });
  expect(store.getProfile(profile.id)!.fingerprintSeed).not.toBe(profile.fingerprintSeed);
  // The browser opened again is this connection's: closing it is not a "browser changed" refusal.
  expect(await session.enqueue(wire("browser.close", { profileId: profile.id }))).toMatchObject({ ok: true, result: { closed: true } });

  expect(await session.enqueue(wire("profiles.newIdentity", { profileId: "missing" })))
    .toMatchObject({ ok: false, error: { code: "profile_not_found" } });
  store.close();
});
