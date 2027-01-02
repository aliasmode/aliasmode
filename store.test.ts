import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readdirSync, readlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProfileStore } from "./store.ts";
import { buildNewProfile } from "./create.ts";
import { parseExport, serializeAdsTxt } from "./parse.ts";
import type { Profile } from "./types.ts";

const SAMPLE = `id=k1d0cd11
name=sophiaskye852
group=g1
fakey=ABCD
password=pw
cookie=[{"name":"auth_token","value":"v","domain":".x.com","path":"/","session":false,"expires":1788000000}]
proxytype=http
proxy=1.2.3.4:8080:u:p
ua=Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0 Safari/537.36
resolution=1680*1050
******************`;

function memStore(): ProfileStore {
  return new ProfileStore(":memory:");
}

test("upsert + get round-trips a full profile", () => {
  const store = memStore();
  const p = parseExport(SAMPLE).profiles[0]!;
  p.email = "mailbox@example.com";
  p.emailPassword = "mailbox-secret";
  store.upsertProfile(p);
  const got = store.getProfile("k1d0cd11")!;
  expect(got.name).toBe("sophiaskye852");
  expect(got.proxy).toEqual({ type: "http", host: "1.2.3.4", port: "8080", user: "u", pass: "p" });
  expect(got.cookies.length).toBe(1);
  expect(got.screenWidth).toBe(1680);
  expect(got.fingerprintSeed).toBe(p.fingerprintSeed);
  expect(got.email).toBe("mailbox@example.com");
  expect(got.emailPassword).toBe("mailbox-secret");
  expect(got.seeded).toBe(false);
  store.close();
});

test("blockMedia persists, clears on edit, and defaults to absent", () => {
  const store = memStore();
  const p = parseExport(SAMPLE).profiles[0]!;
  store.upsertProfile(p);
  expect(store.getProfile("k1d0cd11")!.blockMedia).toBeUndefined();
  store.upsertProfile({ ...p, blockMedia: true });
  expect(store.getProfile("k1d0cd11")!.blockMedia).toBe(true);
  store.upsertProfile(p);
  expect(store.getProfile("k1d0cd11")!.blockMedia).toBeUndefined();
  store.close();
});

test("store persists a Firefox identity and rejects in-place engine conversion", () => {
  const store = memStore();
  const chromium = parseExport(SAMPLE).profiles[0]!;
  const firefox: Profile = {
    ...chromium,
    engine: "firefox",
    firefox: {
      version: 1,
      runtimeVersion: "163.0b7-beta.43",
      config: { "navigator.userAgent": "Mozilla/5.0 Firefox/163.0", nested: { value: true } },
    },
  };

  store.upsertProfile(firefox);
  expect(store.getProfile(firefox.id)).toMatchObject({
    engine: "firefox",
    firefox: firefox.firefox,
  });
  expect(() => store.upsertProfile({ ...chromium, engine: "chromium" })).toThrow("cannot change in place");
  expect(() => store.upsertProfile({ ...firefox, firefox: { ...firefox.firefox!, version: 2 as any } })).toThrow(
    "unsupported Firefox profile config version",
  );
  store.close();
});

