import { expect, test } from "bun:test";
import { CloudApiError } from "./cloud-client.ts";
import { CloudProfileEditor } from "./cloud-profile-editor.ts";
import { proxyId } from "./proxy-pool.ts";
import type { PortableProfileV1, PortableProfileV2 } from "./contracts/cloud-v1.ts";
import { completeProfileFingerprint } from "./firefox-config.ts";
import { launchWindow } from "./fingerprint.ts";
import { decodePortableProfile } from "./portable-profile.ts";
import { localeForTimezone } from "./profile-locale.ts";
import { sessionBundleSignature } from "./session.ts";

function payload(): PortableProfileV1 {
  return {
    schemaVersion: 1,
    profile: {
      id: "cloud1",
      accId: "account-1",
      name: "Cloud profile",
      group: "group-1",
      platform: "x.com",
      username: "account-user",
      password: "account-password",
      email: "mail@example.com",
      emailPassword: "mail-password",
      twofa: "TOTPSEED",
      proxy: { type: "http", host: "proxy.example", port: "8080", user: "proxy-user", pass: "proxy-pass" },
      extensionAssignments: ["ext-1"],
      tags: ["tag-1"],
      ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0 Safari/537.36",
      timezone: "Etc/UTC",
      screenWidth: 1680,
      screenHeight: 1050,
      fingerprintSeed: 1234,
    },
    session: {
      cookies: [{ name: "auth_token", value: "session-secret", domain: ".x.com", path: "/" }],
      origins: [{ origin: "https://x.com", localStorage: [{ name: "token", value: "origin-secret" }] }],
      telegramClient: "k",
    },
  };
}

function firefoxPayload(): PortableProfileV2 {
  const legacy = payload();
  return {
    ...legacy,
    schemaVersion: 2,
    profile: {
      ...legacy.profile,
      engine: "firefox",
      extensionAssignments: [],
      firefox: {
        version: 1,
        runtimeVersion: "156.0.1-beta.36",
        config: { "navigator.userAgent": "Mozilla/5.0 Firefox/156.0", timezone: "Etc/UTC" },
      },
    },
  };
}

test("Cloud fingerprint edits round-trip manual timezone and OS without changing the session", async () => {
  for (const engine of ["chromium", "firefox"] as const) {
    const authoritative = { ...response(), payload: engine === "firefox" ? firefoxPayload() : payload() };
    const session = structuredClone(authoritative.payload.session);
    const calls: string[][] = [];
    authoritative.payload.profile.locale = "fr-CA";
    const expected = completeProfileFingerprint(decodePortableProfile(authoritative.payload).profile);
    const editor = new CloudProfileEditor({
      getProfile: async () => authoritative,
      updateProfile: async (_id: string, request: any) => { authoritative.payload = request.payload; },
    } as any, readOnlyStore(), timezoneFetch({}, calls));
    for (const timezone of ["Europe/Paris", ""]) {
      await editor.save("cloud1", 7, {
        timezone, proxy: "new-proxy.example:8080",
        ...(engine === "chromium" ? { platformOs: "macos", resolution: "1920x1080" } : {}),
      });
      const view = await editor.get("cloud1");
      expect(view.timezone).toBe(timezone);
      if (engine === "chromium") expect(view.platformOs).toBe("macos");
      else {
        const { timezone: _timezone, ...config } = expected.firefox!.config;
        expect((authoritative.payload as PortableProfileV2).profile.firefox.config).toEqual({
          ...config, ...(timezone ? { timezone } : {}),
        });
      }
      expect(authoritative.payload.profile.locale).toBe("fr-CA");
      expect(authoritative.payload.session).toEqual(session);
      expect(authoritative.payload.profile.fingerprintSeed).toBe(1234);
    }
    expect(calls).toEqual([]);
  }
});

