import { expect, test } from "bun:test";
import {
  completeProfileFingerprint, createFirefoxProfileConfig, firefoxGraphicsRenderer, firefoxLaunchConfig, firefoxStartupPrefs, graphicsIdentity,
  hostPersonaOs, intelMacGraphicsVendor, setFirefoxScreen,
} from "./firefox-config.ts";
import { launchWindow } from "./fingerprint.ts";
import macVoiceLists from "./firefox-data/mac-voices.json";
import { firefoxVoices } from "./firefox-media.ts";
import { encodePortableProfile, decodePortableProfile } from "./portable-profile.ts";
import { isSoftwareRenderer } from "./software-host.ts";
import type { FirefoxProfileConfig, JsonValue, Profile } from "./types.ts";

function profile(fingerprintSeed: number, config: Record<string, JsonValue> = {}, runtimeVersion = "156.0.1-beta.36"): Profile {
  return {
    id: `firefox-${fingerprintSeed}`, accId: "", name: "", group: "", username: "", password: "", twofa: "",
    proxy: null, ua: "", timezone: "", screenWidth: 1920, screenHeight: 1080, fingerprintSeed,
    cookies: [], seeded: false, engine: "firefox",
    firefox: { version: 1, runtimeVersion, config: { "navigator.platform": "Win32", ...config } },
  };
}

const isUint = (value: JsonValue | undefined) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff;
const isStrings = (value: JsonValue | undefined) => Array.isArray(value) && value.every((item) => typeof item === "string");

/** The engine crashes on a value of the wrong type (settings/properties.json of the 156 engine). */
function expectEngineTypes(config: Record<string, JsonValue>) {
  expect(isUint(config["aliasmode:canvasSeed"])).toBe(true);
  expect(config).not.toHaveProperty("aliasmode:textSeed");
  if (config.voices !== undefined) expect(config["voices:blockIfNotDefined"]).toBeBoolean();
  expect(config["mediaDevices:enabled"]).toBeBoolean();
  for (const kind of ["micros", "webcams", "speakers"]) expect(isUint(config[`mediaDevices:${kind}`])).toBe(true);
  for (const [count, list] of [["micros", "microphone"], ["webcams", "webcam"], ["speakers", "speaker"]]) {
    for (const suffix of ["Labels", "Groups"]) {
      const values = config[`mediaDevices:${list}${suffix}`];
      expect(isStrings(values)).toBe(true);
      expect((values as string[]).length).toBe(config[`mediaDevices:${count}`] as number);
    }
  }
  // Spare devices: two more cameras, and a microphone only for a profile without one.
  for (const [list, count] of [["Webcam", 2], ["Microphone", config["mediaDevices:micros"] ? 0 : 1]] as const) {
    for (const suffix of ["Labels", "Groups"]) {
      const values = config[`mediaDevices:spare${list}${suffix}`];
      expect(isStrings(values)).toBe(true);
      expect(values).toHaveLength(count);
    }
  }
  const cameras = [...config["mediaDevices:webcamLabels"] as string[], ...config["mediaDevices:spareWebcamLabels"] as string[]];
  expect(new Set(cameras).size).toBe(cameras.length);
  for (const voice of (config.voices ?? []) as Record<string, JsonValue>[]) {
    expect(Object.keys(voice).sort()).toEqual(["isDefault", "isLocalService", "lang", "name", "voiceUri"]);
    for (const key of ["lang", "name", "voiceUri"]) expect(voice[key]).toBeString();
    for (const key of ["isDefault", "isLocalService"]) expect(voice[key]).toBeBoolean();
  }
}

/** The voices of a Linux persona depend on the computer's OS, those of a macOS persona on the version of a Mac, so these tests run as a Linux computer. */
const onLinux = (p: Profile) => firefoxLaunchConfig(p, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, "linux");

test("each Firefox launch gets canvas and text seeds, voices and media devices from its profile seed, never stored, and no audio seed", () => {
  const one = profile(3983315515, { "navigator.globalPrivacyControl": true, "canvas:seed": 7, "fonts:spacing_seed": 8, "audio:seed": 9 });
  const saved = structuredClone(one.firefox);
  const first = onLinux(one);
  expectEngineTypes(first);
  expect((first.voices as JsonValue[]).length).toBeGreaterThan(0);
  expect(first["voices:blockIfNotDefined"]).toBe(true);
  expect(first["mediaDevices:enabled"]).toBe(true);
  // Not the rate and channels of this computer's sound device, which all its profiles would show.
  expect(first).toMatchObject({ "AudioContext:sampleRate": 48000, "AudioContext:maxChannelCount": 2 });
  // 156 ignores the canvas and font seeds; privacy control without its Sec-GPC header is a tell. Stock
  // Firefox renders audio the same on every OS, and an audio seed only added noise to exact signals.
  for (const key of ["canvas:seed", "fonts:spacing_seed", "navigator.globalPrivacyControl", "aliasmode:windowLabel", "aliasmode:windowBadge", "audio:seed"]) {
    expect(first).not.toHaveProperty(key);
  }
  expect(onLinux(structuredClone(one))).toEqual(first);
  expect(one.firefox).toEqual(saved);
  const other = onLinux(profile(2354318635));
  expect(other["aliasmode:canvasSeed"]).not.toBe(first["aliasmode:canvasSeed"]);
});

test("a profile without a stored oscpu gets its own system's at launch, not the computer's", () => {
  const oscpu = (platform: string, stored?: string) => firefoxLaunchConfig(profile(7, {
    "navigator.platform": platform, ...(stored ? { "navigator.oscpu": stored } : {}),
  }))["navigator.oscpu"];
  expect(["Win32", "MacIntel", "Linux x86_64"].map((platform) => oscpu(platform))).toEqual([
    "Windows NT 10.0; Win64; x64", "Intel Mac OS X 10.15", "Linux x86_64",
  ]);
  expect(oscpu("Win32", "Windows NT 10.0")).toBe("Windows NT 10.0");
});

test("a Firefox launch keeps a seed, voice list or media device set that the profile stores", () => {
  const config = firefoxLaunchConfig(profile(7, { "aliasmode:canvasSeed": 42, voices: [], "voices:blockIfNotDefined": false, "mediaDevices:enabled": false }));
  expect(config).toMatchObject({ "aliasmode:canvasSeed": 42, voices: [], "voices:blockIfNotDefined": false, "mediaDevices:enabled": false });
  expect(Object.keys(config).filter((key) => key.startsWith("mediaDevices:"))).toEqual(["mediaDevices:enabled"]);
});

test.each([
  ["Win32", "de-DE", /^urn:moz-tts:sapi:Microsoft [A-Za-z]+ - German \(Germany\)\?de-DE$/, "macos"],
  ["MacIntel", "en-US", /^urn:moz-tts:osx:com\.apple\./, "windows"],
] as const)("Firefox voices and media devices follow the %s persona and %s locale on another OS", (platform, locale, uri, host) => {
  const config = firefoxLaunchConfig({ ...profile(11, { "navigator.platform": platform, "navigator.language": locale }), locale },
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, host);
  expectEngineTypes(config);
  const voices = config.voices as Array<{ voiceUri: string; isDefault: boolean }>;
  expect(voices.some((voice) => uri.test(voice.voiceUri))).toBe(true);
  expect(config["voices:blockIfNotDefined"]).toBe(true);
  // Stock Firefox marks the system voice of the display language as the default on macOS only.
  expect(voices.filter((voice) => voice.isDefault).map((voice) => voice.voiceUri))
    .toEqual(platform === "MacIntel" ? [expect.stringMatching(/^urn:moz-tts:osx:com\.apple\.voice\.(super-)?compact\.en-US\.Samantha$/)] : []);
});

test("a profile of the computer's own OS lists a stock system's voices, not those installed there; a Linux one shows them", () => {
  const launch = (platform: string, host: "windows" | "macos" | "linux") =>
    firefoxLaunchConfig(profile(11, { "navigator.platform": platform }), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, host);
  for (const [platform, host] of [["Win32", "windows"], ["MacIntel", "macos"]] as const) {
    expectEngineTypes(launch(platform, host));
    expect(launch(platform, host).voices).toEqual(launch(platform, "linux").voices!);
    expect(launch(platform, host)["voices:blockIfNotDefined"]).toBe(true);
  }
  for (const key of ["voices", "voices:blockIfNotDefined", "voices:speechd"]) expect(launch("Linux x86_64", "linux")).not.toHaveProperty(key);
  // On a Mac the list is that of its own macOS version.
  for (const [macos, stock] of [[15, "15.7.9"], [26, "26.6.2"], [27, "26.6.2"]] as const) for (let seed = 1; seed <= 12; seed++) {
    const names = (firefoxVoices("macos", "en-US", seed, macos) as Array<{ name: string }>).map((voice) => voice.name).sort();
    expect(names).toEqual(macVoiceLists.find((list) => list.macos === stock)!.voices.map(([name]) => name!).sort());
  }
  expect((["win32", "darwin", "linux"] as const).map(hostPersonaOs)).toEqual(["windows", "macos", "linux"]);
});

test("a Linux persona on another OS sends the speech-dispatcher voice grid of a stock Ubuntu, one release per seed", () => {
  const launch = (seed: number, host: "windows" | "macos") => firefoxLaunchConfig(profile(seed, { "navigator.platform": "Linux x86_64" }),
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, host);
  const grids = new Set<string>();
  for (let seed = 1; seed <= 40; seed++) {
    const config = launch(seed, seed % 2 ? "windows" : "macos");
    expectEngineTypes(config);
    expect(config).not.toHaveProperty("voices");
    const grid = config["voices:speechd"] as { languages: string[][]; variants: string[] };
    expect(grid.languages.length).toBeGreaterThan(100);
    expect(grid.variants.length).toBeGreaterThan(100);
    expect(grid.languages.every((entry) => entry.length === 2)).toBe(true);
    grids.add(JSON.stringify(grid));
    expect(config["voices:speechd"]).toEqual(launch(seed, "windows")["voices:speechd"]);
  }
  expect(grids.size).toBe(2);
});

test("a proxied Firefox launch shows the proxy exit IP as WebRTC's public address in its own family", () => {
  const proxy = { type: "http" as const, host: "gate.example.net", port: "8080", user: "", pass: "" };
  const proxied = { ...profile(9, { "webrtc:ipv4": "198.51.100.1" }), proxy };
  const v4 = firefoxLaunchConfig(proxied, undefined, undefined, "203.0.113.7");
  expect(v4["webrtc:ipv4"]).toBe("203.0.113.7");
  expect(v4).not.toHaveProperty("webrtc:ipv6");
  const v6 = firefoxLaunchConfig({ ...profile(9), proxy }, undefined, undefined, "2001:db8::7");
  expect(v6["webrtc:ipv6"]).toBe("2001:db8::7");
  expect(v6).not.toHaveProperty("webrtc:ipv4");
  // Without an exit IP, or without a proxy, the launch config stays as before.
  expect(firefoxLaunchConfig({ ...profile(9), proxy })).not.toHaveProperty("webrtc:ipv4");
  expect(firefoxLaunchConfig(profile(9), undefined, undefined, "203.0.113.7")).not.toHaveProperty("webrtc:ipv4");
  expect(proxied.firefox!.config["webrtc:ipv4"]).toBe("198.51.100.1");
});