test("a Firefox 152 profile moves to the current engine when the store opens or the profile closes, never while it runs", () => {
  const dir = mkdtempSync(join(tmpdir(), "aliasmode-firefox-current-"));
  const path = join(dir, "profiles.sqlite");
  const ua152 = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:152.0) Gecko/20100101 Firefox/152.0";
  const uaCurrent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:163.0) Gecko/20100101 Firefox/163.0";
  const legacy = {
    version: 1 as const, runtimeVersion: "152.0.4-beta.30",
    config: { "navigator.userAgent": ua152, "navigator.platform": "Win32", "screen.width": 1920, timezone: "UTC", fonts: ["Arial"] },
  };
  try {
    let store = new ProfileStore(path);
    for (const id of ["closed152", "running152"]) {
      store.upsertProfile({ ...parseExport(SAMPLE).profiles[0]!, id, ua: uaCurrent, engine: "firefox", locale: "de-DE",
        firefox: { ...legacy, runtimeVersion: "163.0b7-beta.43", config: { ...legacy.config, "navigator.userAgent": uaCurrent } } });
    }
    store.recordLaunch({ profileId: "running152", pid: 1, debugPort: 4321, ws: "firefox://x", startedAt: 1, engine: "firefox" } as any);
    store.close();
    // Saved by the previous app version.
    const db = new Database(path);
    db.query("UPDATE profiles SET ua = ?, firefox_config_json = ?").run(ua152, JSON.stringify(legacy));
    db.close();

    store = new ProfileStore(path);
    const closed = store.getProfile("closed152")!;
    expect(closed.ua).toBe(uaCurrent);
    expect(closed.firefox!.runtimeVersion).toBe("163.0b7-beta.43");
    const { "navigator.userAgent": migratedUa, ...rest } = closed.firefox!.config;
    expect(migratedUa).toBe(uaCurrent);
    // Everything else of the identity stays, apart from the usual locale completion.
    expect(rest).toMatchObject({ "navigator.platform": "Win32", "screen.width": 1920, timezone: "UTC", fonts: ["Arial"] });
    expect(closed.locale).toBe("de-DE");
    // The open browser keeps the identity it started with until it closes.
    expect(store.getProfile("running152")!.firefox).toEqual(legacy);
    expect(store.getProfile("running152")!.ua).toBe(ua152);
    store.clearLaunch("running152");
    expect(store.getProfile("running152")!.firefox).toEqual(closed.firefox);
    expect(store.getProfile("running152")!.ua).toBe(uaCurrent);
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("store persists Firefox launch ownership without exposing it through profile data", () => {
  const store = memStore();
  const owner = { port: 4321, token: "test-only-owner-token" };
  store.recordLaunch({
    profileId: "firefox1",
    pid: 123,
    debugPort: 4321,
    ws: "firefox://127.0.0.1:4321/1",
    startedAt: 1,
    engine: "firefox",
    firefoxOwner: owner,
    ownerBinaryPath: "C:\\Camoufox\\camoufox.exe",
  } as any);

  const launch = store.getLaunch("firefox1") as any;
  expect(launch).toMatchObject({
    engine: "firefox",
    firefoxOwner: owner,
    ownerBinaryPath: "C:\\Camoufox\\camoufox.exe",
  });
  expect(store.getProfile("firefox1")).toBeNull();
  store.close();
});

test("rename is exact, idempotent, durable, and preserves all profile metadata", () => {
  const dir = mkdtempSync(join(tmpdir(), "cloak-rename-"));
  const db = join(dir, "profiles.sqlite");
  let store: ProfileStore | undefined;
  try {
    store = new ProfileStore(db);
    const parsed = parseExport(SAMPLE).profiles[0]!;
    const profile: Profile = {
      ...parsed,
      accId: "account-id",
      name: "old-name",
      group: "team-a",
      platform: "x.com",
      username: "x-user",
      password: "x-password",
      email: "mailbox@example.com",
      emailPassword: "mail-password",
      twofa: "TOTPSECRET",
      timezone: "America/New_York",
      extensions: ["extension-a"],
      tags: ["priority", "automation"],
      seeded: true,
    };
    store.upsertProfile(profile);
    store.recordLaunch({
      profileId: profile.id,
      pid: 1234,
      debugPort: 9333,
      ws: "ws://127.0.0.1:9333/devtools/browser/test",
      startedAt: 1_720_000_000_000,
      sessionBaseVersion: 9,
      binaryPath: "/opt/cloakbrowser",
      userDataDir: `/profiles/${profile.id}`,
      binarySha256: "a".repeat(64),
      personaDigest: "b".repeat(64),
    });

    const beforeProfile = store.getProfile(profile.id)!;
    const beforeRows = store.listUserRecords();
    const beforeLaunch = store.getLaunch(profile.id);
    const name = "  new-X-username  ";

    store.rename(profile.id, name);
    store.rename(profile.id, name);
    expect(store.getProfile(profile.id)).toEqual({ ...beforeProfile, name });
    expect(store.listUserRecords()).toEqual(beforeRows.map((row) => ({ ...row, name })));
    expect(store.getLaunch(profile.id)).toEqual(beforeLaunch);
    expect(store.count()).toBe(1);

    store.close();
    store = undefined;
    store = new ProfileStore(db);
    expect(store.getProfile(profile.id)).toEqual({ ...beforeProfile, name });
    expect(store.listUserRecords()).toEqual(beforeRows.map((row) => ({ ...row, name })));
    expect(store.getLaunch(profile.id)).toEqual(beforeLaunch);
    expect(store.count()).toBe(1);
  } finally {
    store?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("store rejects malformed full-profile identity before persistence", () => {
  const store = memStore();
  const base = parseExport(SAMPLE).profiles[0]!;
  const invalid: Array<[Partial<Profile>, string]> = [
    [{ screenWidth: 1 }, "profile screen"],
    [{ screenHeight: -2 }, "profile screen"],
    [{ fingerprintSeed: 0 }, "fingerprintSeed"],
    [{ cookies: "not-an-array" as any }, "cookies must be an array"],
    [{ timezone: "Not/A_Timezone" }, "valid IANA timezone"],
    [{ extensions: [1] as any }, "extensions must be an array of strings"],
    [{ proxy: undefined as any }, "proxy must be an object or null"],
  ];

  for (const [change, message] of invalid) {
    expect(() => store.upsertProfile({ ...base, ...change })).toThrow(message);
  }
  expect(store.count()).toBe(0);
  store.close();
});

test("store ingress canonicalizes proxy types before persistence", () => {
  const store = memStore();
  const p = parseExport(SAMPLE).profiles[0]!;
  store.upsertProfile({
    ...p,
    proxy: { ...p.proxy!, type: " SOCKS5 " },
  } as unknown as Profile);
  expect(store.getProfile("k1d0cd11")!.proxy).toEqual({
    type: "socks5",
    host: "1.2.3.4",
    port: "8080",
    user: "u",
    pass: "p",
  });
  store.close();
});

test("store rejects unsafe ids on every profile upsert and rolls back a mixed batch", () => {
  const store = memStore();
  const p = parseExport(SAMPLE).profiles[0]!;
  expect(() => store.upsertProfile({ ...p, id: "../outside" })).toThrow("invalid profile id");
  expect(() => store.upsertProfiles([
    { ...p, id: "safe-profile" },
    { ...p, id: "safe/profile" },
  ])).toThrow("invalid profile id");
  expect(store.count()).toBe(0);
  store.close();
});

test("re-import preserves the seeded flag", () => {
  const store = memStore();
  const p = parseExport(SAMPLE).profiles[0]!;
  store.upsertProfile(p);
  store.markSeeded("k1d0cd11");
  expect(store.getProfile("k1d0cd11")!.seeded).toBe(true);

  // Re-importing the same profile (e.g. refreshed export) must not un-seed it.
  store.upsertProfile({ ...p, name: "renamed" } as Profile);
  const got = store.getProfile("k1d0cd11")!;
  expect(got.seeded).toBe(true);
  expect(got.name).toBe("renamed");
  store.close();
});

test("re-import with an empty timezone keeps the stored one (geoip failure must not erase it)", () => {
  const store = memStore();
  const p = parseExport(SAMPLE).profiles[0]!;
  store.upsertProfile({ ...p, timezone: "America/New_York" } as Profile);
  expect(store.getProfile("k1d0cd11")!.timezone).toBe("America/New_York");

  // A later re-import while ip-api was unreachable carries timezone "".
  store.upsertProfile({ ...p, timezone: "" } as Profile);
  expect(store.getProfile("k1d0cd11")!.timezone).toBe("America/New_York"); // preserved

  // A successful new lookup still updates it.
  store.upsertProfile({ ...p, timezone: "Europe/London" } as Profile);
  expect(store.getProfile("k1d0cd11")!.timezone).toBe("Europe/London");
  store.close();
});

test("re-import that changes the proxy with no new timezone clears the stale one", () => {
  const store = memStore();
  const p = parseExport(SAMPLE).profiles[0]!; // proxy host 1.2.3.4
  store.upsertProfile({ ...p, timezone: "America/New_York" } as Profile);

  // New export: different proxy, geoip unresolved (tz "") → stale NY must clear.
  const moved = { ...p, timezone: "", proxy: { ...p.proxy!, host: "5.6.7.8" } } as Profile;
  store.upsertProfile(moved);
  expect(store.getProfile("k1d0cd11")!.timezone).toBe("");

  // Same (new) proxy + empty tz → preserve (transient geoip failure).
  store.upsertProfile({ ...moved, timezone: "Asia/Tokyo" } as Profile);
  store.upsertProfile({ ...moved, timezone: "" } as Profile);
  expect(store.getProfile("k1d0cd11")!.timezone).toBe("Asia/Tokyo");
  store.close();
});

test("a corrupt JSON column doesn't break reads (returns safe defaults)", () => {
  const store = memStore();
  const p = parseExport(SAMPLE).profiles[0]!;
  store.upsertProfile(p);
  // Reach into the private db to simulate on-disk corruption.
  (store as any)["db"].query(`UPDATE profiles SET cookies_json = '{bad', proxy_json = 'nope' WHERE id = ?`).run("k1d0cd11");
  const got = store.getProfile("k1d0cd11")!; // must not throw
  expect(got.cookies).toEqual([]);
  expect(got.proxy).toBeNull();
  expect(got.proxyError).toBe("invalid stored proxy JSON");
  store.close();
});

test("legacy invalid proxies are quarantined per profile and remain repairable", () => {
  const store = memStore();
  const p = parseExport(SAMPLE).profiles[0]!;
  store.upsertProfile(p);
  store.upsertProfile({ ...p, id: "healthy" });
  const legacy = JSON.stringify({ type: "socks4", host: "legacy.example", port: "1080", user: "u", pass: "p" });
  (store as any)["db"].query("UPDATE profiles SET proxy_json = ? WHERE id = ?").run(legacy, p.id);

  const quarantined = store.getProfile(p.id)!;
  expect(quarantined.proxy).toBeNull();
  expect(quarantined.proxyError).toContain("unsupported proxy type");
  expect(store.listProfiles().map((profile) => profile.id)).toEqual(["healthy", p.id]);

  quarantined.name = "still visible";
  store.upsertProfile(quarantined);
  expect((store as any)["db"].query("SELECT proxy_json FROM profiles WHERE id = ?").get(p.id).proxy_json).toBe(legacy);

  quarantined.proxy = { type: "socks5", host: "fixed.example", port: "1080", user: "u", pass: "p" };
  delete quarantined.proxyError;
  store.upsertProfile(quarantined);
  expect(store.getProfile(p.id)!.proxy?.type).toBe("socks5");
  expect(store.getProfile(p.id)!.proxyError).toBeUndefined();
  store.close();
});

test("setGroup reassigns multiple profiles and ignores unknown ids", () => {
  const store = memStore();
  const p = parseExport(SAMPLE).profiles[0]!;
  store.upsertProfile(p);
  store.upsertProfile({ ...p, id: "k1d0cd22", group: "la2" } as Profile);

  const n = store.setGroup(["k1d0cd11", "k1d0cd22", "ghost"], "moved");
  expect(n).toBe(2); // unknown "ghost" ignored
  expect(store.getProfile("k1d0cd11")!.group).toBe("moved");
  expect(store.getProfile("k1d0cd22")!.group).toBe("moved");
  store.close();
});

// Windows refuses to delete or rename a database that a closed store still
// holds open. Linux shows the same leak as an open descriptor, so it fails here too.
const linuxTest = process.platform === "linux" ? test : test.skip;
linuxTest("close releases the database file after transactions ran", () => {
  const dir = mkdtempSync(join(tmpdir(), "aliasmode-store-close-"));
  const path = join(dir, "profiles.sqlite");
  try {
    const store = new ProfileStore(path);
    store.createGroup("Facebook");
    store.createGroup("Fitness", "Facebook");
    store.close();
    const held = readdirSync("/proc/self/fd").filter((fd) => {
      try { return readlinkSync(`/proc/self/fd/${fd}`).startsWith(path); } catch { return false; }
    });
    expect(held).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("legacy folder migration and explicit hierarchy survive reopening", () => {
  const dir = mkdtempSync(join(tmpdir(), "aliasmode-folder-migration-"));
  const path = join(dir, "profiles.sqlite");
  let store = new ProfileStore(path);
  try {
    store.registerGroup("Facebook/Literal");
    store.close();
    const legacy = new Database(path);
    legacy.exec("ALTER TABLE groups DROP COLUMN parent_name; ALTER TABLE groups DROP COLUMN label;");
    legacy.close();
    store = new ProfileStore(path);
    expect(store.listFolders()).toContainEqual({ name: "Facebook/Literal", parentName: null, label: "Facebook/Literal" });
    store.createGroup("Facebook");
    store.createGroup("Fitness", "Facebook");
    store.close();
    store = new ProfileStore(path);
    expect(store.listFolders()).toContainEqual({ name: "Facebook/Fitness", parentName: "Facebook", label: "Fitness" });
    expect(store.listFolders().find((folder) => folder.name === "Facebook/Literal")?.parentName).toBeNull();
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("nested groups keep legacy slash names flat and distinguish identical child labels", () => {
  const store = memStore();
  store.registerGroup("Facebook/Literal");
  store.createGroup("Facebook");
  store.createGroup("TikTok");
  expect(store.createGroup("Fitness", "Facebook")).toEqual({ name: "Facebook/Fitness", label: "Fitness", parentName: "Facebook" });
  expect(store.createGroup("Fitness", "TikTok").name).toBe("TikTok/Fitness");
  expect(store.listFolders().find((folder) => folder.name === "Facebook/Literal")?.parentName).toBeNull();
  expect(() => store.createGroup("Literal", "Facebook")).toThrow();
  expect(() => store.createGroup("Orphan", "Missing")).toThrow();
  store.close();
});

test("nested group rename and move preserve live and trashed profiles and defaults", () => {
  const store = memStore();
  store.createGroup("Facebook");
  store.createGroup("Fitness", "Facebook");
  store.createGroup("Gym", "Facebook/Fitness");
  store.registerGroup("Facebook/Unrelated");
  store.setGroupExtensionDefaults("Facebook/Fitness/Gym", ["extension-a"]);
  const profile = parseExport(SAMPLE).profiles[0]!;
  store.upsertProfile({ ...profile, group: "Facebook/Fitness/Gym", extensions: ["extension-a"] });
  store.upsertProfile({ ...profile, id: "trashed", group: "Facebook/Fitness/Gym" });
  store.trashProfile("trashed");
  store.renameGroup("Facebook", "Social");
  expect(store.getProfile(profile.id)?.group).toBe("Social/Fitness/Gym");
  expect(store.listTrashed()[0]?.group).toBe("Social/Fitness/Gym");
  expect(store.getGroupExtensionDefaults("Social/Fitness/Gym")).toEqual(["extension-a"]);
  expect(store.listFolders().find((folder) => folder.name === "Facebook/Unrelated")?.parentName).toBeNull();
  expect(() => store.moveGroup("Social", "Social/Fitness/Gym")).toThrow();
  expect(() => store.deleteGroup("Social")).toThrow();
  store.moveGroup("Social/Fitness", null);
  expect(store.getProfile(profile.id)?.group).toBe("Fitness/Gym");
  expect(store.listTrashed()[0]?.group).toBe("Fitness/Gym");
  store.restoreProfile("trashed");
  expect(store.getProfile("trashed")?.group).toBe("Fitness/Gym");
  store.deleteGroup("Fitness/Gym");
  expect(store.getProfile(profile.id)?.group).toBe("");
  expect(store.getProfile(profile.id)?.extensions).toEqual(["extension-a"]);
  store.close();
});

test("subtree name collisions leave local profiles and folders unchanged", () => {
  const store = memStore();
  store.createGroup("A");
  store.createGroup("Child", "A");
  store.registerGroup("B/Child");
  const before = store.listFolders();
  expect(() => store.renameGroup("A", "B")).toThrow();
  expect(store.listFolders()).toEqual(before);
  store.renameGroup("A", "A/Child");
  expect(store.listGroups()).toContain("A/Child/Child");
  store.close();
});

test("launch records round-trip exact process, kernel, and persona identity", () => {
  const store = memStore();
  store.recordLaunch({
    profileId: "k1d0cd11",
    pid: 1234,
    debugPort: 9333,
    ws: "ws://x",
    startedAt: 111,
    sessionBaseVersion: 4,
    binaryPath: "/approved/cloak",
    userDataDir: "/profiles/k1d0cd11",
    binarySha256: "a".repeat(64),
    personaDigest: "b".repeat(64),
    headless: true,
    processGroupId: 1234,
    rootStartTime: "987654",
  });
  expect(store.getLaunch("k1d0cd11")).toEqual({
    profileId: "k1d0cd11",
    pid: 1234,
    debugPort: 9333,
    ws: "ws://x",
    startedAt: 111,
    sessionBaseVersion: 4,
    binaryPath: "/approved/cloak",
    userDataDir: "/profiles/k1d0cd11",
    binarySha256: "a".repeat(64),
    personaDigest: "b".repeat(64),
    headless: true,
    processGroupId: 1234,
    rootStartTime: "987654",
  });
  store.updateLaunchSessionBaseVersion("k1d0cd11", 5);
  expect(store.getLaunch("k1d0cd11")!.sessionBaseVersion).toBe(5);
  expect(store.listLaunches().length).toBe(1);
  store.clearLaunch("k1d0cd11");
  expect(store.getLaunch("k1d0cd11")).toBeNull();
  store.close();
});

test("temporary agent profile markers survive restart-style reads and clear on deletion", () => {
  const store = memStore();
  const profile = parseExport(SAMPLE).profiles[0]!;
  store.upsertProfile(profile);

  store.markAgentTemporary(profile.id);
  expect(store.listAgentTemporary()).toEqual([profile.id]);
  store.markAgentTemporary(profile.id);
  expect(store.listAgentTemporary()).toEqual([profile.id]);
  expect(store.deleteProfile(profile.id)).toBe(true);
  expect(store.listAgentTemporary()).toEqual([]);
  store.close();
});

test("count reflects imported profiles", () => {
  const store = memStore();
  for (const p of parseExport(SAMPLE).profiles) store.upsertProfile(p);
  expect(store.count()).toBe(1);
  store.close();
});

test("custom NO. round-trips and listProfileMeta numbers every profile", () => {
  const store = memStore();
  const p = parseExport(SAMPLE).profiles[0]!;
  store.upsertProfile({ ...p, customNo: "907341" });
  expect(store.getProfile("k1d0cd11")!.customNo).toBe("907341");

  // An unrelated edit must not silently drop the operator's number.
  store.upsertProfile({ ...store.getProfile("k1d0cd11")!, name: "renamed" });
  expect(store.getProfile("k1d0cd11")!.customNo).toBe("907341");

  // Clearing it is an explicit empty string, which falls back to the serial.
  store.upsertProfile({ ...store.getProfile("k1d0cd11")!, customNo: "" });
  expect(store.getProfile("k1d0cd11")!.customNo).toBe("");

  const meta = store.listProfileMeta();
  expect(meta.get("k1d0cd11")!.serial).toBe(store.getSerial("k1d0cd11")!);
  expect(meta.get("k1d0cd11")!.createdAt).toBeGreaterThan(0);
  expect(meta.get("k1d0cd11")!.lastOpenAt).toBe(0); // never launched
  store.close();
});

test("a profile stored before the custom_no column reads back as empty", () => {
  const store = memStore();
  const p = parseExport(SAMPLE).profiles[0]!;
  delete (p as { customNo?: string }).customNo;
  store.upsertProfile(p);
  expect(store.getProfile("k1d0cd11")!.customNo).toBe("");
  store.close();
});

// --- full-fidelity identity: platform and the fingerprint attestation ---

function fpProfile(id: string, overrides: Partial<Profile> = {}): Profile {
  return { ...parseExport(SAMPLE).profiles[0]!, id, ...overrides };
}

test("a profile round-trips platformOs and both fingerprint records", () => {
  const store = memStore();
  store.upsertProfile(fpProfile("fp0001", {
    platformOs: "windows",
    fpObserved: { canvas: "a3f19c8e", hardwareConcurrency: 8, capturedAt: "2026-08-29T11:04:22Z" },
    fpExpected: { canvas: "a3f19c8e" },
    fpVerdict: { verdict: "match", differences: [] },
  }));
  const back = store.getProfile("fp0001")!;
  expect(back.platformOs).toBe("windows");
  expect(back.fpObserved).toEqual({ canvas: "a3f19c8e", hardwareConcurrency: 8, capturedAt: "2026-08-29T11:04:22Z" });
  expect(back.fpExpected).toEqual({ canvas: "a3f19c8e" });
  store.close();
});

test("an upsert cannot assert its own verdict — only a real comparison writes one", () => {
  // Otherwise an import could hand itself a "verified" badge by putting one in
  // the payload, which would make the badge worthless. The verdict is written
  // ONLY by saveObservedFingerprint, from an actual measurement.
  const store = memStore();
  store.upsertProfile(fpProfile("fp0006", {
    fpExpected: { canvas: "a3f19c8e" },
    fpVerdict: { verdict: "match", differences: [] },
  }));
  expect(store.getProfile("fp0006")!.fpVerdict).toBeUndefined();
  store.saveObservedFingerprint("fp0006", { canvas: "a3f19c8e" }, { verdict: "match", differences: [] });
  expect(store.getProfile("fp0006")!.fpVerdict!.verdict).toBe("match");
  store.close();
});

test("a profile with no fingerprint data reads back with the fields absent", () => {
  const store = memStore();
  store.upsertProfile(fpProfile("fp0002", { platformOs: undefined }));
  const back = store.getProfile("fp0002")!;
  expect(back.fpObserved).toBeUndefined();
  expect(back.fpExpected).toBeUndefined();
  expect(back.fpVerdict).toBeUndefined();
  expect(back.platformOs).toBe("");
  store.close();
});

test("saveObservedFingerprint updates the capture and verdict without touching the expectation", () => {
  const store = memStore();
  store.upsertProfile(fpProfile("fp0003", { fpExpected: { canvas: "a3f19c8e" } }));
  store.saveObservedFingerprint(
    "fp0003",
    { canvas: "deadbeef" },
    { verdict: "mismatch", differences: [{ field: "canvas", expected: "a3f19c8e", observed: "deadbeef" }] },
  );
  const back = store.getProfile("fp0003")!;
  expect(back.fpObserved).toEqual({ canvas: "deadbeef" });
  expect(back.fpExpected).toEqual({ canvas: "a3f19c8e" });
  expect(back.fpVerdict!.verdict).toBe("mismatch");
  store.close();
});

test("an upsert that carries no capture preserves the one already stored", () => {
  const store = memStore();
  store.upsertProfile(fpProfile("fp0004"));
  store.saveObservedFingerprint("fp0004", { canvas: "a3f19c8e" }, null);
  store.upsertProfile(fpProfile("fp0004", { name: "renamed" }));
  const back = store.getProfile("fp0004")!;
  expect(back.name).toBe("renamed");
  expect(back.fpObserved).toEqual({ canvas: "a3f19c8e" });
  store.close();
});

test("a new expectation clears a verdict computed against the previous one", () => {
  const store = memStore();
  store.upsertProfile(fpProfile("fp0005", { fpExpected: { canvas: "a3f19c8e" } }));
  store.saveObservedFingerprint("fp0005", { canvas: "a3f19c8e" }, { verdict: "match", differences: [] });
  store.upsertProfile(fpProfile("fp0005", { fpExpected: { canvas: "ffffffff" } }));
  const back = store.getProfile("fp0005")!;
  expect(back.fpExpected).toEqual({ canvas: "ffffffff" });
  expect(back.fpVerdict).toBeUndefined();
  store.close();
});

test("every profile save, single or in a batch, reaches the save hook", () => {
  const store = new ProfileStore(":memory:");
  const saved: string[] = [];
  store.onProfileSaved = (profile) => saved.push(profile.id);
  const [first, second] = parseExport("id=hook0001\nname=one\n******************\nid=hook0002\nname=two\n******************").profiles;
  store.upsertProfile(first!);
  store.upsertProfiles([second!]);
  expect(saved).toEqual(["hook0001", "hook0002"]);
  store.close();
});

test("pending cookies persist outside the profile identity and a launch clears only the ones it set", () => {
  const store = memStore();
  store.upsertProfile(parseExport(SAMPLE).profiles[0]!);
  const profileBefore = store.getProfile("k1d0cd11");
  const first = { name: "auth_token", value: "a1", domain: ".x.com", path: "/" };
  expect(store.addPendingCookies("k1d0cd11", [first, { name: "ct0", value: "c1", domain: ".x.com", path: "/" }])).toBe(2);
  const applied = store.getPendingCookies("k1d0cd11");
  // Added while that launch set the others: replaces the same key, stays pending.
  store.addPendingCookies("k1d0cd11", [{ ...first, value: "a2" }]);
  store.clearPendingCookies("k1d0cd11", applied);
  expect(store.getPendingCookies("k1d0cd11")).toEqual([{ ...first, value: "a2" }]);
  expect(store.pendingCookieCounts()).toEqual(new Map([["k1d0cd11", 1]]));
  // Profile edits never touch pending cookies, and the profile does not carry them.
  store.upsertProfile({ ...store.getProfile("k1d0cd11")!, name: "renamed" });
  expect(store.getPendingCookies("k1d0cd11")).toHaveLength(1);
  expect(store.getProfile("k1d0cd11")).toEqual({ ...profileBefore!, name: "renamed" });
  expect(() => store.addPendingCookies("missing", [first])).toThrow("Unknown profile");
});

test("a launch row keeps the identity the browser was launched with", () => {
  const store = memStore();
  store.upsertProfile(parseExport(SAMPLE).profiles[0]!);
  const persona = { proxy: { type: "http" as const, host: "1.2.3.4", port: "8080", user: "u", pass: "p" }, timezone: "Europe/Paris", screenWidth: 1680 };
  store.recordLaunch({ profileId: "k1d0cd11", pid: 1, debugPort: 9412, ws: "ws://x", startedAt: 1, persona });
  expect(store.getLaunch("k1d0cd11")!.persona).toEqual(persona);
  store.recordLaunch({ profileId: "k1d0cd11", pid: 1, debugPort: 9412, ws: "ws://x", startedAt: 1 });
  expect(store.getLaunch("k1d0cd11")!.persona).toBeUndefined();
});

test("resetIdentity clears the saved session and cookies and keeps the account fields", () => {
  const store = memStore();
  const p = parseExport(SAMPLE).profiles[0]!;
  store.upsertProfile({ ...p, tags: ["t"], extensions: ["ext"], hardware: { cores: 8 } });
  store.markSeeded(p.id);
  store.saveSessionBundle(p.id, JSON.stringify({ cookies: [{ name: "a", value: "b", domain: ".x.com", path: "/" }] }));
  store.addPendingCookies(p.id, [{ name: "ct0", value: "c", domain: ".x.com", path: "/" }]);
  store.setDisplayScale(p.id, 1.5);
  store.saveObservedFingerprint(p.id, { ua: "old" }, { status: "match" } as any);

  const saved = store.getProfile(p.id)!;
  const { hardware: _hardware, displayScale: _scale, fpObserved: _observed, fpVerdict: _verdict, ...rest } = saved;
  store.resetIdentity({ ...rest, fingerprintSeed: 424242, screenWidth: 1920, screenHeight: 1080, cookies: [], seeded: false });

  const reset = store.getProfile(p.id)!;
  expect(store.getSessionBundle(p.id)).toBeNull();
  expect(store.getPendingCookies(p.id)).toEqual([]);
  expect(reset).toMatchObject({ cookies: [], seeded: false, fingerprintSeed: 424242, screenWidth: 1920, screenHeight: 1080 });
  for (const key of ["hardware", "displayScale", "fpObserved", "fpExpected", "fpVerdict"]) expect(reset).not.toHaveProperty(key);
  expect(reset).toMatchObject({ name: saved.name, group: saved.group, password: saved.password, twofa: saved.twofa, proxy: saved.proxy, tags: ["t"], extensions: ["ext"] });
  store.close();
});

test("store persists cloudVersion in roster fields and clears displayScale and identity on authoritative restores", () => {
  const store = memStore();
  const base = parseExport(SAMPLE).profiles[0]!;
  store.upsertProfile({
    ...base,
    chromiumRuntime: "aliasmode",
    displayScale: 1.5,
    identity: { gpu: { vendor: "nvidia", anchor: "windows-d3d11-nvidia-0947761dfbe9" }, mediaCatalogue: 2 },
  });
  store.setCloudVersion(base.id, 4);
  expect(store.listRosterFields().get(base.id)?.cloudVersion).toBe(4);

  store.setDisplayScale(base.id, undefined);
  store.setIdentity(base.id, undefined);
  store.setCloudVersion(base.id, 5);
  const reloaded = store.getProfile(base.id)!;
  expect(reloaded.displayScale).toBeUndefined();
  expect(reloaded.identity).toBeUndefined();
  expect(store.listRosterFields().get(base.id)?.cloudVersion).toBe(5);
  store.close();
});

test("a note is stored, kept by other edits and removed by an empty one", () => {
  const store = new ProfileStore(":memory:");
  const made = buildNewProfile({ name: "Noted", notes: " Warm up\nuntil Friday " }, () => false);
  store.upsertProfile(made);
  expect(store.getProfile(made.id)!.notes).toBe("Warm up\nuntil Friday");
  // The text export has one line per field.
  expect(serializeAdsTxt([store.getProfile(made.id)!])).toContain("\nnotes=Warm up until Friday\n");
  store.upsertProfile({ ...store.getProfile(made.id)!, name: "Renamed" });
  expect(store.getProfile(made.id)).toMatchObject({ name: "Renamed", notes: "Warm up\nuntil Friday" });
  store.upsertProfile({ ...store.getProfile(made.id)!, notes: "" });
  // Kept as an empty string, so the next Cloud save removes the note there too.
  expect(store.getProfile(made.id)!.notes).toBe("");
  store.close();
});

test("a proxy's exit country change is kept until it is dismissed or the old country returns", () => {
  const store = new ProfileStore(":memory:");
  const note = (country: string | undefined, ip: string, rotating?: boolean) => {
    store.noteProxyExit("p", { country, ip, rotating });
    return store.listProxyCountryChanges().get("p");
  };
  expect(note("US", "203.0.113.1")).toBeUndefined();
  // The same address is the same exit, whatever country another lookup service names.
  expect(note("CA", "203.0.113.1")).toBeUndefined();
  // An answer without a country says nothing yet: the country that comes later for that address counts.
  expect(note(undefined, "203.0.113.2")).toBeUndefined();
  expect(note("DE", "203.0.113.2")).toEqual({ from: "US", to: "DE" });
  expect(note("de", "203.0.113.3")).toEqual({ from: "US", to: "DE" });
  expect(note("FR", "203.0.113.4")).toEqual({ from: "US", to: "FR" });
  expect(note("US", "203.0.113.5")).toBeUndefined();
  note("DE", "203.0.113.6");
  store.dismissProxyCountryChange("p");
  expect(note("DE", "203.0.113.7")).toBeUndefined();
  expect(note("US", "203.0.113.8")).toEqual({ from: "DE", to: "US" });
  // A rotating proxy does not warn, also at a later lookup that says nothing about rotation.
  expect(note("FR", "203.0.113.9", true)).toBeUndefined();
  expect(note("GB", "203.0.113.10")).toBeUndefined();
  expect(note("US", "203.0.113.11", false)).toEqual({ from: "GB", to: "US" });
  // One answer cannot show that a rotating proxy stopped rotating.
  note("FR", "203.0.113.12", true);
  store.noteProxyExit("p", { country: "GB", ip: "203.0.113.13", rotating: false, successes: 1 });
  expect(store.listProxyCountryChanges().size).toBe(0);
  store.keepProxyChecks(new Set());
  expect(store.listProxyCountryChanges().size).toBe(0);
  store.close();
});

test("a country that an earlier version saved with a check is the last known one", () => {
  const dir = mkdtempSync(join(tmpdir(), "proxy-exits-"));
  const path = join(dir, "profiles.db");
  const old = new ProfileStore(path);
  old.saveProxyCheck("p", { status: "working", country: "US", ip: "203.0.113.1", checkedAt: 1 });
  old.close();
  const store = new ProfileStore(path);
  store.noteProxyExit("p", { country: "DE", ip: "203.0.113.2" });
  expect(store.listProxyCountryChanges().get("p")).toEqual({ from: "US", to: "DE" });
  store.close();
  rmSync(dir, { recursive: true, force: true });
});
