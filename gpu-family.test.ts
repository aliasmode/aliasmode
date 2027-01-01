import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildNewProfile, changeSystem, freshIdentity, withDefaultBrowser } from "./create.ts";
import { chromiumGpuArgs, chromiumGpuCatalogueArgs, chromiumMediaArgs, chromiumOsReleaseArgs, deriveFingerprintFlags, hostOsRelease, hostPlatformOs, newChromiumIdentity, newProfileGpuIdentity, normalizeProfileIdentity } from "./fingerprint.ts";
import { createFirefoxProfileConfig, firefoxCardName, graphicsIdentity } from "./firefox-config.ts";
import { detectHostGpu, hostGpu, intelMacGraphicsVendor, linuxGpuVendor, resetHostGpuForTest, spawnText, waitForHostGpu, windowsGpu } from "./host-gpu.ts";
import { parseExport, serializeAdsTxt, serializeXlsxRows } from "./parse.ts";
import { decodePortableProfile, encodePortableProfile } from "./portable-profile.ts";
import { Launcher } from "./launcher.ts";
import { ProfileStore } from "./store.ts";

/** What a new profile of this computer's own system stores about its release. Linux has none. */
const ownRelease = hostOsRelease() ? { osRelease: hostOsRelease() } : {};

test("Windows takes the GPU that drives a display, and skips virtual adapters", () => {
  const nvidia = { PNPDeviceID: "PCI\\VEN_10DE&DEV_2482&SUBSYS_00000000&REV_A1\\4&1", Name: "NVIDIA GeForce RTX 3070 Ti", CurrentHorizontalResolution: 2560 };
  const intel = { PNPDeviceID: "PCI\\VEN_8086&DEV_9A49&SUBSYS_0A1C1028&REV_01\\3&1", Name: "Intel(R) Iris(R) Xe Graphics", CurrentHorizontalResolution: null };
  const hyperV = { PNPDeviceID: "VMBUS\\{DA0A7802-E377-4AAC-8E77-0558EB1073F8}\\{5620E0C7}", CurrentHorizontalResolution: 1024 };
  expect(windowsGpu(JSON.stringify([intel, nvidia]))).toEqual({ vendor: "nvidia", name: "NVIDIA GeForce RTX 3070 Ti", generation: "ampere" });
  // A laptop: the integrated GPU drives the screen, and the browser draws on it.
  expect(windowsGpu(JSON.stringify([{ ...intel, CurrentHorizontalResolution: 1920 }, { ...nvidia, CurrentHorizontalResolution: null }])))
    .toEqual({ vendor: "intel", name: "Intel(R) Iris(R) Xe Graphics", generation: "gen-12lp" });
  expect(windowsGpu(JSON.stringify({ PNPDeviceID: "PCI\\VEN_1002&DEV_73BF&SUBSYS_0E3A1002", CurrentHorizontalResolution: 1920 }))).toEqual({ vendor: "amd" });
  expect(windowsGpu(JSON.stringify({ PNPDeviceID: "ACPI\\QCOM0C36\\2&DABA3FF&0" }))).toEqual({ vendor: "qualcomm", generation: "adreno-7xx" });
  // A GeForce GTX 980: the engine's list has no card of its generation.
  expect(windowsGpu(JSON.stringify({ PNPDeviceID: "PCI\\VEN_10DE&DEV_13C0&SUBSYS_29783842" }))).toEqual({ vendor: "nvidia" });
  expect(windowsGpu(JSON.stringify([hyperV, { PNPDeviceID: "PCI\\VEN_1414&DEV_008E" }]))).toBeUndefined();
  expect(windowsGpu("")).toBeUndefined();
});

test("Linux takes the boot display GPU from /sys/class/drm", () => {
  const drm = mkdtempSync(join(tmpdir(), "aliasmode-drm-"));
  const card = (name: string, vendor: string, bootVga?: string) => {
    mkdirSync(join(drm, name, "device"), { recursive: true });
    writeFileSync(join(drm, name, "device", "vendor"), `${vendor}\n`);
    if (bootVga !== undefined) writeFileSync(join(drm, name, "device", "boot_vga"), `${bootVga}\n`);
  };
  expect(linuxGpuVendor(drm)).toBeUndefined();
  card("card0", "0x1af4");
  expect(linuxGpuVendor(drm)).toBeUndefined();
  card("card1", "0x8086", "0");
  card("card2", "0x10de", "1");
  mkdirSync(join(drm, "card2-HDMI-A-1"));
  expect(linuxGpuVendor(drm)).toBe("nvidia");
  expect(linuxGpuVendor(join(drm, "missing"))).toBeUndefined();
});