test("a launch with a location gives the engine Camoufox's geolocation keys", () => {
  const geolocation = { latitude: 52.53012345678901, longitude: 13.41234567890123, accuracy: 87 };
  expect(firefoxLaunchConfig(profile(9), undefined, undefined, undefined, undefined, undefined, undefined, geolocation)).toMatchObject({
    "geolocation:latitude": 52.53012345678901, "geolocation:longitude": 13.41234567890123, "geolocation:accuracy": 87,
  });
  expect(firefoxLaunchConfig(profile(9))).not.toHaveProperty("geolocation:latitude");
});

test("a Firefox launch without a proxy keeps the computer's IPv6 address from pages", () => {
  const proxy = { type: "http" as const, host: "gate.example.net", port: "8080", user: "", pass: "" };
  expect(firefoxLaunchConfig(profile(9))["network:ipv4Only"]).toBe(true);
  expect(firefoxLaunchConfig({ ...profile(9), proxy })).not.toHaveProperty("network:ipv4Only");
});

test("a Firefox launch shows the window label and badge and starts in the profile's language", () => {
  const german = { ...profile(5, { "locale:language": "de", "locale:region": "DE", "navigator.language": "de-DE" }), locale: "de-DE" };
  expect(firefoxLaunchConfig(german, { text: "Shop · #3", badge: "3" })).toMatchObject({ "aliasmode:windowLabel": "Shop · #3", "aliasmode:windowBadge": "3" });
  // A profile with no number known has a label and no badge.
  expect(firefoxLaunchConfig(german, { text: "Shop" })).not.toHaveProperty("aliasmode:windowBadge");
  expect(firefoxStartupPrefs(german)).toEqual({
    "intl.locale.requested": "de-DE", "dom.webgpu.enabled": true, "dom.webgpu.service-workers.enabled": true, "gfx.blacklist.webgpu": 4, "browser.startup.couldRestoreSession.count": -1,
    "gfx.font_rendering.fallback.async": false,
    "browser.newtabpage.enabled": true,
    // Site caches stay across closes, up to 35 MB.
    "browser.cache.disk.smart_size.enabled": false,
    "browser.cache.disk.capacity": 35 * 1024,
    "dom.quotaManager.temporaryStorage.fixedLimit": expect.any(Number),
    // No OS or network location provider.
    "geo.provider.use_corelocation": false, "geo.provider.ms-windows-location": false, "geo.provider.use_geoclue": false,
    "geo.provider.network.url": "",
  });
  expect(firefoxStartupPrefs(profile(5))["intl.locale.requested"]).toBe("en-US");
});

test("a Firefox launch leaves the list of languages to the engine, unless the profile stores its own", () => {
  const german = (list: string) => ({ ...profile(5, { "locale:language": "de", "locale:region": "DE", "navigator.language": "de-DE", "locale:all": list }), locale: "de-DE" });
  // The pair that profiles store: Firefox's own German build asks for "de, en-US, en".
  expect(firefoxLaunchConfig(german("de-DE, de"))).not.toHaveProperty("locale:all");
  expect(firefoxLaunchConfig(german("de-DE, de"))).toMatchObject({ "navigator.language": "de-DE", "locale:language": "de", "locale:region": "DE" });
  expect(firefoxLaunchConfig(german("de-DE, de, fr"))["locale:all"]).toBe("de-DE, de, fr");
});

test("a Firefox profile shows a disk of its own, not this computer's", () => {
  const disk = (seed: number, platformOs?: "macos") => Number(firefoxStartupPrefs({ ...profile(seed), ...(platformOs && { platformOs }) })["dom.quotaManager.temporaryStorage.fixedLimit"]) * 2048;
  const seeds = Array.from({ length: 40 }, (_, seed) => seed);
  const disks = seeds.map((seed) => disk(seed));
  expect(disks).toEqual(seeds.map((seed) => disk(seed)));
  expect(new Set(disks).size).toBe(40);
  // Below 100 GB a page reads a tenth of the disk, and a preference of Firefox holds 31 bits.
  for (const bytes of disks) {
    expect(bytes).toBeGreaterThan(250e9);
    expect(bytes / 2048).toBeLessThan(2 ** 31);
    expect((bytes + 4096) % 2 ** 20).toBe(0);
  }
  expect(new Set(seeds.map((seed) => disk(seed, "macos")))).toEqual(new Set([245_107_195_904, 494_384_795_648, 994_662_584_320]));
});

test("a Firefox profile with blockMedia blocks images and video autoplay, and others do not", () => {
  expect(firefoxStartupPrefs({ ...profile(5), blockMedia: true })).toMatchObject({ "permissions.default.image": 2, "media.autoplay.default": 5 });
  const off = firefoxStartupPrefs(profile(5));
  expect(off).not.toHaveProperty("permissions.default.image");
  expect(off).not.toHaveProperty("media.autoplay.default");
});

test("WebGPU shows where stock Firefox 156 has it, with an adapter only for a profile of this computer's own system", () => {
  const macos = (config: Record<string, JsonValue> = {}) => ({ ...profile(5, { "navigator.platform": "MacIntel", ...config }), platformOs: "macos" as const });
  const webgpu = (persona: Profile, platform?: NodeJS.Platform, arch?: string) => {
    const prefs = firefoxStartupPrefs(persona, platform, arch);
    // WebGPU in service workers comes with WebGPU, as in stock Firefox.
    expect(prefs["dom.webgpu.service-workers.enabled"]).toBe(prefs["dom.webgpu.enabled"]!);
    return [prefs["dom.webgpu.enabled"], prefs["gfx.blacklist.webgpu"] === 4];
  };
  const intelCard = { "webGl:vendor": "Intel Inc.", "webGl:renderer": "Intel(R) HD Graphics 400, or similar" };
  // On an Apple Silicon Mac a macOS profile claims that Mac's card family: its adapter is shown.
  expect(webgpu(macos(), "darwin", "arm64")).toEqual([true, false]);
  expect(webgpu(macos(intelCard), "darwin", "arm64")).toEqual([true, false]);
  // Elsewhere an Apple profile has navigator.gpu without an adapter; without a stored card it shows the computer's.
  expect(webgpu(macos(graphicsIdentity("macos", 1)), "win32", "x64")).toEqual([true, true]);
  expect(webgpu(macos(intelCard), "linux", "x64")).toEqual([true, true]);
  expect(webgpu(macos(), "win32", "x64")).toEqual([false, true]);
  expect(webgpu(macos(), "darwin", "x64")).toEqual([false, true]);
  // On an Intel Mac a macOS profile shows an Intel or AMD card, and stock Firefox there has no WebGPU.
  expect(webgpu(macos(graphicsIdentity("macos", 1)), "darwin", "x64")).toEqual([false, true]);
  expect(webgpu(macos(intelCard), "darwin", "x64")).toEqual([false, true]);
  // Windows always has navigator.gpu, with an adapter on Windows only; Linux has none.
  for (const [platform, arch] of [["win32", "x64"], ["win32", "arm64"], ["darwin", "arm64"], ["linux", "x64"], [undefined, undefined]] as const) {
    expect(webgpu(profile(5), platform, arch)).toEqual([true, platform !== "win32"]);
    expect(webgpu(profile(5, { "navigator.platform": "Linux x86_64" }), platform, arch)).toEqual([false, true]);
  }
});

test("a profile of another OS gets that OS's stock fonts; one of this computer's OS keeps the computer's", () => {
  const windows = profile(5);
  const macos = { ...profile(5, { "navigator.platform": "MacIntel" }), platformOs: "macos" as const };
  const linux = profile(5, { "navigator.platform": "Linux x86_64" });
  const crossOs = (prefs: Record<string, JsonValue>) => Object.keys(prefs).filter((key) => /^font\./.test(key));
  const onLinux = firefoxStartupPrefs(windows, "linux", "x64");
  expect(onLinux).toMatchObject({
    "font.name-list.serif.x-western": "Times New Roman", "font.name-list.sans-serif.x-western": "Arial",
    "font.name-list.monospace.x-western": "Consolas", "font.name-list.cursive.x-western": "Comic Sans MS",
    "font.name-list.fantasy.x-western": "", "font.name-list.emoji": "Segoe UI Emoji, Twemoji Mozilla",
    "font.name-list.sans-serif.zh-CN": "Microsoft YaHei, SimHei, Noto Sans CJK SC, Noto Sans SC",
    "font.name-list.sans-serif.x-devanagari": "Nirmala UI", "font.default.x-devanagari": "sans-serif", "font.name-list.serif.x-math": "Cambria Math, Times New Roman",
    "font.size.monospace.x-western": 13, "font.minimum-size.th": 10, "gfx.font_loader.delay": 0, "browser.tabs.inTitlebar": 1,
    "media.eme.enabled": true, "media.gmp.encoder.enabled": true,
  });
  const windowsOnMac = firefoxStartupPrefs(windows, "darwin", "arm64");
  expect(windowsOnMac).toMatchObject({ "font.name-list.emoji": "Segoe UI Emoji, Twemoji Mozilla", "font.weight-override.Impact": 400 });
  expect(windowsOnMac).not.toHaveProperty(["browser.tabs.inTitlebar"]);
  for (const prefs of [windowsOnMac, firefoxStartupPrefs(linux, "linux", "x64")]) expect(prefs).not.toHaveProperty(["media.eme.enabled"]);
  // Firefox on Linux plays no protected video until the user allows it.
  expect(firefoxStartupPrefs(linux, "win32", "x64")).toMatchObject({ "media.eme.enabled": false });
  const macOnWindows = firefoxStartupPrefs(macos, "win32", "x64");
  // Each of the 29 language groups gets its five lists, so none of this computer's own is left. One that names no font of a
  // stock computer is empty: Firefox draws it in the default font of the OS. No fantasy family has a font on Windows.
  const lists = (prefs: Record<string, JsonValue>) => Object.entries(prefs).filter(([key]) => /^font\.name-list\.(?!emoji)/.test(key));
  for (const prefs of [onLinux, windowsOnMac, macOnWindows, firefoxStartupPrefs(linux, "win32", "x64")]) expect(lists(prefs)).toHaveLength(29 * 5);
  expect(lists(onLinux).filter(([key, value]) => key.startsWith("font.name-list.fantasy.") && value !== "")).toEqual([]);
  expect(lists(macOnWindows).filter(([, value]) => /Arial(?!,)|Segoe|Consolas|Comic/.test(String(value))).map(([key]) => key)).toEqual([
    "font.name-list.sans-serif.x-western", "font.name-list.sans-serif.x-cyrillic", "font.name-list.sans-serif.he",
  ]);
  expect(macOnWindows).toMatchObject({
    "font.name-list.serif.x-western": "Times, Times New Roman", "font.name-list.sans-serif.x-western": "Helvetica, Arial",
    "font.name-list.monospace.x-western": "Menlo", "font.name-list.cursive.x-western": "Apple Chancery",
    "font.name-list.fantasy.x-western": "Papyrus", "font.name-list.emoji": "Apple Color Emoji",
    "font.name-list.monospace.x-tamil": "Menlo, InaiMathi", "font.name-list.serif.x-geor": "", "font.default.x-devanagari": "serif",
  });
  // Letters: coloured edges and wider bold ones are of Windows, and only Linux puts them on whole pixels. The other profiles have what this computer has.
  const letters = (prefs: Record<string, JsonValue>) => Object.fromEntries(Object.entries(prefs).filter(([key]) => /cleartype_level|bold_simulation|subpixel-position/.test(key)));
  expect(letters(macOnWindows)).toEqual({ "gfx.font_rendering.cleartype_params.cleartype_level": 0, "gfx.font_rendering.directwrite.bold_simulation": 0 });
  expect(letters(onLinux)).toEqual({ "gfx.text.subpixel-position.force-enabled": true });
  for (const prefs of [windowsOnMac, firefoxStartupPrefs(linux, "win32", "x64"), firefoxStartupPrefs(windows, "win32", "x64"), firefoxStartupPrefs(macos, "darwin", "arm64")])
    expect(letters(prefs)).toEqual({});
  for (const [persona, platform] of [[windows, "win32"], [macos, "darwin"], [linux, "linux"], [linux, undefined], [windows, undefined]] as const) {
    expect(crossOs(firefoxStartupPrefs(persona, platform, "x64"))).toEqual([]);
  }
});

