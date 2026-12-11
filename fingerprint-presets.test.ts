import { test, expect } from "bun:test";
import { creationFingerprintEdits, normalizePresetName, normalizePresetSettings } from "./fingerprint-presets.ts";
import { ProfileStore } from "./store.ts";
import { handleUiRequest } from "./ui.ts";

function jsonPost(path: string, body: unknown): Request {
  return new Request(`http://x${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("preset settings are validated like profile edits and blank ones are dropped", () => {
  expect(normalizePresetSettings({
    screen: " 1920*1080 ",
    platformOs: "Windows",
    timezone: "Europe/Paris",
    locale: "fr-fr",
    cores: "8",
    blockMedia: true,
  })).toEqual({ screen: "1920x1080", platformOs: "windows", timezone: "Europe/Paris", locale: "fr-FR", cores: "8", blockMedia: true });
  expect(normalizePresetSettings({ screen: "", platformOs: "", timezone: " ", cores: "", blockMedia: false })).toEqual({});
  expect(normalizePresetSettings(null)).toEqual({});
  expect(() => normalizePresetSettings({ screen: "big" })).toThrow("invalid resolution");
  expect(() => normalizePresetSettings({ timezone: "Mars/Olympus" })).toThrow("invalid timezone");
  expect(() => normalizePresetSettings({ cores: "0" })).toThrow("invalid CPU cores");
  expect(() => normalizePresetSettings({ platformOs: "amiga" })).toThrow("invalid operating system");
});

test("preset names are trimmed and bounded", () => {
  expect(normalizePresetName("  US   Windows ")).toBe("US Windows");
  expect(() => normalizePresetName(" ")).toThrow("preset name is required");
  expect(() => normalizePresetName("x".repeat(61))).toThrow("at most 60");
});

test("creation edits carry only the typed fingerprint fields", () => {
  expect(creationFingerprintEdits({})).toEqual({});
  expect(creationFingerprintEdits({ timezone: "", locale: " ", cores: "", blockMedia: false })).toEqual({});
  expect(creationFingerprintEdits({ timezone: "Asia/Tokyo", locale: "ja-JP", cores: "4", blockMedia: true }))
    .toEqual({ timezone: "Asia/Tokyo", locale: "ja-JP", cores: "4", blockMedia: true });
});

test("the store keeps one default preset and deletes by name", () => {
  const s = new ProfileStore(":memory:");
  s.saveFingerprintPreset({ name: "b", settings: { screen: "1366x768" }, isDefault: true });
  s.saveFingerprintPreset({ name: "a", settings: { timezone: "UTC" }, isDefault: true });
  expect(s.listFingerprintPresets()).toEqual([
    { name: "a", settings: { timezone: "UTC" }, isDefault: true },
    { name: "b", settings: { screen: "1366x768" }, isDefault: false },
  ]);
  s.saveFingerprintPreset({ name: "a", settings: { cores: "6" }, isDefault: false });
  expect(s.listFingerprintPresets()[0]).toEqual({ name: "a", settings: { cores: "6" }, isDefault: false });
  expect(s.deleteFingerprintPreset("a")).toBe(true);
  expect(s.deleteFingerprintPreset("a")).toBe(false);
  expect(s.listFingerprintPresets().map((preset) => preset.name)).toEqual(["b"]);
  s.close();
});

test("preset routes save, list and delete presets", async () => {
  const s = new ProfileStore(":memory:");
  const saved = await (await handleUiRequest(jsonPost("/ui/api/fingerprint-presets", {
    name: "US desktop",
    settings: { screen: "1920x1080", timezone: "America/New_York", locale: "en-US" },
    isDefault: true,
  }), {} as any, s))!.json();
  expect(saved).toEqual({
    ok: true,
    presets: [{ name: "US desktop", settings: { screen: "1920x1080", timezone: "America/New_York", locale: "en-US" }, isDefault: true }],
  });
  const listed = await (await handleUiRequest(new Request("http://x/ui/api/fingerprint-presets"), {} as any, s))!.json();
  expect(listed.presets).toEqual(saved.presets);

  const bad = await handleUiRequest(jsonPost("/ui/api/fingerprint-presets", { name: "bad", settings: { cores: "999" } }), {} as any, s);
  expect(bad!.status).toBe(400);
  expect((await bad!.json()).error).toContain("invalid CPU cores");

  const deleted = await (await handleUiRequest(jsonPost("/ui/api/fingerprint-presets/delete", { name: "US desktop" }), {} as any, s))!.json();
  expect(deleted).toEqual({ ok: true, presets: [] });
  const missing = await handleUiRequest(jsonPost("/ui/api/fingerprint-presets/delete", { name: "US desktop" }), {} as any, s);
  expect(missing!.status).toBe(404);
  s.close();
});

test("preset routes refuse cross-origin and non-JSON writes", async () => {
  const s = new ProfileStore(":memory:");
  const crossOrigin = await handleUiRequest(new Request("http://x/ui/api/fingerprint-presets", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://evil.example" },
    body: JSON.stringify({ name: "x", settings: {} }),
  }), {} as any, s);
  expect(crossOrigin!.status).toBe(403);
  const form = await handleUiRequest(new Request("http://x/ui/api/fingerprint-presets", { method: "POST", body: "name=x" }), {} as any, s);
  expect(form!.status).toBe(415);
  expect(s.listFingerprintPresets()).toEqual([]);
  s.close();
});

test("a new profile takes the preset's timezone, language, CPU and save-traffic settings", async () => {
  const s = new ProfileStore(":memory:");
  const res = await handleUiRequest(jsonPost("/ui/api/profiles", {
    name: "preset",
    engine: "chromium",
    chromiumRuntime: "cloakbrowser",
    screen: "1600x900",
    platformOs: "windows",
    timezone: "Asia/Tokyo",
    locale: "ja-JP",
    cores: "6",
    blockMedia: true,
  }), {} as any, s);
  const body = await res!.json();
  expect(body.ok).toBe(true);
  const profile = s.getProfile(body.id)!;
  expect([profile.screenWidth, profile.screenHeight, profile.platformOs]).toEqual([1600, 900, "windows"]);
  expect(profile.timezone).toBe("Asia/Tokyo");
  expect(profile.timezoneManual).toBe(true);
  expect(profile.locale).toBe("ja-JP");
  expect(profile.localeManual).toBe(true);
  expect(profile.hardware).toEqual({ cores: 6 });
  expect(profile.blockMedia).toBe(true);
  s.close();
});

test("a new profile with an invalid preset value is refused before it is saved", async () => {
  const s = new ProfileStore(":memory:");
  const res = await handleUiRequest(jsonPost("/ui/api/profiles", { name: "bad", timezone: "Nowhere/Land" }), {} as any, s);
  expect(res!.status).toBe(400);
  expect(s.count()).toBe(0);
  s.close();
});
