import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppConfigStore } from "./app-config.ts";
import { ipCheckAfterOpen, ipCheckUrl, type IpCheck } from "./ip-check.ts";
import { canonicalUserPageUrl } from "./session.ts";
import { ProfileStore } from "./store.ts";
import type { Profile, ProxySpec } from "./types.ts";
import { handleUiRequest } from "./ui.ts";

const proxy = (host: string): ProxySpec => ({ type: "socks5", host, port: "1080", user: "u", pass: "p" });
const profile = (id: string, over: Partial<Profile> = {}): Profile => ({
  id, accId: id, name: id, group: "", platform: "facebook.com", proxy: proxy("10.0.0.1"), cookies: [],
  ua: "Mozilla/5.0", username: "", password: "", twofa: "", seeded: false, timezone: "", screenWidth: 1920, screenHeight: 1080, fingerprintSeed: 1234, ...over,
}) as Profile;
const data = (check: IpCheck | null) => Object.fromEntries(new URLSearchParams(new URL(check!.url!).hash.slice(1)));

test("the page opens in an empty profile and after a proxy change, never beside restored tabs", () => {
  const store = new ProfileStore(":memory:");
  store.upsertProfiles([profile("a"), profile("b"), profile("c", { proxy: proxy("10.0.0.2") })]);
  // A first open with imported tabs: only remember the proxy.
  expect(ipCheckAfterOpen(store, "b", { restoredTabs: true })).toEqual({ url: null, unlessRestored: false });
  expect(data(ipCheckAfterOpen(store, "a", {}))).toEqual({ am: "1" });
  expect(ipCheckAfterOpen(store, "a", { nativeSessionRestored: true })).toEqual({ url: null, unlessRestored: false });
  expect(ipCheckAfterOpen(store, "a", { reattached: true })).toBeNull();
  // The browser opened its last session but shows no page yet: wait for its tabs first.
  expect(ipCheckAfterOpen(store, "a", { nativeSessionLoaded: true })!.unlessRestored).toBe(true);

  store.upsertProfile(profile("a", { proxy: null }));
  const changed = ipCheckAfterOpen(store, "a", { nativeSessionRestored: true, nativeSessionLoaded: true });
  expect(data(changed)).toEqual({ am: "1", noproxy: "1", changed: "1" });
  expect(changed!.unlessRestored).toBe(false);
  // The change shows once.
  expect(ipCheckAfterOpen(store, "a", { nativeSessionRestored: true })!.url).toBeNull();
  store.close();
});

test("facts about the profile stay after # and the page follows the app language", () => {
  const facts = { noProxy: false, changed: false };
  expect(ipCheckUrl(facts)).toBe("https://ipscore.gg/#am=1");
  expect(ipCheckUrl(facts, "zh-TW")).toStartWith("https://ipscore.gg/zh/#am=1");
  expect(ipCheckUrl(facts, "ru-RU")).toStartWith("https://ipscore.gg/ru/#am=1");
});

test("the page is not a saved tab; the site opened by the user is", () => {
  expect(canonicalUserPageUrl(ipCheckUrl({ noProxy: false, changed: false }, "zh-CN"))).toBeNull();
  expect(canonicalUserPageUrl("https://ipscore.gg/")).toBe("https://ipscore.gg/");
});

test("only an open in the app shows the page, and one switch turns it off", async () => {
  const store = new ProfileStore(":memory:");
  store.upsertProfile(profile("a"));
  const appConfig = new AppConfigStore(join(mkdtempSync(join(tmpdir(), "ip-check-")), "config.json"));
  appConfig.setMode("local");
  const shown: Array<[string, IpCheck]> = [];
  const launcher = { start: async () => ({ ws: "ws://browser", port: 1, nativeSessionRestored: false }) } as never;
  const post = (path: string, body?: unknown) => handleUiRequest(new Request(`http://x/ui/api/${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}),
  }), launcher, store, null, { appConfig, openIpCheck: async (ws, check) => { shown.push([ws, check]); throw new Error("page failed"); } });

  expect((await post("profiles/a/open"))!.status).toBe(200);
  expect(shown).toHaveLength(1);
  expect(shown[0]![0]).toBe("ws://browser");
  expect((await post("ip-check", { off: "yes" }))!.status).toBe(400);
  expect(await (await post("ip-check", { off: true }))!.json()).toEqual({ ok: true, off: true });
  expect((await post("profiles/a/open"))!.status).toBe(200);
  expect(shown).toHaveLength(1);
  expect(await (await post("ip-check", { off: false }))!.json()).toEqual({ ok: true, off: false });
  expect(appConfig.read().ipCheckOff).toBeUndefined();
  store.close();
});