test("a typed Cloud timezone and CPU count travel to every device and survive a proxy change", async () => {
  const authoritative = { ...response(), payload: payload() as any };
  const calls: string[][] = [];
  const editor = new CloudProfileEditor({
    getProfile: async () => authoritative,
    updateProfile: async (_id: string, request: any) => { authoritative.payload = request.payload; },
  } as any, readOnlyStore(), timezoneFetch({ "new-proxy.example": "Asia/Tokyo" }, calls));
  await editor.save("cloud1", 7, { timezone: "Europe/Paris", cores: "6" });
  expect(authoritative.payload).toMatchObject({ schemaVersion: 4, profile: { timezone: "Europe/Paris", timezoneManual: true, hardware: { cores: 6 } } });
  expect(await editor.get("cloud1")).toMatchObject({ timezone: "Europe/Paris", timezoneManual: true, cores: "6" });
  await editor.save("cloud1", 7, { proxy: "new-proxy.example:8080" });
  expect(calls).toEqual([]);
  expect(authoritative.payload.profile).toMatchObject({ timezone: "Europe/Paris", timezoneManual: true });

  // Blank fields go back to automatic: the proxy decides the timezone, the seed the cores.
  await editor.save("cloud1", 7, { timezone: "", cores: "" });
  expect(authoritative.payload.profile.timezoneManual).toBeUndefined();
  expect(authoritative.payload.profile.hardware.cores).not.toBe(6);
});

test("a Cloud note travels in the payload, and an empty one is sent so Cloud removes it", async () => {
  const authoritative = { ...response(), payload: payload() as any };
  const editor = new CloudProfileEditor({
    getProfile: async () => authoritative,
    updateProfile: async (_id: string, request: any) => { authoritative.payload = request.payload; },
  } as any, readOnlyStore());
  await editor.save("cloud1", 7, { name: "Renamed" });
  expect("notes" in authoritative.payload.profile).toBe(false);
  await editor.save("cloud1", 7, { notes: " Warm up " });
  expect(authoritative.payload.profile.notes).toBe("Warm up");
  await editor.save("cloud1", 7, { name: "Again" });
  expect(await editor.get("cloud1")).toMatchObject({ name: "Again", notes: "Warm up" });
  await editor.save("cloud1", 7, { notes: "" });
  expect(authoritative.payload.profile.notes).toBe("");
});

test("the Cloud blockMedia switch travels in the payload and clears when turned off", async () => {
  const authoritative = { ...response(), payload: payload() as any };
  const editor = new CloudProfileEditor({
    getProfile: async () => authoritative,
    updateProfile: async (_id: string, request: any) => { authoritative.payload = request.payload; },
  } as any, readOnlyStore());
  await editor.save("cloud1", 7, { blockMedia: true });
  expect(authoritative.payload.profile.blockMedia).toBe(true);
  expect(await editor.get("cloud1")).toMatchObject({ blockMedia: true });
  await editor.save("cloud1", 7, { blockMedia: false });
  expect("blockMedia" in authoritative.payload.profile).toBe(false);
  await expect(editor.save("cloud1", 7, { blockMedia: "yes" })).rejects.toThrow("blockMedia");
});

test("Firefox Cloud edits set a new proxy's timezone in the saved config", async () => {
  const authoritative = { ...response(), payload: firefoxPayload() };
  let updated: any;
  const editor = new CloudProfileEditor({
    getProfile: async () => authoritative,
    updateProfile: async (_id: string, request: unknown) => { updated = request; },
  } as any, readOnlyStore(), timezoneFetch({ "new-proxy.example": "Europe/Paris" }));
  await editor.save("cloud1", 7, { proxy: "new-proxy.example:8080" });
  expect(updated.payload.profile.timezone).toBe("Europe/Paris");
  expect(updated.payload.profile.firefox.config.timezone).toBe("Europe/Paris");
});