test("no profile shows the colours, text size, scroll bars and monitor that the user of the computer chose", () => {
  const windows = profile(5);
  const macos = profile(5, { "navigator.platform": "MacIntel" });
  const linux = profile(5, { "navigator.platform": "Linux x86_64" });
  const hosts = ["win32", "darwin", "linux"] as const;
  const settings = (persona: Profile, platform: NodeJS.Platform) => Object.fromEntries(Object.entries(firefoxStartupPrefs(persona, platform, "x64"))
    .filter(([key]) => /^(ui\.(accent|highlight|selecteditem|-moz|textScale)|widget\..*use-system-size|gfx\.color_management\.(display|force))/.test(key)));
  const colours = (persona: Profile, platform: NodeJS.Platform) => Object.fromEntries(Object.entries(settings(persona, platform)).filter(([key]) => /^ui\.(?!textScale)/.test(key)));
  // The colours are those of the profile's system on every computer, also on one of the same system.
  for (const [persona, expected] of [
    [windows, {
      "ui.highlight": "#0078d4", "ui.highlight.dark": "rgba(0, 221, 255, 0.306)", "ui.highlighttext": "#ffffff", "ui.highlighttext.dark": "rgba(2, 0, 0, 0)",
      "ui.selecteditem": "#0078d4", "ui.selecteditem.dark": "#00ddff", "ui.accentcolor": "#0060df",
      "ui.-moz-dialog": "#ffffff", "ui.-moz-dialog.dark": "#23222b", "ui.-moz-dialogtext": "#000000",
    }],
    [macos, { "ui.highlight": "rgba(103, 176, 255, 0.498)", "ui.highlight.dark": "#3f638b", "ui.accentcolor": "#007aff", "ui.-moz-dialog": "#ececec" }],
    [linux, { "ui.highlight": "#3584e4", "ui.accentcolor": "#3584e4" }],
  ] as const) for (const platform of hosts) {
    expect(colours(persona, platform)).toMatchObject(expected);
    // Every system names the same colours, each for light and dark pages.
    const names = Object.keys(colours(persona, platform)).sort();
    expect(names).toEqual(Object.keys(colours(windows, "linux")).sort());
    expect(names.filter((name) => name.endsWith(".dark"))).toEqual(names.filter((name) => !name.endsWith(".dark")).map((name) => `${name}.dark`));
  }
  // Windows 10 has another blue; a profile of another system does not follow the computer's release.
  expect(firefoxStartupPrefs(windows, "win32", "x64", 10)).toMatchObject({ "ui.highlight": "#0078d7", "ui.highlight.dark": "rgba(0, 221, 255, 0.306)", "ui.accentcolor": "#0060df" });
  expect(firefoxStartupPrefs(linux, "win32", "x64", 10)).toMatchObject({ "ui.highlight": "#3584e4" });
  // Text size and scroll bars are settings of Windows. No profile shows the colour profile of this computer's monitor.
  const others = (persona: Profile, platform: NodeJS.Platform) => Object.fromEntries(Object.entries(settings(persona, platform)).filter(([key]) => !(key in colours(persona, platform))));
  const ofWindows = { "ui.textScaleFactor": 100, "widget.non-native-theme.win.scrollbar.use-system-size": false };
  for (const persona of [windows, macos, linux]) {
    expect(others(persona, "win32")).toEqual({ ...ofWindows, "gfx.color_management.force_srgb": true });
    expect(others(persona, "linux")).toEqual({ "gfx.color_management.force_srgb": true });
    expect(others(persona, "darwin")).toEqual({});
  }
  // Without a computer named (a check without a launch) nothing is set.
  expect(Object.keys(firefoxStartupPrefs(windows)).filter((key) => key.startsWith("ui."))).toEqual([]);
});

test("a profile of another OS computes and behaves as that OS; one of this computer's OS keeps the computer's own", () => {
  const windows = profile(5, { "webGl:renderer": "ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar" });
  const radeon = profile(5, { "webGl:renderer": "ANGLE (AMD, Radeon R9 200 Series Direct3D11 vs_5_0 ps_5_0), or similar" });
  const apple = profile(5, { "navigator.platform": "MacIntel", "webGl:vendor": "Apple", "webGl:renderer": "Apple M1, or similar" });
  const linux = profile(5, { "navigator.platform": "Linux x86_64" });
  const windowsOnly = {
    "javascript.options.use_ucrt_math": true, "general.autoScroll": true,
    "layout.word_select.eat_space_to_next_word": true, "ui.useOverlayScrollbars": 1, "widget.non-native-theme.scrollbar.style": 5,
    "ui.context_menus.after_mouseup": true,
  };
  const wheel = "mousewheel.system_scroll_override.enabled";
  // What Firefox is built with for one system and a page can see; the computer's own defaults on that system.
  const built = (persona: Profile, platform: NodeJS.Platform) => {
    const prefs = firefoxStartupPrefs(persona, platform, "x64");
    return ["layout.css.osx-font-smoothing.enabled", "dom.webnotifications.requireinteraction.enabled", "dom.webgpu.external-texture.enabled",
      "ui.key.contentAccess", "accessibility.mouse_focuses_formcontrol", "dom.w3c_touch_events.enabled", "full-screen-api.transition-duration.enter",
      "javascript.options.use_fdlibm_for_sin_cos_tan", "javascript.options.pow_library",
      // A right click selects the word under it on a Mac, a double click the space after the word on Windows.
      "ui.mouse.right_click.select_under_cursor", "layout.word_select.eat_space_to_next_word",
      // The middle button pastes on Linux. How far the mouse goes before a drag, and the line below a spelling error.
      "middlemouse.paste", "ui.dragThresholdX", "ui.SpellCheckerUnderlineStyle", "ui.SpellCheckerUnderlineRelativeSize",
      // With Shift, macOS turns a notch of the wheel sideways itself; 4 leaves that to Firefox. Only on Linux a click beside the handle of a scroll bar jumps there.
      "mousewheel.with_shift.action", "ui.scrollToClick"].map((key) => prefs[key]);
  };
  expect(built(windows, "darwin")).toEqual([false, true, true, 5, 1, undefined, "200 200", undefined, undefined, false, true, false, 3, 5, 100, 4, 0]);
  expect(built(apple, "win32")).toEqual([true, false, true, 6, 2, 0, "200 200", true, 2, true, false, false, 4, 1, 200, 1, 0]);
  expect(built(linux, "win32")).toEqual([false, true, false, 5, 1, undefined, "0 0", true, 1, false, false, true, 8, 5, 100, 4, 1]);
  expect(built(linux, "darwin")).toEqual([false, true, false, 5, 1, undefined, "0 0", undefined, 1, false, undefined, true, 8, 5, 100, 4, 1]);
  expect(built(apple, "darwin")).toEqual(Array(17).fill(undefined));
  expect(firefoxStartupPrefs(windows, "linux", "x64")).toMatchObject({ ...windowsOnly, [wheel]: true });
  expect(firefoxStartupPrefs(windows, "linux", "x64")).not.toHaveProperty(["general.cpu_identity"]);
  // Another processor type: 1 Intel, 2 AMD, 3 ARM.
  expect(firefoxStartupPrefs(windows, "darwin", "arm64")).toMatchObject({ ...windowsOnly, "general.cpu_identity": 1 });
  expect(firefoxStartupPrefs(radeon, "darwin", "arm64")["general.cpu_identity"]).toBe(2);
  expect(firefoxStartupPrefs(linux, "darwin", "arm64")["general.cpu_identity"]).toBe(1);
  expect(firefoxStartupPrefs(apple, "win32", "x64")).toMatchObject({ "general.cpu_identity": 3, [wheel]: false });
  for (const [persona, platform, arch] of [[windows, "win32", "x64"], [apple, "darwin", "arm64"], [linux, "linux", "x64"], [apple, "darwin", "x64"]] as const) {
    const prefs = firefoxStartupPrefs(persona, platform, arch);
    for (const key of [...Object.keys(windowsOnly), wheel, "general.cpu_identity"]) expect(prefs).not.toHaveProperty([key]);
  }
  const keyboard = (persona: Profile, host: "windows" | "macos" | "linux") =>
    firefoxLaunchConfig(persona, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, host)["input:windowsKeyboard"];
  expect([keyboard(windows, "linux"), keyboard(windows, "windows"), keyboard(linux, "macos"), keyboard(apple, "linux")]).toEqual([true, undefined, undefined, undefined]);
});