test("Apple Silicon is Apple, and an Intel Mac reads its vendor from system_profiler", async () => {
  const never = async () => { throw new Error("no command expected"); };
  expect(await detectHostGpu("darwin", "arm64", never, "Apple M2 Pro")).toEqual({ vendor: "apple", generation: "m2" });
  expect(await detectHostGpu("darwin", "arm64", never, "Apple M5")).toEqual({ vendor: "apple" });
  const report = JSON.stringify({ SPDisplaysDataType: [{ sppci_model: "Intel UHD Graphics 630", spdisplays_vendor: "Intel" }, { sppci_model: "AMD Radeon Pro 5500M" }] });
  expect(await detectHostGpu("darwin", "x64", async () => report)).toEqual({ vendor: "intel" });
  expect(await detectHostGpu("darwin", "x64", async () => "")).toBeUndefined();
  expect(await detectHostGpu("freebsd" as NodeJS.Platform, "x64", never)).toBeUndefined();
});

test("the host GPU is read once without blocking, and a timed-out read is not kept", async () => {
  resetHostGpuForTest();
  let calls = 0;
  const timedOut = async () => { calls++; throw new Error("GPU detection timed out"); };
  const [first, second] = await Promise.all([waitForHostGpu(timedOut), waitForHostGpu(timedOut)]);
  expect([first, second, calls]).toEqual([undefined, undefined, 1]);
  expect(await waitForHostGpu(async () => ({ vendor: "amd" }))).toEqual({ vendor: "amd" });
  expect(await waitForHostGpu(async () => ({ vendor: "nvidia" }))).toEqual({ vendor: "amd" });
  expect(hostGpu()).toEqual({ vendor: "amd" });
  // While the read is pending, a profile made without waiting stores no GPU decision.
  resetHostGpuForTest();
  let finish!: (gpu: { vendor: "intel" }) => void;
  const pending = waitForHostGpu(() => new Promise((resolve) => { finish = resolve; }));
  expect(hostGpu()).toBeUndefined();
  finish({ vendor: "intel" });
  expect(await pending).toEqual({ vendor: "intel" });
  expect(hostGpu()).toEqual({ vendor: "intel" });
  resetHostGpuForTest();
});

test("a detection command that exits with an error is a failed read, never 'no GPU'", async () => {
  expect(await spawnText([process.execPath, "-e", "process.stdout.write('ok')"])).toBe("ok");
  await expect(spawnText([process.execPath, "-e", "process.exit(3)"])).rejects.toThrow("code 3");
  const failing = () => spawnText([process.execPath, "-e", "process.exit(1)"]);
  await expect(detectHostGpu("win32", "x64", failing)).rejects.toThrow();
  await expect(detectHostGpu("darwin", "x64", failing)).rejects.toThrow();
  resetHostGpuForTest();
  let calls = 0;
  const failedRead = () => { calls++; return detectHostGpu("win32", "x64", failing); };
  expect(await waitForHostGpu(failedRead)).toBeUndefined();
  expect(await waitForHostGpu(failedRead)).toBeUndefined();
  expect(calls).toBe(2);
  expect(await waitForHostGpu(async () => ({ vendor: "intel" }))).toEqual({ vendor: "intel" });
  resetHostGpuForTest();
});

test("New identity makes the GPU decision again on this computer and drops the old identity", () => {
  const host = hostPlatformOs();
  const old = {
    ...buildNewProfile({ engine: "chromium", chromiumRuntime: "aliasmode", platformOs: host }, () => false, undefined, undefined),
    identity: { gpu: { vendor: "intel", anchor: `${host}-other-computer-dead` }, mediaCatalogue: 2 },
  };
  const expected = newProfileGpuIdentity(host, host, "nvidia");
  // A new identity is a new profile: it also takes the second media device table.
  const fresh = { ...(expected ? { gpu: expected } : {}), mediaCatalogue: 2, gpuCatalogue: 2, ...ownRelease };
  expect(freshIdentity(old, () => false, "nvidia").identity).toEqual(fresh);
  // This computer's GPU is not read: the profile stores no decision, not the old one.
  expect(freshIdentity(old, () => false, undefined).identity).toEqual({ mediaCatalogue: 2, gpuCatalogue: 2, ...ownRelease });
  // A profile made before identities existed gets this computer's decision.
  const { identity: _identity, ...older } = old;
  expect(freshIdentity(older, () => false, "nvidia").identity).toEqual(fresh);
  // The store forgets the old decision too, here and on every computer that applies the new identity.
  const store = new ProfileStore(":memory:");
  store.upsertProfile(old);
  store.resetIdentity(freshIdentity(store.getProfile(old.id)!, () => false, undefined));
  expect(store.getProfile(old.id)?.identity).toEqual({ mediaCatalogue: 2, gpuCatalogue: 2, ...ownRelease });
  store.resetIdentity(freshIdentity(store.getProfile(old.id)!, () => false, "nvidia"));
  expect(store.getProfile(old.id)?.identity).toEqual(fresh);
  // CloakBrowser stores no GPU decision.
  const cloak = { ...buildNewProfile({ engine: "chromium", chromiumRuntime: "cloakbrowser", platformOs: host }, () => false), identity: old.identity };
  expect(freshIdentity(cloak, () => false, "nvidia")).not.toHaveProperty("identity");
});