test("Cloud proxy edits set the language from the proxy country", async () => {
  const authoritative = { ...response(), payload: firefoxPayload() };
  authoritative.payload.profile.locale = localeForTimezone(authoritative.payload.profile.timezone);
  let updated: any;
  const editor = new CloudProfileEditor({
    getProfile: async () => authoritative,
    updateProfile: async (_id: string, request: unknown) => { updated = request; },
  } as any, readOnlyStore(), timezoneFetch({ "new-proxy.example": "America/New_York" }));
  await editor.save("cloud1", 7, { proxy: "new-proxy.example:8080" });
  expect(updated.payload.profile.locale).toBe("en-US");
  expect(updated.payload.profile).not.toHaveProperty("localeManual");

  // A typed language stays.
  authoritative.payload.profile.locale = "en-US";
  await editor.save("cloud1", 7, { locale: "de-DE", proxy: "new-proxy.example:8081" });
  expect(updated.payload.profile).toMatchObject({ locale: "de-DE", localeManual: true });
});

test("Firefox Cloud edits keep saved identity and session when the timezone lookup fails", async () => {
  const authoritative = { ...response(), payload: firefoxPayload() };
  let updated: any;
  const calls: string[][] = [];
  const editor = new CloudProfileEditor({
    getProfile: async () => authoritative,
    updateProfile: async (_id: string, request: unknown) => { updated = request; },
  } as any, readOnlyStore(), timezoneFetch({}, calls));
  expect((await editor.get("cloud1")).engine).toBe("firefox");
  await editor.save("cloud1", 7, { name: "Renamed", proxy: "new-proxy.example:8080" });
  expect(calls.length).toBeGreaterThan(0);
  expect(updated.payload.schemaVersion).toBe(2);
  expect(updated.payload.profile.engine).toBe("firefox");
  expect(updated.payload.profile.firefox).toEqual(completeProfileFingerprint(decodePortableProfile(authoritative.payload).profile).firefox);
  expect(updated.payload.profile.timezone).toBe("Etc/UTC");
  expect(updated.payload.session).toEqual(authoritative.payload.session);
});

test("a Firefox Cloud screen edit saves the screen with its usable area and a window inside it", async () => {
  const authoritative = { ...response(), payload: firefoxPayload() };
  let updated: any;
  const editor = new CloudProfileEditor({
    getProfile: async () => authoritative,
    updateProfile: async (_id: string, request: unknown) => { updated = request; },
  } as any, readOnlyStore());
  await editor.save("cloud1", 7, { resolution: "1536x864" });
  expect([updated.payload.profile.screenWidth, updated.payload.profile.screenHeight]).toEqual([1536, 864]);
  const window = launchWindow(updated.payload.profile, "windows");
  expect(updated.payload.profile.firefox.config).toMatchObject({
    "screen.width": 1536, "screen.height": 864, "screen.availWidth": 1536, "screen.availHeight": 816,
    "window.outerWidth": window.width, "window.outerHeight": window.height,
  });
  expect(updated.payload.session).toEqual(authoritative.payload.session);
});