test("a Linux profile on another computer gets Linux's stock fonts, GTK colours and overlay scrollbars", () => {
  const linux = { ...profile(5, { "navigator.platform": "Linux x86_64" }), platformOs: "linux" as const };
  const onWindows = firefoxStartupPrefs(linux, "win32", "x64");
  expect(onWindows).toMatchObject({
    // The font pack's metric-compatible families stand in for fontconfig's serif, sans-serif and monospace.
    "font.name-list.serif.x-western": "Tinos", "font.name-list.sans-serif.x-western": "Arimo",
    "font.name-list.monospace.x-western": "Cousine", "font.name-list.cursive.x-western": "Arimo",
    "font.name-list.fantasy.x-western": "Arimo", "font.name-list.emoji": "Noto Color Emoji, Twemoji Mozilla",
    "font.size.monospace.x-western": 12, "font.minimum-size.th": 13,
    "font.name-list.sans-serif.ja": "Noto Sans JP", "font.name-list.serif.zh-CN": "Noto Sans SC", "font.name-list.monospace.zh-HK": "Noto Sans TC",
    "ui.highlight": "#3584e4", "ui.selecteditem": "#3584e4", "ui.selecteditem.dark": "#15539e", "ui.accentcolor": "#3584e4",
    "ui.-moz-dialog": "#fafafb", "ui.-moz-dialogtext": "#323237", "ui.-moz_menuhover": "#3584e4", "ui.-moz_menuhovertext": "#ffffff",
    "ui.-moz_menubarhovertext": "#000000", "ui.-moz-cellhighlight": "#e1e1e1", "ui.-moz_oddtreerow": "rgba(1, 0, 0, 0)",
    "ui.useOverlayScrollbars": 1,
  });
  // Every generic family names a font the Linux font pack holds, or none: fantasy has no list of its own for Chinese, Japanese and Korean.
  const pack = new Set(["Tinos", "Arimo", "Cousine", "Noto Sans JP", "Noto Sans KR", "Noto Sans SC", "Noto Sans TC", ""]);
  for (const [key, value] of Object.entries(onWindows)) if (/^font\.name-list\.(?!emoji)/.test(key)) expect(pack.has(String(value))).toBe(true);
  // No Windows font or colour is left in place of a Linux one.
  expect(Object.values(onWindows).some((value) => /Segoe|Times New Roman|Consolas|#0078d4/.test(String(value)))).toBe(false);
  expect(firefoxStartupPrefs(linux, "darwin", "arm64")).toMatchObject({ "font.name-list.emoji": "Noto Color Emoji, Twemoji Mozilla", "ui.useOverlayScrollbars": 1 });
});

test("a Firefox profile's processor count fits its graphics card class, at launch and when generated", () => {
  const card = (renderer: string) => ({ "webGl:vendor": "Google Inc. (NVIDIA)", "webGl:renderer": renderer });
  // On a 64-thread computer, so no count is capped to the computer's own.
  const threadsAt = (renderer: string, threads: number, seed = 5) =>
    firefoxLaunchConfig(profile(seed, { ...card(renderer), "navigator.hardwareConcurrency": threads }), undefined, undefined, undefined, undefined, undefined, 64)["navigator.hardwareConcurrency"];
  // Stock Firefox names every GeForce from the 900 series on as a GTX 980, so a 32-thread one is real.
  expect(threadsAt("ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar", 32)).toBe(32);
  expect(threadsAt("ANGLE (Intel, Intel(R) HD Graphics Direct3D11 vs_5_0 ps_5_0), or similar", 16)).toBe(16);
  // A Fermi or Kepler GeForce (GTX 480 class) came with 2 to 12 threads, a Tesla one with 2 or 4.
  for (let seed = 1; seed <= 30; seed++) {
    expect([2, 4, 8, 12]).toContain(threadsAt("ANGLE (NVIDIA, NVIDIA GeForce GTX 480 Direct3D11 vs_5_0 ps_5_0), or similar", 32, seed) as number);
    expect([2, 4]).toContain(threadsAt("ANGLE (NVIDIA, NVIDIA GeForce 8800 GTX Direct3D11 vs_4_0 ps_4_0)", 16, seed) as number);
  }
  // A workstation's NVIDIA RTX or T card has the oldest GeForce's name too, with Direct3D 11.
  expect(threadsAt("ANGLE (NVIDIA, NVIDIA GeForce 8800 GTX Direct3D11 vs_5_0 ps_5_0), or similar", 20)).toBe(20);
  // The stored count is kept, and a launch picks the same count each time.
  const old = profile(7, { ...card("ANGLE (NVIDIA, NVIDIA GeForce GTX 480 Direct3D11 vs_5_0 ps_5_0), or similar"), "navigator.hardwareConcurrency": 32 });
  expect(firefoxLaunchConfig(old)["navigator.hardwareConcurrency"]).toBe(firefoxLaunchConfig(structuredClone(old))["navigator.hardwareConcurrency"]!);
  expect(old.firefox!.config["navigator.hardwareConcurrency"]).toBe(32);
  // A computer with fewer threads than the count shows its own, as Chromium 155 does; the saved count stays.
  const big = profile(5, { ...card("ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar"), "navigator.hardwareConcurrency": 24 });
  expect(firefoxLaunchConfig(big, undefined, undefined, undefined, undefined, undefined, 8)["navigator.hardwareConcurrency"]).toBe(8);
  expect(firefoxLaunchConfig({ ...big, hardware: { cores: 16 } }, undefined, undefined, undefined, undefined, undefined, 12)["navigator.hardwareConcurrency"]).toBe(12);
  expect(firefoxLaunchConfig(big, undefined, undefined, undefined, undefined, undefined, 24)["navigator.hardwareConcurrency"]).toBe(24);
  expect(big.firefox!.config["navigator.hardwareConcurrency"]).toBe(24);
  // Generated profiles already have a fitting count, the one their launch shows.
  for (let seed = 1; seed <= 60; seed++) {
    const generated = createFirefoxProfileConfig(1920, 1080, "windows", seed).config;
    const launched = firefoxLaunchConfig({ ...profile(seed, generated), fingerprintSeed: seed }, undefined, undefined, undefined, undefined, undefined, 64);
    expect(launched["navigator.hardwareConcurrency"]).toBe(generated["navigator.hardwareConcurrency"]!);
    if (/GTX 480|8800 GTX|HD 3200|Intel\(R\) HD Graphics Direct/.test(String(generated["webGl:renderer"]))) {
      expect(Number(generated["navigator.hardwareConcurrency"])).toBeLessThanOrEqual(20);
    }
  }
});

test("a stored Windows profile of the old Radeon class launches with the name Firefox 154 and newer give its card", () => {
  const [old, now] = ["Radeon HD 3200 Graphics", "Radeon R9 200 Series"].map((name) => `ANGLE (AMD, ${name} Direct3D11 vs_5_0 ps_5_0), or similar`);
  const card = (renderer: string) => ({
    "webGl:vendor": "Google Inc. (AMD)", "webGl:renderer": renderer,
    "webGl:parameters": { 37446: renderer, 3379: 16384 }, "webGl2:parameters": { 37446: renderer, 3379: 16384 },
  });
  const stored = profile(5, { ...card(old!), "navigator.platform": "Win32" });
  expect(firefoxLaunchConfig(stored)).toMatchObject(card(now!));
  expect(firefoxGraphicsRenderer(stored)).toBe(now!);
  expect(stored.firefox!.config["webGl:renderer"]).toBe(old!);
  // On Linux the name of a Radeon without a model number did not change.
  const generated = Array.from({ length: 200 }, (_, seed) => String(graphicsIdentity("windows", seed + 1)["webGl:renderer"]));
  expect(generated.filter((name) => name === old)).toEqual([]);
  expect(generated).toContain(now!);
  expect(Array.from({ length: 200 }, (_, seed) => graphicsIdentity("linux", seed + 1)["webGl:renderer"])).toContain("Radeon HD 3200 Graphics, or similar");
});

test("a Firefox launch names the font pack folder of this computer only, never a saved one", () => {
  const saved = profile(5, { "aliasmode:fontsDir": "C:\\Users\\old\\fonts" });
  expect(firefoxLaunchConfig(saved)).not.toHaveProperty("aliasmode:fontsDir");
  expect(firefoxLaunchConfig(saved, undefined, "/data/runtimes/firefox-fonts/macos-1/fonts")["aliasmode:fontsDir"])
    .toBe("/data/runtimes/firefox-fonts/macos-1/fonts");
});

test("a Firefox profile saved for engine 152 moves to the current engine like a browser update, everywhere it is completed", () => {
  const ua = (version: string) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${version}) Gecko/20100101 Firefox/${version}`;
  const legacy: Profile = {
    ...profile(9, { "navigator.userAgent": ua("152.0"), "headers.User-Agent": ua("152.0"), "navigator.appVersion": "5.0 (Windows)", fonts: ["Arial"] }, "152.0.4-beta.30"),
    ua: ua("152.0"), locale: "en-US", timezone: "UTC",
  };
  const current = completeProfileFingerprint(legacy);
  expect(current.firefox!.runtimeVersion).toBe("159.0-beta.43");
  expect(current.ua).toBe(ua("159.0"));
  expect(current.firefox!.config).toMatchObject({ "navigator.userAgent": ua("159.0"), "headers.User-Agent": ua("159.0") });
  // Nothing else of the identity changes.
  const unchanged = completeProfileFingerprint({ ...legacy, firefox: { ...legacy.firefox!, runtimeVersion: "159.0-beta.43" } });
  expect({ ...current.firefox!.config, "navigator.userAgent": "", "headers.User-Agent": "" })
    .toEqual({ ...unchanged.firefox!.config, "navigator.userAgent": "", "headers.User-Agent": "" });
  expect({ ...current, ua: "", firefox: undefined }).toEqual({ ...unchanged, ua: "", firefox: undefined });
  expect(completeProfileFingerprint(current)).toEqual(current);
  // Cloud and export payloads carry the same shape with the new runtime.
  const payload = encodePortableProfile(completeProfileFingerprint(legacy) as Profile & { engine: "firefox"; firefox: FirefoxProfileConfig });
  expect(payload.schemaVersion).toBe(2);
  expect(Object.keys(payload.profile.firefox).sort()).toEqual(["config", "runtimeVersion", "version"]);
  expect(payload.profile.firefox.runtimeVersion).toBe("159.0-beta.43");
  expect(decodePortableProfile(payload).profile.firefox).toEqual(current.firefox);
  // A profile from a newer engine is left for the launcher to refuse.
  const newer = { ...legacy, firefox: { ...legacy.firefox!, runtimeVersion: "999.0-beta.1" } };
  expect(completeProfileFingerprint(newer).firefox!.runtimeVersion).toBe("999.0-beta.1");
  expect(completeProfileFingerprint(newer).ua).toBe(ua("152.0"));
});

test("each Firefox profile opens in its own window, the same at every start, whatever window it stored", () => {
  // Older versions stored one size for all profiles, and before that a full-screen window above the screen.
  const stored = (seed: number) => profile(seed, {
    "screen.width": 1920, "screen.height": 1080, "screen.availLeft": 1920, "window.screenX": 1912, "window.screenY": -46,
    "window.outerWidth": 1248, "window.outerHeight": 972, "window.innerWidth": 1232, "window.innerHeight": 866,
  });
  const launch = (seed: number) => firefoxLaunchConfig(stored(seed), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, "windows");
  const windows = new Set<string>();
  for (let seed = 1; seed <= 20; seed++) {
    const config = launch(seed) as Record<string, number>;
    expect(launch(seed)).toEqual(config);
    const place = launchWindow({ fingerprintSeed: seed, screenWidth: 1920, screenHeight: 1080 }, "windows");
    expect(config).toMatchObject({
      "window.outerWidth": place.width, "window.outerHeight": place.height, "window.screenX": place.left, "window.screenY": place.top,
      // The frame around the page keeps its stored size.
      "window.innerWidth": place.width - 16, "window.innerHeight": place.height - 106,
    });
    expect(config["window.screenX"]! + config["window.outerWidth"]!).toBeLessThanOrEqual(config["screen.availWidth"]!);
    expect(config["window.screenY"]! + config["window.outerHeight"]!).toBeLessThanOrEqual(config["screen.availHeight"]!);
    windows.add(`${place.width}x${place.height}`);
  }
  expect(windows.size).toBe(20);
});

test.each([
  // A 1366x768 laptop at 100% with a 40 px taskbar, 1920x1080 at 125% with a 48 px one, and a 1440x900 Mac with its Dock.
  // On the Mac the engine shows a page of this Windows profile 8 px of border at the left, the right and the bottom.
  ["1366x768 at 100%", { width: 1366, height: 728 }, "windows", 0],
  ["1920x1080 at 125%", { width: 1536, height: 816 }, "windows", 0],
  ["a 1440x900 Mac", { width: 1440, height: 801 }, "macos", 8],
] as const)("on %s a Firefox window opens inside the display and the larger screen stays as stored", (_display, hostAvail, host, border) => {
  const stored = profile(6, {
    "screen.width": 2560, "screen.height": 1440, "screen.availWidth": 2560, "screen.availHeight": 1392,
    "window.outerWidth": 1664, "window.outerHeight": 1296, "window.innerWidth": 1648, "window.innerHeight": 1190,
  });
  const saved = structuredClone(stored.firefox);
  const config = firefoxLaunchConfig(stored, undefined, undefined, undefined, undefined, hostAvail, undefined, undefined, undefined, host) as Record<string, number>;
  expect(config).toMatchObject({
    "screen.width": 2560, "screen.height": 1440, "screen.availWidth": 2560, "screen.availHeight": 1392,
    "window.outerWidth": hostAvail.width - 2 * border, "window.outerHeight": hostAvail.height - border,
    "window.innerWidth": hostAvail.width - 16, "window.innerHeight": hostAvail.height - 106,
    "window.screenX": border, "window.screenY": 0,
  });
  expect(stored.firefox).toEqual(saved);
});

const windowKeys = ({ left, top, width, height }: ReturnType<typeof launchWindow>, frameWidth: number, frameHeight: number) => ({
  "window.outerWidth": width, "window.outerHeight": height, "window.innerWidth": width - frameWidth, "window.innerHeight": height - frameHeight,
  "window.screenX": left, "window.screenY": top,
});

test("a Firefox profile's new screen brings its usable area and a window inside it, keeping the browser frame", () => {
  const windows = profile(8, {
    "screen.width": 2560, "screen.height": 1440, "screen.availWidth": 2560, "screen.availHeight": 1392,
    "window.outerWidth": 1664, "window.outerHeight": 1296, "window.innerWidth": 1648, "window.innerHeight": 1190,
    "window.screenX": 448, "window.screenY": 72, "navigator.hardwareConcurrency": 8,
  });
  setFirefoxScreen(windows, 1536, 864);
  expect([windows.screenWidth, windows.screenHeight]).toEqual([1536, 864]);
  expect(windows.firefox!.config).toMatchObject({
    "screen.width": 1536, "screen.height": 864, "screen.availLeft": 0, "screen.availTop": 0, "screen.availWidth": 1536, "screen.availHeight": 816,
    ...windowKeys(launchWindow(windows, "windows"), 16, 106), "navigator.hardwareConcurrency": 8,
  });
  const mac = profile(9, {
    "navigator.platform": "MacIntel", "screen.width": 1920, "screen.height": 1080,
    "window.outerWidth": 1248, "window.outerHeight": 972, "window.innerWidth": 1248, "window.innerHeight": 880,
  });
  setFirefoxScreen(mac, 1440, 900);
  expect(mac.firefox!.config).toMatchObject({
    "screen.width": 1440, "screen.height": 900, "screen.availTop": 25, "screen.availWidth": 1440, "screen.availHeight": 824,
    ...windowKeys(launchWindow(mac, "macos"), 0, 92),
  });
});

test.each([
  ["windows", 1920, 1080], ["windows", 1536, 864], ["windows", 2560, 1440], ["macos", 1440, 900], ["linux", 1366, 768],
] as const)("a new %s Firefox profile uses the chosen %ix%i screen and a window inside it", (os, width, height) => {
  const config = createFirefoxProfileConfig(width, height, os, 99).config as Record<string, number>;
  expect([config["screen.width"], config["screen.height"]]).toEqual([width, height]);
  expect(config["screen.availWidth"]).toBeLessThanOrEqual(width);
  expect(config["screen.availHeight"]).toBeLessThanOrEqual(height);
  // Stock Firefox's baseline protection shows the whole screen on Linux, less a taskbar or menu bar elsewhere.
  expect(config["screen.availHeight"]! < height).toBe(os !== "linux");
  expect(config["window.outerWidth"]).toBeLessThanOrEqual(config["screen.availWidth"]!);
  expect(config["window.outerHeight"]).toBeLessThanOrEqual(config["screen.availHeight"]!);
  const left = config["screen.availLeft"] ?? 0;
  const top = config["screen.availTop"] ?? 0;
  expect(config["window.screenX"]).toBeGreaterThanOrEqual(left);
  expect(config["window.screenY"]).toBeGreaterThanOrEqual(top);
  expect(config["window.screenX"]! + config["window.outerWidth"]!).toBeLessThanOrEqual(left + config["screen.availWidth"]!);
  expect(config["window.screenY"]! + config["window.outerHeight"]!).toBeLessThanOrEqual(top + config["screen.availHeight"]!);
});

test("a new Firefox profile always keeps a taskbar, also where the generator drew none", () => {
  // Every drawn Windows 2560x1440 sample reported avail == screen before upstream's taskbar fix.
  for (let seed = 1; seed <= 6; seed++) {
    const config = createFirefoxProfileConfig(2560, 1440, "windows", seed).config as Record<string, number>;
    expect(config["screen.availWidth"]! < 2560 || config["screen.availHeight"]! < 1440).toBe(true);
    expect(config["window.outerHeight"]).toBeLessThanOrEqual(config["screen.availHeight"]!);
  }
});

test("a Firefox launch shows its own subset of the stock font list, the same on every launch", () => {
  const stocked = (seed: number, platform: string) => completeProfileFingerprint(profile(seed, { "navigator.platform": platform }));
  const core: Record<string, string[]> = {
    Win32: ["Arial", "Times New Roman", "Segoe UI", "Calibri", "Tahoma", "Verdana", "Courier New", "Microsoft YaHei", "SimSun",
      "Segoe Fluent Icons", "Ink Free", "Bahnschrift", "Gadugi", "Myanmar Text", "Javanese Text", "HoloLens MDL2 Assets"],
    MacIntel: ["Helvetica", "Helvetica Neue", "Geneva", "Luminari", "Galvji", "STIX Two Math", "Noto Sans Gunjala Gondi", "Noto Serif Yezidi"],
    "Linux x86_64": ["Arimo", "Tinos", "Cousine", "Noto Sans SC", "Noto Serif Yezidi", "Twemoji Mozilla"],
  };
  // Named on a Linux computer, which draws its generic families, emoji, metric aliases and CJK text in them.
  const linuxOwn = ["Noto Color Emoji", "DejaVu Sans", "DejaVu Sans Mono", "DejaVu Serif", "Liberation Sans", "Liberation Mono", "Liberation Serif",
    "Noto Sans", "Noto Sans Mono", "Noto Serif", "Arial", "Courier New", "Times New Roman",
    "Ubuntu", "Ubuntu Mono", "Ubuntu Sans", "Ubuntu Sans Mono", "Cantarell", "Adwaita Sans", "Adwaita Mono",
    "Noto Sans CJK JP", "Noto Sans Mono CJK JP", "Noto Serif CJK JP", "Noto Sans CJK KR", "Noto Sans Mono CJK KR", "Noto Serif CJK KR",
    "Noto Sans CJK SC", "Noto Sans Mono CJK SC", "Noto Serif CJK SC", "Noto Sans CJK TC", "Noto Sans Mono CJK TC", "Noto Serif CJK TC",
    "Noto Sans CJK HK", "Noto Sans Mono CJK HK", "Noto Serif CJK HK", "Droid Sans Fallback",
    // By their Chinese names too: a page's `local()` finds them only so.
    "WenQuanYi Micro Hei", "WenQuanYi Micro Hei Mono", "文泉驛微米黑", "文泉驿微米黑", "文泉驛等寬微米黑", "文泉驿等宽微米黑",
    "WenQuanYi Zen Hei", "WenQuanYi Zen Hei Mono", "WenQuanYi Zen Hei Sharp", "文泉驛正黑", "文泉驿正黑", "文泉驛等寬正黑", "文泉驿等宽正黑", "文泉驛點陣正黑", "文泉驿点阵正黑"];
  const linuxStock = stocked(1, "Linux x86_64").firefox!.config.fonts as string[];
  const lists = Array.from({ length: 12 }, (_, i) => firefoxLaunchConfig(stocked(i + 1, "Linux x86_64")).fonts as string[]);
  expect(new Set(lists.map((list) => list.join("|"))).size).toBeGreaterThan(3);
  expect(lists.some((list) => list.length < linuxStock.length)).toBe(true);
  for (const list of lists) {
    for (const font of [...core["Linux x86_64"]!, ...linuxOwn]) expect(list).toContain(font);
    expect(list.every((font) => linuxStock.includes(font) || linuxOwn.includes(font))).toBe(true);
  }
  expect(firefoxLaunchConfig(stocked(1, "Linux x86_64")).fonts).toEqual(lists[0]!);
  // Every macOS profile shows the fonts of a stock macOS, by their names in Indian scripts too. With the font pack on
  // another OS the names stay out that macOS keeps from pages, the system font and legacy STIX fonts among them.
  const macStock = [...new Set(stocked(1, "MacIntel").firefox!.config.fonts as string[])];
  const macAdded = (firefoxLaunchConfig(stocked(1, "MacIntel")).fonts as string[]).slice(macStock.length);
  for (const font of ["PingFang MO", "苹方-澳", "蘋方-澳", "Noto Sans WarangCiti", "华文宋体", "Kefa III", "Noto Sans Sunuwar", "कोहिनूर बांग्ला", "தமிழ் சங்கம் எம்என்", "نوٹو نستعلیق اردو"]) expect(macAdded).toContain(font);
  for (let seed = 1; seed <= 12; seed++) {
    expect(firefoxLaunchConfig(stocked(seed, "MacIntel")).fonts).toEqual([...macStock, ...macAdded]);
    const other = firefoxLaunchConfig(stocked(seed, "MacIntel"), undefined, "/data/runtimes/firefox-fonts/macos-2/fonts").fonts as string[];
    for (const font of [...core.MacIntel!, ...macAdded, "Zapfino", "PT Sans", "Noto Sans Gothic"]) expect(other).toContain(font);
    for (const font of ["System Font", "Police système", "STIXGeneral", "STIXSizeOneSym", "Noto Sans Canadian Aboriginal"]) expect(other).not.toContain(font);
    expect(other.length).toBe(macStock.length - 54 + macAdded.length);
  }
  // Every Windows profile shows the whole stock list, on Windows with the named styles of Sitka:
  // Pixelscan treats the handwriting, supplemental, historic and CJK Extension B families as core fonts.
  const windowsStock = stocked(1, "Win32").firefox!.config.fonts as string[];
  const sitka = ["Sitka Small", "Sitka Text", "Sitka Subheading", "Sitka Heading", "Sitka Display", "Sitka Banner"];
  const windows11 = ["Cascadia Code", "Cascadia Mono", "Franklin Gothic", "MingLiU_MSCS-ExtB", "細明體_MSCS-ExtB", "Nirmala Text", "Nirmala Text Semilight",
    "Sans Serif Collection", "Segoe UI Variable Text", "SimSun-ExtG"];
  for (let seed = 1; seed <= 40; seed++) {
    const list = firefoxLaunchConfig(stocked(seed, "Win32")).fonts as string[];
    expect(new Set(list)).toEqual(new Set([...windowsStock, ...sitka, "Segoe UI Variable Display", "Segoe UI Variable Small", ...windows11]));
    // With the font pack on another OS only Sitka Text of SitkaVF loads.
    expect(firefoxLaunchConfig(stocked(seed, "Win32"), undefined, "/data/runtimes/firefox-fonts/windows-1/fonts").fonts).toEqual([...windowsStock, ...windows11]);
    for (const font of [...core.Win32!, "Gabriola", "Segoe Print", "Microsoft Himalaya", "Mongolian Baiti", "Ebrima", "Segoe UI Historic", "Sylfaen", "SimSun-ExtB", "MingLiU-ExtB"]) {
      expect(list).toContain(font);
    }
  }
  // A Linux profile on another computer also shows what fontconfig's metric aliases answer on Linux.
  const aliased = ["Arial", "Courier New", "Times New Roman"];
  for (let seed = 1; seed <= 12; seed++) {
    const own = firefoxLaunchConfig(stocked(seed, "Linux x86_64")).fonts as string[];
    const other = firefoxLaunchConfig(stocked(seed, "Linux x86_64"), undefined, "/data/runtimes/firefox-fonts/linux-1/fonts").fonts as string[];
    for (const font of linuxOwn) expect(own).toContain(font);
    expect(other).toEqual([...own.filter((font) => !linuxOwn.includes(font)), ...aliased]);
    expect(other.every((font) => linuxStock.includes(font) || aliased.includes(font))).toBe(true);
  }
  // Other OSes never name it.
  for (const platform of ["Win32", "MacIntel"]) expect(firefoxLaunchConfig(stocked(1, platform)).fonts).not.toContain("Noto Color Emoji");
  // The stored list is unchanged, and a list the user changed is shown as stored.
  const one = stocked(5, "Win32");
  const saved = structuredClone(one.firefox!.config.fonts);
  firefoxLaunchConfig(one);
  expect(one.firefox!.config.fonts).toEqual(saved);
  expect(firefoxLaunchConfig(profile(5, { fonts: ["Arial", "Gabriola"] })).fonts).toEqual(["Arial", "Gabriola"]);
});

test("most Windows Firefox profiles list voices beyond the stock set, the same on every launch", () => {
  const lists = (platform: string) => Array.from({ length: 200 }, (_, i) => onLinux(profile(i + 1, { "navigator.platform": platform })).voices as Array<{ voiceUri: string }>);
  const windows = lists("Win32");
  const share = windows.filter((list) => list.length > Math.min(...windows.map((other) => other.length))).length / windows.length;
  expect(share).toBeGreaterThan(0.5);
  expect(share).toBeLessThan(0.75);
  expect(onLinux(profile(9)).voices).toEqual(onLinux(profile(9)).voices!);
});

test("a Windows profile on Windows names the fonts that Windows installs with its language", () => {
  const list = (locale: string, fontsDir?: string) =>
    firefoxLaunchConfig(completeProfileFingerprint({ ...profile(1, { "navigator.platform": "Win32" }), locale }), undefined, fontsDir).fonts as string[];
  const english = list("en-US");
  const added = (locale: string) => list(locale).filter((font) => !english.includes(font));
  expect(added("zh-CN")).toEqual(["DengXian", "DengXian Light", "等线", "等线 Light", "FangSong", "仿宋", "KaiTi", "楷体", "SimHei", "黑体"]);
  for (const locale of ["zh-TW", "zh-HK", "zh-Hant-TW"]) expect(added(locale)).toContain("PMingLiU");
  expect(added("ko-KR")).toContain("Gulim");
  expect(added("ja")).toContain("Meiryo");
  expect(added("ar-SA")).toContain("Arabic Typesetting");
  expect(added("de-DE")).toEqual([]);
  // The font pack of Windows on another OS has none of them.
  expect(list("zh-CN", "/data/runtimes/firefox-fonts/windows-3/fonts")).not.toContain("SimHei");
});

test("a macOS profile on another computer keeps its Hiragino faces: the font pack holds them", () => {
  // A listed family that never loads is a tell: without Hiragino Sans a page found 16 of the 18 macOS
  // families a common probe tries, the count Camoufox shows.
  const stockMac = ["Helvetica", "Hiragino Sans", "Hiragino Mincho ProN W3", "ヒラギノ角ゴシック W3", ".Hiragino Kaku Gothic Interface",
    "Hiragino Sans GB", "Hiragino Sans GB W3", "ヒラギノ角ゴ 簡体中文", "冬青黑体简体中文"];
  const mac = { ...profile(5, { "navigator.platform": "MacIntel", fonts: stockMac }), platformOs: "macos" as const };
  expect(firefoxLaunchConfig(mac, undefined, "/runtimes/firefox-fonts/macos").fonts).toEqual(stockMac);
  expect(firefoxLaunchConfig(mac).fonts).toEqual(stockMac);
});

/** A graphics identity without its extension lists, which a launch brings to the current Firefox. */
const withoutLists = (keys: Record<string, JsonValue>) =>
  Object.fromEntries(Object.entries(keys).filter(([key]) => !key.endsWith(":supportedExtensions")));

/** Read from stock Firefox 159.0.1 on GitHub runners: Windows with Direct3D 11, and macOS on Apple silicon. */
const STOCK_WEBGL_LISTS = {
  windows: {
    webGl: [
      "ANGLE_instanced_arrays", "EXT_blend_minmax", "EXT_clip_control", "EXT_color_buffer_half_float", "EXT_depth_clamp", "EXT_float_blend",
      "EXT_frag_depth", "EXT_polygon_offset_clamp", "EXT_shader_texture_lod", "EXT_sRGB", "EXT_texture_compression_bptc",
      "EXT_texture_compression_rgtc", "EXT_texture_filter_anisotropic", "EXT_texture_mirror_clamp_to_edge", "OES_element_index_uint",
      "OES_fbo_render_mipmap", "OES_standard_derivatives", "OES_texture_float", "OES_texture_float_linear", "OES_texture_half_float",
      "OES_texture_half_float_linear", "OES_vertex_array_object", "WEBGL_color_buffer_float", "WEBGL_compressed_texture_s3tc",
      "WEBGL_compressed_texture_s3tc_srgb", "WEBGL_debug_renderer_info", "WEBGL_debug_shaders", "WEBGL_depth_texture", "WEBGL_draw_buffers",
      "WEBGL_lose_context", "WEBGL_provoking_vertex",
    ],
    webGl2: [
      "EXT_clip_control", "EXT_color_buffer_float", "EXT_depth_clamp", "EXT_float_blend", "EXT_polygon_offset_clamp", "EXT_texture_compression_bptc",
      "EXT_texture_compression_rgtc", "EXT_texture_filter_anisotropic", "EXT_texture_mirror_clamp_to_edge", "EXT_texture_norm16",
      "OES_draw_buffers_indexed", "OES_texture_float_linear", "OVR_multiview2", "WEBGL_compressed_texture_s3tc",
      "WEBGL_compressed_texture_s3tc_srgb", "WEBGL_debug_renderer_info", "WEBGL_debug_shaders", "WEBGL_lose_context", "WEBGL_provoking_vertex",
    ],
  },
  macos: {
    webGl: [
      "ANGLE_instanced_arrays", "EXT_blend_minmax", "EXT_color_buffer_half_float", "EXT_depth_clamp", "EXT_float_blend", "EXT_frag_depth",
      "EXT_shader_texture_lod", "EXT_sRGB", "EXT_texture_compression_rgtc", "EXT_texture_filter_anisotropic", "OES_element_index_uint",
      "OES_fbo_render_mipmap", "OES_standard_derivatives", "OES_texture_float", "OES_texture_float_linear", "OES_texture_half_float",
      "OES_texture_half_float_linear", "OES_vertex_array_object", "WEBGL_color_buffer_float", "WEBGL_compressed_texture_s3tc",
      "WEBGL_compressed_texture_s3tc_srgb", "WEBGL_debug_renderer_info", "WEBGL_debug_shaders", "WEBGL_depth_texture", "WEBGL_draw_buffers",
      "WEBGL_lose_context", "WEBGL_provoking_vertex",
    ],
    webGl2: [
      "EXT_color_buffer_float", "EXT_depth_clamp", "EXT_float_blend", "EXT_texture_compression_rgtc", "EXT_texture_filter_anisotropic",
      "EXT_texture_norm16", "OES_draw_buffers_indexed", "OES_texture_float_linear", "WEBGL_compressed_texture_s3tc",
      "WEBGL_compressed_texture_s3tc_srgb", "WEBGL_debug_renderer_info", "WEBGL_debug_shaders", "WEBGL_lose_context", "WEBGL_provoking_vertex",
    ],
  },
};

test("a launch shows the WebGL lists and values of stock Firefox 159 for the stored card", () => {
  const platform = { windows: "Win32", macos: "MacIntel", linux: "Linux x86_64" };
  for (const os of ["windows", "macos", "linux"] as const) {
    for (let seed = 1; seed <= 120; seed++) {
      const card = graphicsIdentity(os, seed);
      const stored = profile(seed, { "navigator.platform": platform[os], ...card });
      const saved = structuredClone(stored.firefox);
      const shown = firefoxLaunchConfig(stored) as Record<string, any>;
      // Direct3D 11 gives every card of feature level 11 the same lists, and a Mac has one set.
      if (os === "macos" || (os === "windows" && String(card["webGl:renderer"]).includes("vs_5_0"))) {
        for (const context of ["webGl", "webGl2"] as const) expect(shown[`${context}:supportedExtensions`]).toEqual(STOCK_WEBGL_LISTS[os][context]);
      }
      for (const context of ["webGl", "webGl2"]) {
        const list = shown[`${context}:supportedExtensions`] as string[];
        expect(list).toContain("EXT_depth_clamp");
        expect(list.includes("EXT_texture_norm16")).toBe(context === "webGl2");
        for (const name of ["EXT_clip_control", "EXT_polygon_offset_clamp", "EXT_texture_mirror_clamp_to_edge"]) {
          expect(list.includes(name)).toBe(os !== "macos");
        }
        expect(new Set(list).size).toBe(list.length);
      }
      // One driver value for both contexts: 33901 point sizes, 33902 line widths.
      for (const name of [3379, 33901, 33902]) expect(shown["webGl:parameters"][name]).toEqual(shown["webGl2:parameters"][name]);
      expect(shown["webGl2:parameters"][35376]).toBe(65536);
      expect(stored.firefox).toEqual(saved);
    }
  }
  // Every name ends as in stock Firefox, also one an older version stored.
  for (const [name, expected] of [
    ["NVIDIA GeForce GTX 980/PCIe/SSE2", "NVIDIA GeForce GTX 980, or similar"], ["Intel(R) HD Graphics 400", "Intel(R) HD Graphics 400, or similar"],
    ["Radeon R9 200 Series, or similar", "Radeon R9 200 Series, or similar"],
  ]) expect(onLinux(profile(1, { "navigator.platform": "Linux x86_64", "webGl:vendor": "x", "webGl:renderer": name! }))["webGl:renderer"]).toBe(expected!);
});

test("a new profile never gets a software renderer or a name stock Firefox does not show", () => {
  for (const os of ["windows", "macos", "linux"] as const) {
    for (let seed = 1; seed <= 500; seed++) {
      const name = String(graphicsIdentity(os, seed)["webGl:renderer"]);
      expect(name).toEndWith(", or similar");
      expect(isSoftwareRenderer(name)).toBe(false);
    }
  }
});

test("a macOS profile shows Apple graphics only, with the texture limits stock Firefox reports on a Mac", () => {
  for (let seed = 1; seed <= 500; seed++) {
    const keys = graphicsIdentity("macos", seed);
    expect(keys).toMatchObject({ "webGl:vendor": "Apple", "webGl:renderer": "Apple M1, or similar" });
    // GLContext.cpp limits textures and renderbuffers to 8192 on every Mac; the viewport stays 16384.
    for (const block of ["webGl:parameters", "webGl2:parameters"]) {
      expect(keys[block]).toMatchObject({ 3379: 8192, 34024: 8192, 34076: 8192, 3386: [16384, 16384] });
    }
  }
  // A macOS profile stored with an Intel Mac's or a Windows Direct3D card opens with Apple's; the stored one stays.
  const apple = graphicsIdentity("macos", 1);
  const intel = { "webGl:vendor": "Intel Inc.", "webGl:renderer": "Intel(R) HD Graphics 400, or similar", "webGl:parameters": { 3379: 16384 } };
  for (const card of [graphicsIdentity("windows", 7), intel]) {
    const stored = profile(8, { "navigator.platform": "MacIntel", ...card });
    const saved = structuredClone(stored.firefox);
    expect(firefoxLaunchConfig(stored)).toMatchObject(withoutLists(apple));
    expect(firefoxGraphicsRenderer(stored)).toBe("Apple M1, or similar");
    expect(stored.firefox).toEqual(saved);
  }
  // A Windows profile keeps its card, and a profile without a stored card gets none.
  const windows = profile(8, graphicsIdentity("windows", 7));
  expect(firefoxLaunchConfig(windows)).toMatchObject(withoutLists(graphicsIdentity("windows", 7)));
  expect(firefoxGraphicsRenderer(windows)).toBe(graphicsIdentity("windows", 7)["webGl:renderer"]!);
  expect(firefoxLaunchConfig(profile(8, { "navigator.platform": "MacIntel" }))).not.toHaveProperty("webGl:vendor");
  expect(firefoxGraphicsRenderer(profile(8, { "navigator.platform": "MacIntel" }))).toBeUndefined();
});

test("on an Intel Mac a macOS profile shows an Intel or AMD Mac card of that Mac's GPU vendor", () => {
  const apple = graphicsIdentity("macos", 1);
  const vendors = new Set<unknown>();
  for (let seed = 1; seed <= 200; seed++) {
    const stored = profile(seed, { "navigator.platform": "MacIntel", ...apple });
    const saved = structuredClone(stored.firefox);
    const any = firefoxLaunchConfig(stored, undefined, undefined, undefined, {});
    vendors.add(any["webGl:vendor"]);
    expect(String(any["webGl:renderer"])).toMatch(/^(Intel\(R\) HD Graphics|Radeon R9 200 Series)/);
    expect(firefoxLaunchConfig(stored, undefined, undefined, undefined, { vendor: "intel" })["webGl:vendor"]).toBe("Intel Inc.");
    expect(firefoxLaunchConfig(stored, undefined, undefined, undefined, { vendor: "amd" })).toMatchObject({
      "webGl:vendor": "ATI Technologies Inc.", "webGl:parameters": { 3379: 8192 },
    });
    expect(stored.firefox).toEqual(saved);
  }
  expect(vendors).toEqual(new Set(["Intel Inc.", "ATI Technologies Inc."]));
  // The processor count fits the card's class of Intel Mac; a fitting stored count stays.
  for (let seed = 1; seed <= 50; seed++) {
    for (const cores of [8, 14]) {
      const stored = profile(seed, { "navigator.platform": "MacIntel", ...apple, "navigator.hardwareConcurrency": cores });
      const intel = firefoxLaunchConfig(stored, undefined, undefined, undefined, { vendor: "intel" }, undefined, 64)["navigator.hardwareConcurrency"];
      const amd = firefoxLaunchConfig(stored, undefined, undefined, undefined, { vendor: "amd" }, undefined, 64)["navigator.hardwareConcurrency"];
      expect([4, 8]).toContain(intel as number);
      expect([8, 12, 16]).toContain(amd as number);
      if (cores === 8) expect([intel, amd]).toEqual([8, 8]);
      expect(firefoxLaunchConfig(stored, undefined, undefined, undefined, undefined, undefined, 64)["navigator.hardwareConcurrency"]).toBe(cores);
    }
  }
  // A card of the Mac's vendor stays; a Windows profile keeps its own card.
  const radeon = firefoxLaunchConfig(profile(3, { "navigator.platform": "MacIntel", ...apple }), undefined, undefined, undefined, { vendor: "amd" });
  const kept = profile(4, { "navigator.platform": "MacIntel", ...Object.fromEntries(Object.entries(radeon).filter(([key]) => /^webGl2?:/.test(key))) });
  expect(firefoxLaunchConfig(kept, undefined, undefined, undefined, { vendor: "amd" })).toMatchObject({ "webGl:renderer": radeon["webGl:renderer"] });
  expect(firefoxGraphicsRenderer(profile(3, { "navigator.platform": "MacIntel", ...apple }), { vendor: "amd" })).toBe(radeon["webGl:renderer"]);
  expect(firefoxLaunchConfig(profile(8, graphicsIdentity("windows", 7)), undefined, undefined, undefined, {})).toMatchObject(withoutLists(graphicsIdentity("windows", 7)));
});

test("the Intel Mac GPU vendor comes from system_profiler, Intel first on a Mac with both", () => {
  const report = (...cards: object[]) => JSON.stringify({ SPDisplaysDataType: cards });
  expect(intelMacGraphicsVendor(report({ _name: "Intel Iris Plus Graphics", spdisplays_vendor: "sppci_vendor_intel" }))).toBe("intel");
  expect(intelMacGraphicsVendor(report({ _name: "Radeon Pro 5500M", spdisplays_vendor: "sppci_vendor_amd" }))).toBe("amd");
  expect(intelMacGraphicsVendor(report(
    { _name: "AMD Radeon Pro 5500M", sppci_vendor: "AMD (0x1002)" }, { _name: "Intel UHD Graphics 630", sppci_vendor: "Intel" },
  ))).toBe("intel");
  expect(intelMacGraphicsVendor(report({ _name: "Display", sppci_model: "VMware SVGA II" }))).toBeUndefined();
  expect(intelMacGraphicsVendor("not json")).toBeUndefined();
});

test("a macOS profile's window stands higher on another system by the menu bar that the engine adds there", () => {
  const on = (host: "windows" | "macos" | "linux") => firefoxLaunchConfig(profile(11, { "navigator.platform": "MacIntel", "screen.width": 1920, "screen.height": 1080 }),
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, host) as Record<string, number>;
  expect(on("macos")["window.screenY"]).toBeGreaterThanOrEqual(33);
  for (const host of ["windows", "linux"] as const) expect(on(host)["window.screenY"]).toBe(on("macos")["window.screenY"]! - 25);
});

test("the real window leaves room for the border that a page of a Windows profile counts, and has it where Windows adds it for another one", () => {
  const on = (platform: string, host: "windows" | "macos" | "linux") => {
    const config = firefoxLaunchConfig(profile(11, { "navigator.platform": platform, "screen.width": 1920, "screen.height": 1080, "window.outerWidth": 1500, "window.outerHeight": 900 }),
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, host) as Record<string, number>;
    return ["window.outerWidth", "window.outerHeight", "window.screenX"].map((key) => config[key]!);
  };
  const change = (platform: string, own: "windows" | "macos" | "linux", host: "windows" | "macos" | "linux") => {
    const real = on(platform, own);
    return on(platform, host).map((value, index) => value - real[index]!);
  };
  for (const host of ["macos", "linux"] as const) expect(change("Win32", "windows", host)).toEqual([-16, -8, 8]);
  expect(change("MacIntel", "macos", "windows")).toEqual([16, 8, -8]);
  expect(change("Linux x86_64", "linux", "windows")).toEqual([16, 8, -8]);
  expect(change("MacIntel", "macos", "linux")).toEqual([0, 0, 0]);
});

/** The usable area stock Firefox 156 reports with its baseline protection (GetSpoofedScreenAvailSize). */
const baseline = { windows: [0, 48], macos: [25, 76], linux: [0, 0] } as const;

test.each([
  ["windows", 1920, 1080], ["windows", 1536, 864], ["macos", 1440, 900], ["macos", 1512, 982], ["linux", 1366, 768],
] as const)("new %s profiles at %ix%i show stock Firefox's usable area and no touch points", (os, width, height) => {
  // Each draw is a new generator sample; most Windows ones put the area beside the screen or have touch points.
  for (let seed = 1; seed <= 25; seed++) {
    const config = createFirefoxProfileConfig(width, height, os, seed).config as Record<string, number>;
    const [top, less] = baseline[os];
    expect(config).toMatchObject({
      "screen.availLeft": 0, "screen.availTop": top, "screen.availWidth": width, "screen.availHeight": height - less, "navigator.maxTouchPoints": 0,
    });
    // The window stays on its screen.
    expect(config["window.screenX"]! + config["window.outerWidth"]!).toBeLessThanOrEqual(width);
    expect(config["window.screenY"]).toBeGreaterThanOrEqual(top);
    expect(config["window.screenY"]! + config["window.outerHeight"]!).toBeLessThanOrEqual(height);
  }
});

test("an existing profile opens with stock Firefox's usable area and no touch points, its stored values unchanged", () => {
  const windows = profile(3, {
    "screen.width": 1920, "screen.height": 1080, "screen.availWidth": 1920, "screen.availHeight": 1040,
    "screen.availLeft": 1920, "screen.availTop": 40, "navigator.maxTouchPoints": 2,
  });
  const saved = structuredClone(windows.firefox);
  expect(firefoxLaunchConfig(windows)).toMatchObject({
    "screen.availLeft": 0, "screen.availTop": 0, "screen.availWidth": 1920, "screen.availHeight": 1032, "navigator.maxTouchPoints": 0,
  });
  expect(windows.firefox).toEqual(saved);
  // Whatever a macOS profile stored, it opens with the menu bar and dock stock Firefox reports.
  const mac = (config: Record<string, JsonValue>) => firefoxLaunchConfig(profile(4, {
    "navigator.platform": "MacIntel", "screen.width": 1440, "screen.height": 900, "screen.availWidth": 1440, ...config,
  }));
  const storedAreas: Array<Record<string, JsonValue>> = [
    { "screen.availHeight": 744 }, { "screen.availWidth": 1380, "screen.availHeight": 900 }, { "screen.availTop": 33, "screen.availHeight": 860 },
  ];
  for (const stored of storedAreas) {
    expect(mac(stored)).toMatchObject({ "screen.availLeft": 0, "screen.availTop": 25, "screen.availWidth": 1440, "screen.availHeight": 824 });
  }
  const linux = firefoxLaunchConfig(profile(5, { "navigator.platform": "Linux x86_64", "screen.width": 1366, "screen.height": 768, "screen.availHeight": 741 }));
  expect(linux).toMatchObject({ "screen.availTop": 0, "screen.availHeight": 768 });
});

test("a macOS profile lists one macOS version's stock voices in stock order, and the system voice of its locale is the default", () => {
  const voices = (locale: string, seed: number, platform = "MacIntel") => onLinux({ ...profile(seed, { "navigator.platform": platform }), locale })
    .voices as Array<{ name: string; lang: string; voiceUri: string; isDefault: boolean; isLocalService: boolean }>;
  const defaults = (locale: string, seed: number, platform = "MacIntel") =>
    voices(locale, seed, platform).filter((voice) => voice.isDefault).map((voice) => `${voice.name} ${voice.lang}`);
  const entry = (voice: { name: string; lang: string; voiceUri: string }) => `${voice.name}|${voice.lang}|${voice.voiceUri}`;
  const stock = (macos: string) => macVoiceLists.find((list) => list.macos === macos)!.voices
    .map(([name, lang, id]) => `${name}|${lang}|urn:moz-tts:osx:${id}`);
  // Stock Firefox 156.0.1 on macOS 15.7.9 (Apple Silicon and Intel) and on 14.8.9, by AVSpeechSynthesisVoice order.
  expect(stock("15.7.9")).toHaveLength(64);
  expect(stock("15.7.9").slice(0, 8)).toEqual([
    "Majed|ar-001|urn:moz-tts:osx:com.apple.voice.compact.ar-001.Maged", "Daria|bg-BG|urn:moz-tts:osx:com.apple.voice.compact.bg-BG.Daria",
    "Montse|ca-ES|urn:moz-tts:osx:com.apple.voice.compact.ca-ES.Montserrat", "Zuzana|cs-CZ|urn:moz-tts:osx:com.apple.voice.compact.cs-CZ.Zuzana",
    "Sara|da-DK|urn:moz-tts:osx:com.apple.voice.compact.da-DK.Sara", "Helena|de-DE|urn:moz-tts:osx:com.apple.ttsbundle.siri_helena_de-DE_compact",
    "Anna|de-DE|urn:moz-tts:osx:com.apple.voice.compact.de-DE.Anna", "Martin|de-DE|urn:moz-tts:osx:com.apple.ttsbundle.siri_martin_de-DE_compact",
  ]);
  expect(stock("14.8.9")).toHaveLength(62);
  expect(stock("14.8.9")[5]).toBe("Helena|de-DE|urn:moz-tts:osx:com.apple.ttsbundle.siri_Helena_de-DE_compact");
  // macOS 26.6 orders its 53 voices by the system language: these are the en-US and de-DE captures.
  const mac26 = {
    "en-US": ["Samantha", "Fred", "Junior", "Kathy", "Ralph", "Daniel", "Karen", "Moira", "Rishi", "Tessa", "Alice", "Alva", "Amélie",
      "Amira", "Anna", "Carmit", "Damayanti", "Daria", "Ellen", "Ioana", "Joana", "Kanya", "Kyoko", "Lana", "Laura", "Lekha", "Lesya", "Linh",
      "Luciana", "Majed", "Tünde", "Meijia", "Melina", "Milena", "Mónica", "Montse", "Nora", "Paulina", "Sara", "Satu", "Sinji", "Thomas",
      "Tina", "Tingting", "Xander", "Yelda", "Yuna", "Zosia", "Zuzana", "Vani", "Soumya", "Geeta", "Piya"],
    "de-DE": ["Anna", "Alice", "Alva", "Amélie", "Amira", "Carmit", "Damayanti", "Daniel", "Daria", "Ellen", "Ioana", "Joana", "Kanya",
      "Karen", "Kyoko", "Lana", "Laura", "Lekha", "Lesya", "Linh", "Luciana", "Majed", "Tünde", "Meijia", "Melina", "Milena", "Moira",
      "Mónica", "Montse", "Nora", "Paulina", "Rishi", "Samantha", "Sara", "Satu", "Sinji", "Tessa", "Thomas", "Tina", "Tingting", "Xander",
      "Yelda", "Yuna", "Zosia", "Zuzana", "Vani", "Soumya", "Fred", "Geeta", "Junior", "Kathy", "Piya", "Ralph"],
  };
  expect(stock("26.6.2")).toHaveLength(53);
  expect(stock("26.6.2")).toContain("Samantha|en-US|urn:moz-tts:osx:com.apple.voice.super-compact.en-US.Samantha");
  const versions = new Set<string>();
  for (let seed = 1; seed <= 100; seed++) {
    const list = voices("en-US", seed);
    // The list is one version's stock list in stock order, the same on every launch.
    const [english, german] = [list, voices("de-DE", seed)];
    const version = ["15.7.9", "14.8.9"].find((macos) => JSON.stringify(stock(macos)) === JSON.stringify(english!.map(entry)))
      ?? (english!.map(entry).sort().join() === [...stock("26.6.2")].sort().join() ? "26.6.2" : undefined);
    expect(version).toBeDefined();
    versions.add(version!);
    if (version === "26.6.2") {
      expect(english!.map((voice) => voice.name)).toEqual(mac26["en-US"]);
      expect(german!.map((voice) => voice.name)).toEqual(mac26["de-DE"]);
      const first = (locale: string, count: number) => voices(locale, seed).slice(0, count).map((voice) => voice.name);
      expect(first("fr-FR", 2)).toEqual(["Thomas", "Amélie"]);
      // Stock Firefox 159.0.1 on macOS 26.7: the voices of the default's own locale come next, also for a language without a voice.
      expect(first("et-EE", 6)).toEqual(["Samantha", "Fred", "Junior", "Kathy", "Ralph", "Daniel"]);
      expect(first("zh-HK", 2)).toEqual(["Sinji", "Alice"]);
    } else {
      // Before macOS 26 the system language changes only the default.
      expect(german!.map(entry)).toEqual(english!.map(entry));
    }
    expect(voices("en-US", seed)).toEqual(list);
    expect(list.every((voice) => voice.isLocalService)).toBe(true);
    expect(defaults("en-US", seed)).toEqual(["Samantha en-US"]);
    expect(defaults("de-DE", seed)).toEqual(["Anna de-DE"]);
    expect(defaults("en-GB", seed)).toEqual(["Daniel en-GB"]);
    expect(defaults("es-AR", seed)).toEqual([version === "26.6.2" ? "Mónica es-ES" : "Paulina es-MX"]);
    expect(defaults("en-US", seed, "Win32")).toEqual([]);
  }
  expect([...versions].sort()).toEqual(["14.8.9", "15.7.9", "26.6.2"]);
  for (const [locale, voice] of [
    ["fr-CA", "Amélie fr-CA"], ["en-CA", "Samantha en-US"], ["de-AT", "Anna de-DE"],
    ["zh-Hant-TW", "Meijia zh-TW"], ["ar-SA", "Majed ar-001"], ["ja-JP", "Kyoko ja-JP"],
  ] as const) {
    expect(defaults(locale, 1)).toEqual([voice]);
  }
  // macOS has no Lithuanian voice, so it reads that language with Samantha.
  expect(defaults("lt-LT", 1)).toEqual(["Samantha en-US"]);
});

test("a Windows profile on another computer lists the voices of its speech packs in the order of a real Windows", () => {
  const names = (locale: string, seed: number) => (onLinux({ ...profile(seed, { "navigator.platform": "Win32" }), locale })
    .voices as Array<{ name: string }>).map((voice) => voice.name.replace(/^Microsoft /, "").replace(/ - .*/, ""));
  const lists = (locale: string) => Array.from({ length: 60 }, (_, seed) => names(locale, seed + 1));
  // Stock Firefox 159.0.1 on Windows 11: the registry keys by name, the default voice and the first one swapped, then the Desktop voices.
  expect(lists("en-US")).toContainEqual(["David", "Mark", "Zira", "David Desktop", "Zira Desktop"]);
  expect(lists("en-US")).toContainEqual(["David", "Katja", "Stefan", "Hedda", "Mark", "Zira", "David Desktop", "Hedda Desktop", "Zira Desktop"]);
  expect(lists("fr-FR")).toContainEqual(["Hortense", "Mark", "Zira", "David", "Julie", "Paul", "Hortense Desktop", "Zira Desktop", "David Desktop"]);
  // The pack of the display language, or of the closest one.
  for (const [locale, voice] of [["ru-RU", "Irina"], ["sv-SE", "Bengt"], ["es-CO", "Raul"], ["zh-MO", "Danny"], ["de-LU", "Hedda"], ["uk-UA", "David"], ["en-NZ", "David"]] as const) {
    expect(new Set(lists(locale).map((list) => list[0]))).toEqual(new Set([voice]));
  }
});

test("a Firefox launch carries the closed loopback ports of that launch and never stores them", () => {
  const p = profile(1, {});
  expect(firefoxLaunchConfig(p, undefined, undefined, undefined, undefined, undefined, undefined, undefined, "50400,9333-9999")).toMatchObject({ "aliasmode:closedLoopbackPorts": "50400,9333-9999" });
  expect(firefoxLaunchConfig(p)).not.toHaveProperty("aliasmode:closedLoopbackPorts");
  expect(p.firefox!.config).not.toHaveProperty("aliasmode:closedLoopbackPorts");
  const stored = profile(1, { "aliasmode:closedLoopbackPorts": "1" });
  expect(firefoxLaunchConfig(stored)).not.toHaveProperty("aliasmode:closedLoopbackPorts");
});

test("on a computer that draws in software, a Firefox launch shows the host's renderer and draws without noise", () => {
  const p = profile(3983315515, {
    "navigator.platform": "Linux x86_64", "webGl:vendor": "AMD", "webGl:renderer": "Radeon HD 3200 Graphics, or similar",
    "webGl2:parameters": { "3379": 16384 },
  });
  const normal = onLinux(p);
  expect(normal["webGl:renderer"]).toBe("Radeon HD 3200 Graphics, or similar");
  const software = firefoxLaunchConfig(p, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, "linux", true);
  expect(Object.keys(software).filter((key) => /^webGl2?:/.test(key))).toEqual([]);
  expect(software["aliasmode:canvasSeed"]).toBe(0);
  const rest = (config: Record<string, JsonValue>) => Object.fromEntries(Object.entries(config).filter(([key]) => !/^webGl2?:|^aliasmode:canvasSeed$/.test(key)));
  expect(rest(software)).toEqual(rest(normal));
  expect(p.firefox!.config["webGl:vendor"]).toBe("AMD");
});

test("firefoxLaunchConfig and completeProfileFingerprint keep config.timezone synced with profile.timezone", () => {
  const drifted: Profile = {
    ...profile(7, { timezone: "America/Chicago" }),
    timezone: "America/Los_Angeles",
    timezoneManual: true,
  };
  expect(firefoxLaunchConfig(drifted).timezone).toBe("America/Los_Angeles");
  expect(completeProfileFingerprint(drifted).firefox!.config.timezone).toBe("America/Los_Angeles");

  const lowercase: Profile = {
    ...profile(7, { timezone: "America/Chicago" }),
    timezone: "america/los_angeles",
    timezoneManual: true,
  };
  expect(firefoxLaunchConfig(lowercase).timezone).toBe("America/Los_Angeles");
  expect(completeProfileFingerprint(lowercase).firefox!.config.timezone).toBe("America/Los_Angeles");
});