test("a new profile stores its GPU decision: the engine's family where it has one, else the host GPU switch, on the host's own system only", () => {
  expect(newProfileGpuIdentity("windows", "windows", "intel")).toEqual({ vendor: "intel", anchor: "windows-d3d11-intel-79dfeb5b4f99" });
  expect(newProfileGpuIdentity("windows", "windows", "nvidia")).toEqual({ vendor: "nvidia", anchor: "windows-d3d11-nvidia-0947761dfbe9" });
  expect(newProfileGpuIdentity("windows", "windows", "qualcomm")).toEqual({ vendor: "qualcomm", anchor: "windows-d3d11-qualcomm-6388f9914f3f" });
  expect(newProfileGpuIdentity("macos", "macos", "apple", "arm64")).toEqual({ vendor: "apple", anchor: "macos-metal-apple-850a91233555" });
  // No measured family, or one of another graphics system (NVIDIA on Linux): the engine's host-GPU switch.
  for (const [os, vendor] of [["windows", "amd"], ["linux", "intel"], ["linux", "amd"], ["linux", "nvidia"], ["macos", "intel"], ["macos", "amd"]]) {
    expect(newProfileGpuIdentity(os!, os!, vendor)).toEqual({ vendor: vendor!, anchor: "host" });
  }
  // Another system, a computer without a known GPU, or a vendor with neither: no decision (the seed draw).
  expect(newProfileGpuIdentity("windows", "macos", "intel")).toBeUndefined();
  expect(newProfileGpuIdentity("linux", "windows", "nvidia")).toBeUndefined();
  expect(newProfileGpuIdentity("windows", "windows", undefined)).toBeUndefined();
  expect(newProfileGpuIdentity("linux", "linux", "qualcomm")).toBeUndefined();
  expect(newProfileGpuIdentity("macos", "macos", undefined, "arm64")).toBeUndefined();
});

test("a Windows profile made on a Linux computer without a graphics card claims Intel graphics", () => {
  expect(newProfileGpuIdentity("windows", "linux", undefined, "x64", {})).toEqual({ vendor: "intel", anchor: "windows-d3d11-intel-79dfeb5b4f99" });
  // With a card, for another system and with the switch off everything stays as it was.
  expect(newProfileGpuIdentity("windows", "linux", "nvidia", "x64", {})).toBeUndefined();
  for (const os of ["macos", "linux"]) expect(newProfileGpuIdentity(os, "linux", undefined, "x64", {})).toBeUndefined();
  expect(newProfileGpuIdentity("windows", "linux", undefined, "x64", { ALIASMODE_SWITCHES_OFF: "gpu-family" })).toBeUndefined();
});

test("a macOS profile made on an Intel Mac always stores the host GPU switch, so the engine never shows Apple Silicon", () => {
  for (const vendor of ["intel", "amd", "nvidia", undefined]) {
    expect(newProfileGpuIdentity("macos", "macos", vendor, "x64", {})).toEqual({ vendor: vendor ?? "unknown", anchor: "host" });
  }
  expect(chromiumGpuArgs({ chromiumRuntime: "aliasmode", platformOs: "macos", identity: { gpu: newProfileGpuIdentity("macos", "macos", undefined, "x64", {}) } }, {}, "macos"))
    .toEqual(["--fingerprint-gpu-host"]);
  // Other systems on an Intel Mac, and the gpu-family switch off, stay as before.
  expect(newProfileGpuIdentity("windows", "macos", undefined, "x64", {})).toBeUndefined();
  expect(newProfileGpuIdentity("macos", "macos", undefined, "x64", { ALIASMODE_SWITCHES_OFF: "gpu-family" })).toBeUndefined();
});