test("a blank Cloud screen edit saves the automatic screen, and a malformed one changes nothing", async () => {
  const saved = { screen: process.env.ALIASMODE_HOST_SCREEN, scale: process.env.ALIASMODE_HOST_SCALE };
  try {
    // A 1920x1080 display at 125%, as pages measure it: 1536x864.
    Object.assign(process.env, { ALIASMODE_HOST_SCREEN: "1920x1080", ALIASMODE_HOST_SCALE: "1.25" });
    for (const engine of ["chromium", "firefox"] as const) {
      let updated: any;
      const editor = new CloudProfileEditor({
        getProfile: async () => ({ ...response(), payload: engine === "firefox" ? firefoxPayload() : payload() }),
        updateProfile: async (_id: string, request: unknown) => { updated = request; },
      } as any, readOnlyStore());
      await editor.save("cloud1", 7, { resolution: "" }, { blankResolution: "automatic" });
      const profile = updated.payload.profile;
      // Never smaller than the display, so a maximized window fits it.
      expect(profile.screenWidth).toBeGreaterThanOrEqual(1536);
      expect(profile.screenHeight).toBeGreaterThanOrEqual(864);
      if (engine === "firefox") {
        // A real Firefox reports the display it runs on.
        expect([profile.screenWidth, profile.screenHeight]).toEqual([1536, 864]);
        expect(profile.firefox.config).toMatchObject({ "screen.width": 1536, "screen.height": 864 });
      }
    }
    const writes: string[] = [];
    const editor = new CloudProfileEditor({
      getProfile: async () => ({ ...response(), payload: firefoxPayload() }),
      updateProfile: async () => { writes.push("update"); },
    } as any, readOnlyStore());
    await expect(editor.save("cloud1", 7, { resolution: "1920xnope" })).rejects.toThrow("invalid resolution");
    expect(writes).toEqual([]);
  } finally {
    for (const [key, value] of [["ALIASMODE_HOST_SCREEN", saved.screen], ["ALIASMODE_HOST_SCALE", saved.scale]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("a blank Cloud screen is refused outside the edit dialog, also before a folder move", async () => {
  for (const set of [{ resolution: "" }, { group: "group-2", resolution: "" }]) {
    const writes: string[] = [];
    const editor = new CloudProfileEditor({
      getProfile: async () => ({ ...response(), payload: payload() }),
      moveProfile: async () => { writes.push("move"); return response(8); },
      updateProfile: async () => { writes.push("update"); },
    } as any, readOnlyStore());
    await expect(editor.save("cloud1", 7, set)).rejects.toThrow("invalid resolution");
    expect(writes).toEqual([]);
  }
});

test("Firefox Cloud edits reject conversion and unsupported identity edits before moving", async () => {
  for (const set of [{ engine: "chromium" }, { platformOs: "macos" }]) {
    const writes: string[] = [];
    const editor = new CloudProfileEditor({
      getProfile: async () => ({ ...response(), payload: firefoxPayload() }),
      moveProfile: async () => { writes.push("move"); },
      updateProfile: async () => { writes.push("update"); },
    } as any, readOnlyStore());
    await expect(editor.save("cloud1", 7, { group: "group-2", ...set })).rejects.toMatchObject({ status: 400 });
    expect(writes).toEqual([]);
  }
});

function response(version = 7, activeOpens: unknown[] = []) {
  return {
    ok: true as const,
    profile: {
      id: "cloud1",
      name: "Cloud profile",
      group: "group-1",
      platform: "x.com",
      tags: ["tag-1"],
      version,
      trashedAt: null,
      trashedBy: null,
      updatedAt: 1,
      activeOpens,
    },
    payload: payload(),
    payloadDigest: "digest",
  } as any;
}

function readOnlyStore(launch: unknown = null, proxies = new Map<string, string | undefined>()) {
  return new Proxy({
    setProxyCheckProfile(profileId: string, id: string | undefined) { proxies.set(profileId, id); },
    getLaunch(profileId: string) {
      expect(profileId).toBe("cloud1");
      return launch;
    },
  }, {
    get(target, property, receiver) {
      if (property !== "getLaunch" && property !== "setProxyCheckProfile") throw new Error(`local store method ${String(property)} must not be used`);
      return Reflect.get(target, property, receiver);
    },
  }) as any;
}

function timezoneFetch(timezones: Record<string, string>, calls?: string[][]) {
  return async (url: string, _init: RequestInit) => {
    calls?.push([url]);
    const timezone = Object.values(timezones)[0];
    return { json: async () => timezone ? { status: "success", timezone } : { status: "fail" } };
  };
}

test("Cloud editor closedProfileVersion reuses authoritative and local open guards", async () => {
  const cloud = { getProfile: async () => response(9) } as any;
  await expect(new CloudProfileEditor(cloud, readOnlyStore()).closedProfileVersion("cloud1")).resolves.toBe(9);
  await expect(new CloudProfileEditor(cloud, readOnlyStore({ profileId: "cloud1" })).closedProfileVersion("cloud1"))
    .rejects.toMatchObject({ status: 409 });
  await expect(new CloudProfileEditor({ getProfile: async () => response(9, [{}]) } as any, readOnlyStore()).closedProfileVersion("cloud1"))
    .rejects.toMatchObject({ status: 409 });
});


test("Cloud editor GET returns only editable data and the authoritative version", async () => {
  const cloud = new Proxy({
    async getProfile(profileId: string) {
      expect(profileId).toBe("cloud1");
      return response();
    },
  }, {
    get(target, property, receiver) {
      if (property !== "getProfile") throw new Error(`Cloud method ${String(property)} must not be used`);
      return Reflect.get(target, property, receiver);
    },
  }) as any;

  const view = await new CloudProfileEditor(cloud, readOnlyStore()).get("cloud1");
  expect(view).toMatchObject({
    id: "cloud1",
    name: "Cloud profile",
    username: "account-user",
    cookieCount: 1,
    expectedVersion: 7,
  });
  const json = JSON.stringify(view);
  expect(json).not.toContain("session-secret");
  expect(json).not.toContain("origin-secret");
  expect(json).not.toContain('"session"');
});

test("Cloud editor save forwards the version once and preserves session and unedited payload fields", async () => {
  const authoritative = response();
  (authoritative.payload as any).futureTopLevel = { retained: true };
  (authoritative.payload.profile as any).futureProfileField = "retained";
  (authoritative.payload.profile as any).proxyError = "legacy proxy error";
  (authoritative.payload.profile as any).platformOs = "";
  (authoritative.payload.session as any).futureSessionField = "retained";
  let updateCalls = 0;
  let updateRequest: any;
  const cloud = new Proxy({
    async getProfile() {
      return authoritative;
    },
    async updateProfile(profileId: string, request: unknown) {
      updateCalls++;
      expect(profileId).toBe("cloud1");
      updateRequest = request;
      return { ok: true, profile: { ...authoritative.profile, version: 8 }, payloadDigest: "next" };
    },
  }, {
    get(target, property, receiver) {
      if (property !== "getProfile" && property !== "updateProfile") {
        throw new Error(`Cloud method ${String(property)} must not be used`);
      }
      return Reflect.get(target, property, receiver);
    },
  }) as any;

  const proxies = new Map<string, string | undefined>();
  await new CloudProfileEditor(
    cloud,
    readOnlyStore(null, proxies),
    timezoneFetch({ "next-proxy.example": "Europe/Paris" }),
  ).save("cloud1", 7, {
    name: "Renamed",
    resolution: "1920*1080",
    proxyType: "https",
    proxy: "next-proxy.example:8443:next-user:next-pass",
  });

  // The proxy marks follow the saved proxy without a new Cloud listing.
  expect(proxies.get("cloud1")).toBe(proxyId(updateRequest.payload.profile.proxy));
  expect(updateCalls).toBe(1);
  expect(updateRequest.expectedVersion).toBe(7);
  expect(updateRequest.payload.profile).toMatchObject({
    name: "Renamed",
    group: "group-1",
    fingerprintSeed: 1234,
    screenWidth: 1920,
    screenHeight: 1080,
    timezone: "Europe/Paris",
    proxy: { type: "https", host: "next-proxy.example", port: "8443", user: "next-user", pass: "next-pass" },
    futureProfileField: "retained",
  });
  expect(updateRequest.payload.profile.proxyError).toBeUndefined();
  expect("platformOs" in updateRequest.payload.profile).toBe(false);
  expect(updateRequest.payload.futureTopLevel).toEqual({ retained: true });
  expect(updateRequest.payload.session).toEqual(authoritative.payload.session);
  expect(updateRequest.payload.session.futureSessionField).toBe("retained");
});

test("Cloud editor reloads inherited extensions after moving before saving metadata", async () => {
  const authoritative = response();
  const moved = response(8);
  moved.profile.group = "group-2";
  moved.payload.profile.group = "group-2";
  moved.payload.profile.extensionAssignments = ["group-default"];
  let getCalls = 0;
  const calls: unknown[] = [];
  const cloud = {
    getProfile: async () => getCalls++ === 0 ? authoritative : moved,
    moveProfile: async (profileId: string, request: unknown) => {
      calls.push(["move", profileId, request]);
      return { ok: true, profile: moved.profile };
    },
    updateProfile: async (profileId: string, request: any) => {
      calls.push([
        "update",
        profileId,
        request.expectedVersion,
        request.payload.profile.group,
        request.payload.profile.extensionAssignments,
      ]);
    },
  } as any;

  await new CloudProfileEditor(cloud, readOnlyStore()).save("cloud1", 7, {
    group: "group-2",
    name: "Renamed",
  });

  expect(getCalls).toBe(2);
  expect(calls).toEqual([
    ["move", "cloud1", { destination: "group-2", expectedVersion: 7 }],
    ["update", "cloud1", 8, "group-2", ["group-default"]],
  ]);
});

test("Cloud editor validates edits before committing a folder move", async () => {
  for (const set of [{ resolution: "bad" }, { proxy: "bad" }]) {
    const writes: string[] = [];
    const cloud = {
      getProfile: async () => response(),
      moveProfile: async () => { writes.push("move"); return response(8); },
      updateProfile: async () => { writes.push("update"); },
    } as any;
    await expect(new CloudProfileEditor(cloud, readOnlyStore()).save("cloud1", 7, {
      group: "group-2", ...set,
    })).rejects.toThrow();
    expect(writes).toEqual([]);
  }
});

test("Cloud editor does not move when the folder is unchanged", async () => {
  let moveCalls = 0;
  let updateVersion: number | undefined;
  const cloud = {
    getProfile: async () => response(),
    moveProfile: async () => { moveCalls++; },
    updateProfile: async (_profileId: string, request: any) => { updateVersion = request.expectedVersion; },
  } as any;

  await new CloudProfileEditor(cloud, readOnlyStore()).save("cloud1", 7, { group: "group-1", name: "Renamed" });

  expect(moveCalls).toBe(0);
  expect(updateVersion).toBe(7);
});

test("Cloud editor preserves timezone when the submitted proxy is unchanged", async () => {
  const authoritative = response();
  let updated: any;
  const calls: string[][] = [];
  const cloud = {
    getProfile: async () => authoritative,
    updateProfile: async (_profileId: string, request: unknown) => { updated = request; },
  } as any;

  await new CloudProfileEditor(cloud, readOnlyStore(), timezoneFetch({}, calls)).save("cloud1", 7, {
    name: "Renamed",
    proxyType: "http",
    proxy: "proxy.example:8080:proxy-user:proxy-pass",
  });

  expect(calls).toEqual([]);
  expect(updated.payload.profile.timezone).toBe("Etc/UTC");
  expect(updated.payload.profile.proxy).toEqual(authoritative.payload.profile.proxy);
});

test("Cloud editor clears timezone without lookup when the proxy is removed", async () => {
  const authoritative = response();
  let updated: any;
  const calls: string[][] = [];
  const cloud = {
    getProfile: async () => authoritative,
    updateProfile: async (_profileId: string, request: unknown) => { updated = request; },
  } as any;

  await new CloudProfileEditor(cloud, readOnlyStore(), timezoneFetch({}, calls)).save("cloud1", 7, {
    proxy: "",
  });

  expect(calls).toEqual([]);
  expect(updated.payload.profile.proxy).toBeNull();
  expect(updated.payload.profile.timezone).toBe("");
});

test("Cloud editor does not retry a PATCH version conflict", async () => {
  let updateCalls = 0;
  const cloud = {
    async getProfile() {
      return response();
    },
    async updateProfile() {
      updateCalls++;
      throw new CloudApiError("version conflict", "version_conflict", 409, 8);
    },
  } as any;

  await expect(new CloudProfileEditor(cloud, readOnlyStore()).save("cloud1", 7, { name: "Renamed" }))
    .rejects.toMatchObject({ code: "version_conflict", status: 409 });
  expect(updateCalls).toBe(1);
});

test("Cloud editor rejects authoritative active opens and exact local launches", async () => {
  const activeCloud = { getProfile: async () => response(7, [{}]) } as any;
  await expect(new CloudProfileEditor(activeCloud, readOnlyStore()).get("cloud1"))
    .rejects.toMatchObject({ status: 409 });

  let updateCalls = 0;
  const localCloud = {
    getProfile: async () => response(),
    updateProfile: async () => { updateCalls++; },
  } as any;
  const launch = { profileId: "cloud1", debugPort: 9222, startedAt: 1 };
  await expect(new CloudProfileEditor(localCloud, readOnlyStore(launch)).save("cloud1", 7, { name: "Renamed" }))
    .rejects.toMatchObject({ status: 409 });
  expect(updateCalls).toBe(0);
});

test("Cloud editor rejects a stale expected version before PATCH", async () => {
  let updateCalls = 0;
  const cloud = {
    getProfile: async () => response(8),
    updateProfile: async () => { updateCalls++; },
  } as any;
  await expect(new CloudProfileEditor(cloud, readOnlyStore()).save("cloud1", 7, { name: "Renamed" }))
    .rejects.toMatchObject({ status: 409 });
  expect(updateCalls).toBe(0);
});

test("the Cloud edit view names an AliasMode Chromium profile's runtime and none for CloakBrowser", async () => {
  const legacy = payload();
  const chromium155 = { ...response(), payload: { ...legacy, schemaVersion: 3, profile: { ...legacy.profile, chromiumRuntime: "aliasmode" } } as any };
  const cloak = { ...response(), payload: payload() };
  for (const [authoritative, runtime] of [[chromium155, "aliasmode"], [cloak, undefined]] as const) {
    const editor = new CloudProfileEditor({ getProfile: async () => authoritative } as any, readOnlyStore());
    expect((await editor.get("cloud1")).chromiumRuntime).toBe(runtime);
  }
});

test("cookies added to a closed Cloud profile join its Cloud session with the version check", async () => {
  const authoritative = { ...response(7), payload: payload() };
  const profileBefore = structuredClone(authoritative.payload.profile);
  const updates: any[] = [];
  const editor = new CloudProfileEditor({
    getProfile: async () => authoritative,
    updateProfile: async (_id: string, request: any) => { updates.push(request); },
  } as any, readOnlyStore());
  await editor.addSessionCookies("cloud1", [
    { name: "auth_token", value: "new-secret", domain: ".x.com", path: "/", secure: true },
    { name: "lang", value: "en", domain: "x.com", path: "/" },
  ]);
  expect(updates).toHaveLength(1);
  expect(updates[0].expectedVersion).toBe(7);
  // Same name, domain and path replaces the old cookie; the rest of the session and profile stay.
  expect(updates[0].payload.session).toEqual({
    ...authoritative.payload.session,
    cookies: [
      { name: "auth_token", value: "new-secret", domain: ".x.com", path: "/", secure: true },
      { name: "lang", value: "en", domain: "x.com", path: "/" },
    ],
  });
  expect(updates[0].payload.profile).toEqual(profileBefore);

  const open = new CloudProfileEditor({ getProfile: async () => ({ ...response(7, [{}]), payload: payload() }), updateProfile: async () => { throw new Error("must not write"); } } as any, readOnlyStore());
  await expect(open.addSessionCookies("cloud1", [{ name: "a", value: "b", domain: "x.com", path: "/" }])).rejects.toMatchObject({ status: 409 });
});

test("a new identity keeps a Cloud profile's schema version: identity only on V5, as on this computer", async () => {
  const legacy = payload();
  const v3 = { ...legacy, schemaVersion: 3, profile: { ...legacy.profile, chromiumRuntime: "aliasmode" } } as any;
  const v5 = { ...v3, schemaVersion: 5, profile: { ...v3.profile, identity: { gpu: { vendor: "intel", anchor: "host" } } } };
  const identity = { gpu: { vendor: "nvidia", anchor: "host" }, mediaCatalogue: 2 };
  for (const [stored, savedVersion, savedIdentity] of [[v3, 3, undefined], [v5, 5, identity]] as const) {
    const updates: any[] = [];
    const prepared: any[] = [];
    const editor = new CloudProfileEditor({
      getProfile: async () => ({ ...response(7), payload: stored }),
      updateProfile: async (_id: string, request: any) => { updates.push(request); },
    } as any, readOnlyStore());
    const saved = await editor.newIdentity("cloud1", (profile) => ({ ...profile, fingerprintSeed: 98765, identity }), async (next) => { prepared.push(next); });
    expect(updates[0].payload.schemaVersion).toBe(savedVersion);
    expect(updates[0].payload.profile.identity).toEqual(savedIdentity);
    // This computer stores the same profile as Cloud.
    expect(prepared[0].identity).toEqual(savedIdentity);
    expect(saved.identity).toEqual(savedIdentity);
    expect(saved.fingerprintSeed).toBe(98765);
  }
});

test("a new identity saves an empty Cloud session and the fresh fingerprint with the version check", async () => {
  const authoritative = { ...response(7), payload: payload() };
  const updates: any[] = [];
  const editor = new CloudProfileEditor({
    getProfile: async () => authoritative,
    updateProfile: async (_id: string, request: any) => { updates.push(request); },
  } as any, readOnlyStore());
  const order: string[] = [];
  const saved = await editor.newIdentity(
    "cloud1",
    (profile) => ({ ...profile, fingerprintSeed: 98765, screenWidth: 1920, screenHeight: 1080, cookies: [] }),
    async (next) => { order.push(`prepare:${next.fingerprintSeed}:${updates.length}`); },
  );
  // This device is reset before Cloud is written, and a refusal there writes nothing.
  expect(order).toEqual(["prepare:98765:0"]);
  await expect(editor.newIdentity("cloud1", (profile) => profile, async () => { throw new Error("folder busy"); })).rejects.toThrow("folder busy");
  expect(updates).toHaveLength(1);
  expect(updates[0].expectedVersion).toBe(7);
  expect(updates[0].payload.session).toEqual({ cookies: [] });
  expect(updates[0].payload.profile).toMatchObject({
    fingerprintSeed: 98765, screenWidth: 1920, screenHeight: 1080,
    name: "Cloud profile", group: "group-1", username: "account-user", password: "account-password", tags: ["tag-1"],
    extensionAssignments: ["ext-1"], proxy: authoritative.payload.profile.proxy,
  });
  expect(saved.fingerprintSeed).toBe(98765);
  // Another device's copy no longer matches, so it restores this empty session.
  expect(sessionBundleSignature(JSON.stringify(updates[0].payload.session)))
    .not.toBe(sessionBundleSignature(JSON.stringify(authoritative.payload.session)));

  const conflict = (code: string) => new CloudProfileEditor({
    getProfile: async () => authoritative,
    updateProfile: async () => { throw new CloudApiError("conflict", code as any, 409); },
  } as any, readOnlyStore());
  await expect(conflict("version_conflict").newIdentity("cloud1", (profile) => profile))
    .rejects.toMatchObject({ status: 409, message: "Cloud profile changed; reload it and try again" });
  await expect(conflict("profile_open").newIdentity("cloud1", (profile) => profile))
    .rejects.toMatchObject({ status: 409, message: expect.stringContaining("currently open") });

  const noWrite = { updateProfile: async () => { throw new Error("must not write"); } };
  const fresh = () => { throw new Error("must not build an identity for an open profile"); };
  await expect(new CloudProfileEditor({ ...noWrite, getProfile: async () => ({ ...response(7, [{}]), payload: payload() }) } as any, readOnlyStore())
    .newIdentity("cloud1", fresh)).rejects.toMatchObject({ status: 409 });
  await expect(new CloudProfileEditor({ ...noWrite, getProfile: async () => authoritative } as any, readOnlyStore({ profileId: "cloud1" }))
    .newIdentity("cloud1", fresh)).rejects.toMatchObject({ status: 409 });
});
