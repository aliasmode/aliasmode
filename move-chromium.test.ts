import { expect, test } from "bun:test";
import { buildNewProfile } from "./create.ts";
import { moveToAliasmodeChromium } from "./move-chromium.ts";
import { decodePortableProfile, encodePortableProfile } from "./portable-profile.ts";
import { ProfileStore } from "./store.ts";
import type { Profile } from "./types.ts";

const cookie = (value: string) => ({ name: "sid", value, domain: ".example.com", path: "/", secure: true, httpOnly: true }) as any;
const bundle = (value: string) => JSON.stringify({ cookies: [cookie(value)], origins: [{ origin: "https://example.com", localStorage: [{ name: "k", value }] }], tabs: ["https://example.com/"] });
const cloak = (): Profile => ({
  ...buildNewProfile({ engine: "chromium", platformOs: "windows", name: "Shop 7", group: "Shops", notes: "main", proxy: { type: "http", host: "1.2.3.4", port: 80, user: "u", pass: "p" } } as any, () => false),
  chromiumRuntime: undefined, identity: undefined, hardware: { cores: 8 } as any, cookies: [cookie("old")], tags: ["vip"], extensions: ["a".repeat(32)],
});
const supported = () => true;

function local(options: { saved?: boolean } = {}) {
  const store = new ProfileStore(":memory:");
  const old = cloak();
  store.upsertProfiles([old]);
  const calls: string[] = [];
  let running = false;
  const launch = (id: string) => store.recordLaunch({ profileId: id, pid: 1, debugPort: 9412, ws: "ws://old", startedAt: Date.now() } as any);
  const launcher: any = {
    start: async (id: string) => { calls.push("start"); launch(id); running = true; },
    active: async () => running,
    captureLocalSession: async (id: string) => { calls.push("capture"); if (options.saved === false) return false; store.saveSessionBundle(id, bundle("new")); return true; },
    stop: async (id: string) => { calls.push("stop"); store.clearLaunch(id); running = false; return true; },
    cacheCleanupSettled: async () => {},
  };
  const open = (id: string) => { launch(id); running = true; };
  return { store, old, calls, launch, open, launcher };
}

test.skipIf(process.platform === "darwin")("a CloakBrowser profile moves with its latest logins, its number and its settings; the old one is in Trash", async () => {
  const { store, old, calls, launch, launcher } = local();
  const serial = store.getSerial(old.id);
  // The person closed the window a moment ago: the launch record is still there, and the latest logins are only in its browser data.
  launch(old.id);
  const { newProfileId } = await moveToAliasmodeChromium({ launcher, store, supported }, old.id);
  expect(calls).toEqual(["start", "capture", "stop"]);
  const moved = store.getProfile(newProfileId)!;
  expect(moved).toMatchObject({
    chromiumRuntime: "aliasmode", name: "Shop 7", group: "Shops", notes: "main", tags: ["vip"], extensions: old.extensions, proxy: old.proxy,
    fingerprintSeed: old.fingerprintSeed, screenWidth: old.screenWidth, screenHeight: old.screenHeight, platformOs: "windows", customNo: String(serial), seeded: false,
  });
  expect(moved.hardware).toBeUndefined();
  expect(moved.cookies.map((c) => c.value)).toEqual(["new"]);
  // The next start restores the whole session, not only the cookies.
  expect(store.getPendingSessionBundle(newProfileId)).toBe(bundle("new"));
  expect(store.getProfile(old.id)).toBeNull();
  expect(store.isTrashed(old.id)).toBe(true);
  store.close();
});

test.skipIf(process.platform === "darwin")("a profile that never opened moves without a browser, with the cookies that wait for it", async () => {
  const { store, old, calls, launcher } = local();
  store.addPendingCookies(old.id, [cookie("added")]);
  const { newProfileId } = await moveToAliasmodeChromium({ launcher, store, supported }, old.id);
  expect(calls).toEqual([]);
  expect(store.getProfile(newProfileId)!.cookies.map((c) => c.value)).toEqual(["old"]);
  expect(store.getPendingCookies(newProfileId).map((c) => c.value)).toEqual(["added"]);
  store.close();
});