test("launch flags come only from the stored decision, never from the vendor", () => {
  const aliasmode = { chromiumRuntime: "aliasmode" as const, platformOs: "windows" };
  const nvidia = { ...aliasmode, identity: { gpu: { vendor: "nvidia", anchor: "windows-d3d11-nvidia-0947761dfbe9" } } };
  expect(chromiumGpuArgs(nvidia, {}, "windows")).toEqual(["--fingerprint-anchor=windows-d3d11-nvidia-0947761dfbe9"]);
  // A stored id is sent as stored, also one this version's table does not list.
  expect(chromiumGpuArgs({ ...aliasmode, identity: { gpu: { vendor: "amd", anchor: "windows-d3d11-amd-0123456789ab" } } }, {}, "windows"))
    .toEqual(["--fingerprint-anchor=windows-d3d11-amd-0123456789ab"]);
  // A vendor without a stored anchor gets nothing, whatever the tables hold.
  expect(chromiumGpuArgs({ ...aliasmode, identity: { gpu: { vendor: "nvidia" } } }, {}, "windows")).toEqual([]);
  expect(chromiumGpuArgs({ ...aliasmode, identity: { gpu: { vendor: "amd" } } }, {}, "windows")).toEqual([]);
  expect(chromiumGpuArgs(aliasmode, {}, "windows")).toEqual([]);
  expect(chromiumGpuArgs({ identity: nvidia.identity }, {}, "windows")).toEqual([]);
  // The host switch, only on a computer of the profile's system.
  const host = { ...aliasmode, identity: { gpu: { vendor: "amd", anchor: "host" } } };
  expect(chromiumGpuArgs(host, {}, "windows")).toEqual(["--fingerprint-gpu-host"]);
  expect(chromiumGpuArgs(host, {}, "macos")).toEqual([]);
  expect(chromiumGpuArgs({ ...host, platformOs: "macos" }, {}, "macos")).toEqual(["--fingerprint-gpu-host"]);
  // Every Linux profile on Linux shows this computer's GPU, whatever it stores.
  for (const identity of [undefined, nvidia.identity, { gpu: { vendor: "nvidia", anchor: "linux-vulkan-nvidia-adf287b8f0ee" } }]) {
    expect(chromiumGpuArgs({ ...aliasmode, platformOs: "linux", identity }, {}, "linux")).toEqual(["--fingerprint-gpu-host"]);
  }
  expect(chromiumGpuArgs({ ...aliasmode, platformOs: "linux" }, {}, "windows")).toEqual([]);
  expect(chromiumGpuArgs(aliasmode, {}, "linux")).toEqual([]);
  // A system changed after creation never shows another system's family.
  expect(chromiumGpuArgs({ ...nvidia, platformOs: "macos" }, {}, "macos")).toEqual([]);
  // The internal switch turns the rule off for bisecting a failed gate.
  expect(chromiumGpuArgs(nvidia, { ALIASMODE_SWITCHES_OFF: "x, gpu-family" }, "windows")).toEqual([]);
  expect(chromiumGpuArgs(host, { ALIASMODE_SWITCHES_OFF: "gpu-family" }, "windows")).toEqual([]);
});

test("new AliasMode Chromium profiles store the host GPU; CloakBrowser and hosts without a known GPU store none", () => {
  const host = hostPlatformOs();
  const nvidia = buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: host }, () => false, undefined, "nvidia");
  const nvidiaGpu = {
    windows: { anchor: "windows-d3d11-nvidia-0947761dfbe9", flag: "--fingerprint-anchor=windows-d3d11-nvidia-0947761dfbe9" },
    linux: { anchor: "host", flag: "--fingerprint-gpu-host" },
  }[host as "windows" | "linux"];
  if (nvidiaGpu) {
    expect(nvidia.identity).toEqual({ gpu: { vendor: "nvidia", anchor: nvidiaGpu.anchor }, mediaCatalogue: 2, gpuCatalogue: 2, ...ownRelease });
    expect(deriveFingerprintFlags(nvidia)).toContain(nvidiaGpu.flag);
  }
  expect(buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: host }, () => false, undefined, "amd").identity).toEqual({ gpu: { vendor: "amd", anchor: "host" }, mediaCatalogue: 2, gpuCatalogue: 2, ...ownRelease });
  expect(buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: host }, () => false, undefined, "").identity).toEqual({ mediaCatalogue: 2, gpuCatalogue: 2, ...ownRelease });
  expect(buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: host === "linux" ? "macos" : "linux" }, () => false, undefined, "nvidia").identity).toEqual({ mediaCatalogue: 2, gpuCatalogue: 2, ...(host === "linux" ? { osRelease: 15 } : {}) });
  expect(buildNewProfile({ chromiumRuntime: "cloakbrowser", platformOs: host }, () => false, undefined, "nvidia").identity).toBeUndefined();
  expect(buildNewProfile({ engine: "firefox", platformOs: host }, () => false, undefined, "nvidia").identity).toBeUndefined();
  const imported = withDefaultBrowser({ ...buildNewProfile({ chromiumRuntime: "cloakbrowser", platformOs: host }, () => false), engine: undefined, extensions: ["abcdefghijklmnopabcdefghijklmnop"] }, "amd");
  if (imported.chromiumRuntime) expect(imported.identity).toEqual({ gpu: { vendor: "amd", anchor: "host" }, mediaCatalogue: 2, gpuCatalogue: 2, ...ownRelease });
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

test("new Firefox profiles get a card of the host GPU vendor where their system has one", () => {
  const vendorOf = (config: Record<string, unknown>) => `${config["webGl:vendor"]} ${config["webGl:renderer"]}`;
  for (let seed = 1; seed <= 40; seed++) {
    expect(vendorOf(createFirefoxProfileConfig(1920, 1080, "windows", seed, "nvidia").config)).toMatch(/NVIDIA/);
    expect(vendorOf(createFirefoxProfileConfig(1920, 1080, "windows", seed, "intel").config)).toMatch(/Intel/);
    expect(vendorOf(createFirefoxProfileConfig(1920, 1080, "windows", seed, "amd").config)).toMatch(/AMD|Radeon/);
    expect(vendorOf(createFirefoxProfileConfig(1920, 1080, "linux", seed, "intel").config)).toMatch(/Intel/);
  }
  // No Windows computer has an Apple GPU: the whole Windows set stays, as before the rule.
  const seed = 7;
  expect(createFirefoxProfileConfig(1920, 1080, "windows", seed, "apple").config["webGl:renderer"])
    .toBe(createFirefoxProfileConfig(1920, 1080, "windows", seed).config["webGl:renderer"]);
  // 160 generated configs take more than the default 5 seconds on slower computers.
}, 30_000);

test("a Windows card has the class name Firefox gives it", () => {
  // The answers of Firefox 163's own SanitizeRenderer.cpp for these adapters.
  const classes: Record<string, string[]> = {
    "NVIDIA GeForce GTX 980": ["NVIDIA GeForce RTX 5090", "NVIDIA GeForce RTX 3060", "NVIDIA GeForce GTX 1050 Ti", "NVIDIA GeForce GT 1030", "NVIDIA GeForce GTX 960M", "NVIDIA Quadro P620", "NVIDIA Quadro RTX 4000", "NVIDIA TITAN Xp"],
    "NVIDIA GeForce GTX 480": ["NVIDIA GeForce GT 710", "NVIDIA GeForce MX450", "NVIDIA GeForce 840M", "NVIDIA Quadro K2200"],
    "NVIDIA GeForce 8800 GTX": ["NVIDIA L4", "NVIDIA RTX A2000", "NVIDIA RTX 4000 SFF Ada Generation", "NVIDIA T1000", "NVIDIA GeForce MX150", "NVIDIA GeForce 9500 GT", "NVIDIA Quadro 600", "NVIDIA Tesla T4"],
    "Radeon R9 200 Series": ["AMD Radeon(TM) Graphics", "AMD Radeon RX 6600", "AMD Radeon(TM) 780M Graphics", "AMD Radeon(TM) Vega 8 Graphics", "Radeon RX 580 Series", "AMD Radeon R5 Graphics", "AMD Radeon VII"],
    "Radeon HD 5850": ["AMD Radeon HD 7800 Series", "AMD Radeon HD 5450"],
    "Radeon HD 3200 Graphics": ["ATI Radeon HD 4200"],
    "Intel(R) HD Graphics": ["Intel(R) Iris(R) Xe Graphics", "Intel(R) UHD Graphics", "Intel(R) HD Graphics 4600", "Intel(R) Graphics", "Intel(R) Iris(R) Plus Graphics"],
    "Intel(R) HD Graphics 400": ["Intel(R) UHD Graphics 620", "Intel(R) UHD Graphics 770", "Intel(R) HD Graphics 5500", "Intel(R) HD Graphics P530", "Intel(R) Iris(R) Plus Graphics 655"],
    "Intel(R) Arc(TM) A750 Graphics": ["Intel(R) Arc(TM) Graphics", "Intel(R) Arc(TM) A770 Graphics", "Intel(R) Arc(TM) 140V GPU (16GB)"],
  };
  for (const [name, adapters] of Object.entries(classes)) for (const adapter of adapters) expect([adapter, firefoxCardName(adapter)]).toEqual([adapter, name]);
  expect(firefoxCardName("Microsoft Basic Render Driver")).toBeUndefined();
});

test("a new Windows Firefox profile names the class of this computer's own card, everywhere the card is named", () => {
  const named = (vendor: string, adapter: string) => graphicsIdentity("windows", 5, vendor, adapter);
  for (const [vendor, adapter, renderer] of [
    ["nvidia", "NVIDIA GeForce RTX 3060", "ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar"],
    ["nvidia", "NVIDIA L4", "ANGLE (NVIDIA, NVIDIA GeForce 8800 GTX Direct3D11 vs_5_0 ps_5_0), or similar"],
    ["intel", "Intel(R) Iris(R) Xe Graphics", "ANGLE (Intel, Intel(R) HD Graphics Direct3D11 vs_5_0 ps_5_0), or similar"],
    ["intel", "Intel(R) UHD Graphics 620", "ANGLE (Intel, Intel(R) HD Graphics 400 Direct3D11 vs_5_0 ps_5_0), or similar"],
    ["intel", "Intel(R) Arc(TM) Graphics", "ANGLE (Intel, Intel(R) Arc(TM) A750 Graphics Direct3D11 vs_5_0 ps_5_0), or similar"],
    ["amd", "AMD Radeon(TM) Graphics", "ANGLE (AMD, Radeon R9 200 Series Direct3D11 vs_5_0 ps_5_0), or similar"],
  ] as const) {
    const keys = named(vendor, adapter);
    expect(keys["webGl:renderer"]).toBe(renderer);
    for (const list of ["webGl:parameters", "webGl2:parameters"]) {
      // 37446 is UNMASKED_RENDERER_WEBGL, 7937 RENDERER.
      const { 37446: unmasked, 7937: plain } = keys[list] as Record<string, string>;
      expect([list, unmasked ?? renderer, plain ?? renderer]).toEqual([list, renderer, renderer]);
    }
    expect(graphicsIdentity("windows", 6, vendor, adapter)).toEqual(keys);
  }
  // A name without the vendor (the rule is off), and a profile of another system, change nothing.
  expect(graphicsIdentity("windows", 5, undefined, "NVIDIA L4")).toEqual(graphicsIdentity("windows", 5));
  expect(graphicsIdentity("linux", 5, "intel", "Intel(R) UHD Graphics 620")).toEqual(graphicsIdentity("linux", 5, "intel"));
});