test("nothing moves when the logins cannot be read, or the profile is not a CloakBrowser one", async () => {
  const { store, old, calls, open, launcher } = local({ saved: false });
  open(old.id);
  await expect(moveToAliasmodeChromium({ launcher, store, supported }, old.id)).rejects.toThrow("nothing was moved");
  // The open browser was read as it is, and closed.
  expect(calls).toEqual(["capture", "stop"]);
  expect(store.listProfiles().map((p) => p.id)).toEqual([old.id]);
  const firefox = buildNewProfile({ engine: "firefox", name: "F" } as any, () => false);
  store.upsertProfiles([firefox]);
  await expect(moveToAliasmodeChromium({ launcher, store, supported }, firefox.id)).rejects.toThrow("Only CloakBrowser");
  await expect(moveToAliasmodeChromium({ launcher, store, supported: () => false }, old.id)).rejects.toThrow("cannot run");
  await expect(moveToAliasmodeChromium({ launcher, store, supported, scriptBusy: () => true }, old.id)).rejects.toThrow("script");
  await expect(moveToAliasmodeChromium({ launcher, store, supported, remote: {} }, old.id)).rejects.toThrow("Remote");
  await expect(moveToAliasmodeChromium({ launcher, store, supported }, "missing")).rejects.toThrow("no such profile");
  store.close();
});

test.skipIf(process.platform === "darwin")("a Cloud profile closes, is copied into its folder and goes to Trash; a refusal changes nothing", async () => {
  const store = new ProfileStore(":memory:");
  const old = cloak();
  store.upsertProfiles([old]);
  store.recordLaunch({ profileId: old.id, pid: 1, debugPort: 9412, ws: "ws://old", startedAt: 1 } as any);
  const calls: any[] = [];
  let permission = "edit", settled = true, trashError: Error | undefined;
  let saved = bundle("stale");
  let version = 3;
  const cloudClient: any = {
    getProfile: async () => ({ ok: true, profile: { id: old.id, group: "Team", version, permission, activeOpens: store.getLaunch(old.id) ? [{}] : [] }, payload: encodePortableProfile(old, saved) }),
    trashProfile: async (id: string, request: any) => { calls.push(["trash", id, request.expectedVersion]); if (trashError) throw trashError; },
  };
  const cloudBrowser: any = {
    close: async (id: string) => { calls.push(["close"]); store.clearLaunch(id); saved = bundle("fresh"); version = 4; return { closed: true }; },
    sessionSettled: () => settled,
    importProfiles: async (folder: string, profiles: any[]) => { calls.push(["import", folder, profiles]); },
  };
  const deps = { launcher: {} as any, store, supported, cloudBrowser, cloudClient };
  permission = "view";
  await expect(moveToAliasmodeChromium(deps, old.id)).rejects.toThrow("not change it");
  expect(calls).toEqual([]);
  permission = "edit";
  const { newProfileId, warning } = await moveToAliasmodeChromium(deps, old.id);
  expect(warning).toBeUndefined();
  expect(calls.map((call) => call[0])).toEqual(["close", "import", "trash"]);
  expect(calls[1][1]).toBe("Team");
  expect(calls[2]).toEqual(["trash", old.id, 4]);
  // What Cloud receives opens on AliasMode Chromium with the last saved session.
  const sent = decodePortableProfile(encodePortableProfile(calls[1][2][0], calls[1][2][0].sessionBundle));
  expect(sent.profile).toMatchObject({ id: newProfileId, chromiumRuntime: "aliasmode", name: "Shop 7", fingerprintSeed: old.fingerprintSeed });
  expect(JSON.parse(sent.sessionBundle).cookies[0].value).toBe("fresh");
  calls.length = 0;
  settled = false;
  await expect(moveToAliasmodeChromium(deps, old.id)).rejects.toThrow("still saving");
  expect(calls).toEqual([]);
  settled = true;
  trashError = new Error("offline");
  expect((await moveToAliasmodeChromium(deps, old.id)).warning).toContain("could not go to Trash");
  store.close();
});