test("a stored identity stays through edits, travels in Cloud schema V5, and older payloads must not carry one", () => {
  const store = new ProfileStore(":memory:");
  const identity = { gpu: { vendor: "intel", anchor: "windows-d3d11-intel-79dfeb5b4f99" }, mediaCatalogue: 2 };
  const profile = { ...buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: "windows" }, () => false, undefined, ""), identity };
  store.upsertProfile(profile);
  const { identity: _identity, ...edited } = store.getProfile(profile.id)!;
  store.upsertProfile({ ...edited, name: "renamed" });
  expect(store.getProfile(profile.id)).toMatchObject({ name: "renamed", identity });

  const payload = encodePortableProfile(store.getProfile(profile.id)!);
  expect(payload.schemaVersion).toBe(5);
  expect(payload.profile).toMatchObject({ chromiumRuntime: "aliasmode", identity });
  expect(decodePortableProfile(payload).profile.identity).toEqual(identity);
  // A newer client's values, and the reserved text bucket, are kept unchanged.
  const newer = { ...payload, profile: { ...payload.profile, identity: { gpu: { vendor: "moore-threads" }, textBucket: "win.smoothing-off" } } };
  expect(encodePortableProfile(decodePortableProfile(newer as any).profile).profile).toMatchObject({ identity: newer.profile.identity });

  for (const invalid of [
    { ...payload, schemaVersion: 3 },
    { ...payload, profile: { ...payload.profile, identity: { gpu: { vendor: "NVIDIA" } } } },
    { ...payload, profile: { ...payload.profile, identity: { gpu: { vendor: "nvidia", model: "x" } } } },
    { ...payload, profile: { ...payload.profile, identity: {} } },
    { ...payload, profile: { ...payload.profile, identity: { mediaCatalogue: 0 } } },
    { ...payload, profile: { ...payload.profile, identity: { mediaCatalogue: 2.5 } } },
    { ...payload, profile: { ...payload.profile, identity: { mediaCatalogue: "2" } } },
  ]) {
    expect(() => decodePortableProfile(invalid as any)).toThrow("unsupported portable profile payload");
  }
  const { identity: _dropped, ...v3 } = payload.profile as any;
  expect(() => decodePortableProfile({ ...payload, profile: v3 } as any)).toThrow("unsupported portable profile payload");
  expect(() => normalizeProfileIdentity({ gpu: { vendor: "nvidia" }, noise: true })).toThrow("unsupported profile identity");
  expect(() => store.upsertProfile({ ...buildNewProfile({ chromiumRuntime: "cloakbrowser" }, () => false), identity: { gpu: { vendor: "nvidia" } } }))
    .toThrow("only AliasMode Chromium profiles store an identity");
  store.close();
});

test("export and import keep the stored identity", () => {
  const identity = { gpu: { vendor: "nvidia", anchor: "windows-d3d11-nvidia-0947761dfbe9" }, mediaCatalogue: 2 };
  const profile = { ...buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: "windows" }, () => false, undefined, ""), identity };
  const { identity: _none, ...legacy } = buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: "windows" }, () => false, undefined, "");
  const text = serializeAdsTxt([profile, legacy]);
  expect(text.match(/^identity=.*$/gm)).toEqual([`identity=${JSON.stringify(identity)}`]);
  const imported = parseExport(text);
  expect(imported.imports.every((item) => item.validationErrors.length === 0)).toBe(true);
  expect(imported.profiles.find((item) => item.id === profile.id)?.identity).toEqual(identity);
  expect(imported.profiles.find((item) => item.id === legacy.id)?.identity).toBeUndefined();
  const sheet = serializeXlsxRows([profile]);
  expect(sheet.rows[0]![sheet.headers.indexOf("identity")]).toBe(JSON.stringify(identity));
  expect(serializeXlsxRows([legacy]).headers).not.toContain("identity");

  const store = new ProfileStore(":memory:");
  store.upsertProfile(imported.profiles.find((item) => item.id === profile.id)!);
  expect(store.getProfile(profile.id)?.identity).toEqual(identity);
  store.close();

  // An invalid identity, or one on a browser that has none, is refused rather than dropped.
  const invalid = (value: string, runtime = "aliasmode") =>
    parseExport(text.split("\n").map((line) => line.startsWith("identity=") ? `identity=${value}` : line.startsWith("chromium_runtime=") ? `chromium_runtime=${runtime}` : line).join("\n"))
      .imports.find((item) => item.profile.id === profile.id)!.validationErrors;
  expect(invalid("{}")).toEqual([]);
  expect(invalid("{not json")[0]).toStartWith("invalid identity");
  expect(invalid(JSON.stringify({ gpu: { vendor: "NVIDIA" } }))[0]).toStartWith("invalid identity");
  expect(invalid(JSON.stringify(identity), "cloakbrowser")).toContain("invalid identity: only AliasMode Chromium profiles store an identity");
});

test("only AliasMode Chromium profiles made with the second media table launch with it", () => {
  expect(chromiumMediaArgs({ chromiumRuntime: "aliasmode", identity: { mediaCatalogue: 2 } })).toEqual(["--fingerprint-media-catalogue=2"]);
  expect(chromiumMediaArgs({ chromiumRuntime: "aliasmode", identity: { gpu: { vendor: "intel" } } })).toEqual([]);
  expect(chromiumMediaArgs({ chromiumRuntime: "aliasmode", identity: { mediaCatalogue: 3 } })).toEqual([]);
  expect(chromiumMediaArgs({ identity: { mediaCatalogue: 2 } })).toEqual([]);
  expect(chromiumMediaArgs(buildNewProfile({ chromiumRuntime: "aliasmode" }, () => false))).toEqual(["--fingerprint-media-catalogue=2"]);
});

test("new AliasMode Chromium profiles store the second media table on every system, a Mac too", () => {
  const gpu = { vendor: "apple", anchor: "macos-metal-apple-850a91233555" };
  expect(newChromiumIdentity(gpu, undefined)).toEqual({ gpu, mediaCatalogue: 2, gpuCatalogue: 2 });
  expect(newChromiumIdentity(undefined, undefined)).toEqual({ mediaCatalogue: 2, gpuCatalogue: 2 });
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  const arch = Object.getOwnPropertyDescriptor(process, "arch")!;
  Object.defineProperty(process, "platform", { value: "darwin" });
  Object.defineProperty(process, "arch", { value: "arm64" });
  try {
    expect(buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: "macos" }, () => false, undefined, "apple").identity?.mediaCatalogue).toBe(2);
    expect(buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: "macos" }, () => false, undefined, "").identity).toMatchObject({ mediaCatalogue: 2, gpuCatalogue: 2 });
    // An Intel Mac whose GPU read failed still stores the host GPU switch.
    Object.defineProperty(process, "arch", { value: "x64" });
    expect(buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: "macos" }, () => false, undefined, "").identity)
      .toMatchObject({ gpu: { vendor: "unknown", anchor: "host" }, mediaCatalogue: 2, gpuCatalogue: 2 });
  } finally {
    Object.defineProperty(process, "platform", platform);
    Object.defineProperty(process, "arch", arch);
  }
});

test("only AliasMode Chromium profiles made with the second GPU table launch with it", () => {
  expect(chromiumGpuCatalogueArgs({ chromiumRuntime: "aliasmode", identity: { gpuCatalogue: 2 } })).toEqual(["--fingerprint-gpu-catalogue=2"]);
  expect(chromiumGpuCatalogueArgs({ chromiumRuntime: "aliasmode", identity: { mediaCatalogue: 2 } })).toEqual([]);
  expect(chromiumGpuCatalogueArgs({ chromiumRuntime: "aliasmode", identity: { gpuCatalogue: 3 } })).toEqual([]);
  expect(chromiumGpuCatalogueArgs({ identity: { gpuCatalogue: 2 } })).toEqual([]);
  const launcher = new Launcher({ store: new ProfileStore(":memory:"), binaryPath: "", hostPlatform: "linux", hostArch: "x64" });
  const profile = buildNewProfile({ chromiumRuntime: "aliasmode" }, () => false, undefined, "");
  const args = (identity: typeof profile.identity) => launcher.buildArgs({ ...profile, identity }, 9444, "/data/profile", [])
    .filter((arg) => /^--fingerprint-(media|gpu)-catalogue=/.test(arg));
  expect(args(profile.identity)).toEqual(["--fingerprint-media-catalogue=2", "--fingerprint-gpu-catalogue=2"]);
  expect(args({ mediaCatalogue: 2 })).toEqual(["--fingerprint-media-catalogue=2"]);
});

test("new AliasMode Chromium profiles store the second GPU table and the system release from Chromium 160 only", () => {
  expect(newChromiumIdentity(undefined, 11, "159.0.0.0")).toEqual({ mediaCatalogue: 2 });
  expect(newChromiumIdentity(undefined, 11, "160.0.0.0")).toEqual({ mediaCatalogue: 2, gpuCatalogue: 2, osRelease: 11 });
  expect(newChromiumIdentity(undefined, undefined, "161.0.0.0")).toEqual({ mediaCatalogue: 2, gpuCatalogue: 2 });
});

test("a profile of this computer's own system launches with the release it was made on", () => {
  expect(hostOsRelease("win32", "10.0.26100")).toBe(11);
  expect(hostOsRelease("win32", "10.0.22000")).toBe(11);
  expect(hostOsRelease("win32", "10.0.19045")).toBe(10);
  expect(hostOsRelease("darwin", "24.6.0")).toBe(15);
  expect(hostOsRelease("darwin", "25.1.0")).toBe(26);
  expect(hostOsRelease("darwin", "27.0.0")).toBe(27);
  expect(hostOsRelease("linux", "6.8.0-138-generic")).toBeUndefined();
  expect(chromiumOsReleaseArgs({ chromiumRuntime: "aliasmode", identity: { osRelease: 11 } })).toEqual(["--fingerprint-os-release=11"]);
  expect(chromiumOsReleaseArgs({ chromiumRuntime: "aliasmode", identity: { gpuCatalogue: 2 } })).toEqual([]);
  expect(chromiumOsReleaseArgs({ identity: { osRelease: 11 } })).toEqual([]);
  expect(buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: "linux" }, () => false, undefined, "").identity?.osRelease).toBeUndefined();
  const launcher = new Launcher({ store: new ProfileStore(":memory:"), binaryPath: "", hostPlatform: "win32", hostArch: "x64" });
  const profile = { ...buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: "windows" }, () => false, undefined, ""), identity: { gpuCatalogue: 2, osRelease: 11 } };
  expect(launcher.buildArgs(profile, 9444, "C:\\data\\profile", [])).toContain("--fingerprint-os-release=11");
});

test("a profile that gets another system gets a release of that system", () => {
  const made = (platformOs: string) => buildNewProfile({ chromiumRuntime: "aliasmode", platformOs }, () => false, undefined, "").identity?.osRelease;
  const profile = buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: "macos" }, () => false, undefined, "");
  for (const platformOs of ["windows", "linux", "macos", "windows"]) {
    changeSystem(profile, platformOs);
    expect(profile.platformOs).toBe(platformOs);
    expect(profile.identity?.osRelease).toBe(made(platformOs));
  }
  // The same system again keeps the stored release, and an older profile gets none.
  const windows10 = { ...profile, identity: { ...profile.identity, osRelease: 10 } };
  changeSystem(windows10, "windows");
  expect(windows10.identity.osRelease).toBe(10);
  const older = { ...profile, identity: { mediaCatalogue: 2 } };
  changeSystem(older, "macos");
  expect(older.identity).toEqual({ mediaCatalogue: 2 });
});

test("a Windows or Mac profile with a font pack has the release of its fonts, unless it stores one", () => {
  const create = (platformOs: "windows" | "macos") => buildNewProfile({ chromiumRuntime: "aliasmode", platformOs }, () => false, undefined, "");
  const made = create("windows"), mac = create("macos");
  expect(made.identity?.osRelease).toBe(hostPlatformOs() === "windows" ? hostOsRelease() : 11);
  expect(mac.identity?.osRelease).toBe(hostPlatformOs() === "macos" ? hostOsRelease() : 15);
  const launcher = new Launcher({ store: new ProfileStore(":memory:"), binaryPath: "", hostPlatform: "linux", hostArch: "x64" });
  const release = (identity: typeof made.identity, dir?: string, profile = made) => launcher
    .buildArgs({ ...profile, identity }, 9444, "/data/profile", [], undefined, false, false, undefined, false, undefined, false, dir ? { os: profile === mac ? "macos" : "windows", dir } : undefined)
    .filter((arg) => arg.startsWith("--fingerprint-os-release="));
  // A Mac profile from before keeps the release of its seed.
  expect(release({ mediaCatalogue: 2 }, "/fonts", mac)).toEqual([]);
  expect(release({ osRelease: 15 }, "/fonts", mac)).toEqual(["--fingerprint-os-release=15"]);
  expect(release({ mediaCatalogue: 2 }, "/fonts")).toEqual(["--fingerprint-os-release=11"]);
  expect(release({ osRelease: 10 }, "/fonts")).toEqual(["--fingerprint-os-release=10"]);
  expect(release({ mediaCatalogue: 2 })).toEqual([]);
});

test("a GPU catalogue travels in Cloud schema V6, and a profile without it keeps V5", () => {
  const made = buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: "windows" }, () => false, undefined, "");
  const payload = encodePortableProfile({ ...made, identity: { ...made.identity, osRelease: 11 } });
  expect(payload.schemaVersion).toBe(6);
  expect(decodePortableProfile(payload).profile.identity).toEqual({ ...made.identity, gpuCatalogue: 2, osRelease: 11 });
  const old = encodePortableProfile({ ...made, identity: { mediaCatalogue: 2 } });
  expect(old.schemaVersion).toBe(5);
  expect(old.profile).toMatchObject({ identity: { mediaCatalogue: 2 } });
  for (const invalid of [
    { ...payload, schemaVersion: 5 },
    { ...old, schemaVersion: 6 },
    { ...payload, profile: { ...payload.profile, identity: { gpuCatalogue: 0 } } },
    { ...payload, profile: { ...payload.profile, identity: { gpuCatalogue: 2.5 } } },
    { ...payload, profile: { ...payload.profile, identity: { gpuCatalogue: "2" } } },
    { ...payload, profile: { ...payload.profile, identity: { gpuCatalogue: 2, osRelease: "11" } } },
  ]) {
    expect(() => decodePortableProfile(invalid as any)).toThrow("unsupported portable profile payload");
  }
});
