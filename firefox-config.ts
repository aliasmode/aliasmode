// @ts-expect-error Bun embeds this package data in compiled sidecars.
import fingerprintNetworkDefinitionPath from "./node_modules/fingerprint-generator/data_files/fingerprint-network-definition.zip" with { type: "file" };
// @ts-expect-error Bun embeds this package data in compiled sidecars.
import inputNetworkDefinitionPath from "./node_modules/header-generator/data_files/input-network-definition.zip" with { type: "file" };
// @ts-expect-error Bun embeds this package data in compiled sidecars.
import headerNetworkDefinitionPath from "./node_modules/header-generator/data_files/header-network-definition.zip" with { type: "file" };
// @ts-expect-error Bun embeds this package data in compiled sidecars.
import webglDataPath from "./node_modules/camoufox-js/dist/data-files/webgl_data.db" with { type: "file" };
import { Database } from "bun:sqlite";
import { isIP } from "node:net";
import { availableParallelism } from "node:os";
import type { ChromiumRuntime, FirefoxProfileConfig, JsonValue, Profile, ProfileEngine } from "./types.ts";
import fonts from "camoufox-js/dist/mappings/fonts.config.js";
import { deterministicSeed, hostOsRelease, launchWindow, platformFromUA, profileClockOffset, seedFraction } from "./fingerprint.ts";
import { canonicalTimezone, localeForTimezone, normalizeProfileLocale } from "./profile-locale.ts";
import { isSoftwareRenderer } from "./software-host.ts";
import { firefoxMediaDevices, firefoxSpeechdGrid, firefoxVoices, type PersonaOs } from "./firefox-media.ts";
import type { ProfileGeolocation } from "./geoip.ts";

const generatorAssetInputs = [
  ["fingerprint-network-definition.zip", fingerprintNetworkDefinitionPath],
  ["input-network-definition.zip", inputNetworkDefinitionPath],
  ["header-network-definition.zip", headerNetworkDefinitionPath],
] as const;
const generatorAssets = Object.fromEntries(await Promise.all(generatorAssetInputs.map(async ([name, source]) => {
  return [name, Buffer.from(await Bun.file(source).arrayBuffer())] as const;
})));
(globalThis as typeof globalThis & { __aliasmodeGeneratorAssets?: Record<string, Buffer> }).__aliasmodeGeneratorAssets = generatorAssets;
const { fromBrowserforge, generateFingerprint } = await import("camoufox-js/dist/fingerprints.js");

interface GraphicsIdentity {
  weight: number;
  keys: Record<string, JsonValue>;
}

export type MacGraphicsVendor = "intel" | "amd";
const INTEL_MAC_VENDORS: Record<MacGraphicsVendor, string> = { intel: "Intel Inc.", amd: "ATI Technologies Inc." };
/**
 * Logical processors of Intel Macs per card class: Intel graphics only (MacBook Air, 13-inch
 * MacBook Pro, Mac mini) or an AMD card (15- and 16-inch MacBook Pro, 27-inch iMac).
 */
const INTEL_MAC_THREADS: Record<MacGraphicsVendor, number[]> = { intel: [4, 8], amd: [8, 12, 16] };

/**
 * Logical processors of computers per graphics class that stock Firefox reports. Its
 * SanitizeRenderer.cpp names a range of cards by one model: "GeForce GTX 980" is every GeForce from
 * the 900 series to today's RTX cards, "Radeon R9 200 Series" every newer Radeon, "Intel(R) HD
 * Graphics 400" Intel's UHD and numbered HD graphics since 2015, "Intel(R) HD Graphics" Iris Xe and
 * HD 2000 to 4600, "Radeon HD 3200 Graphics" Radeon graphics without a model number on Linux (most
 * Ryzen laptops), "GeForce 8800 GTX" with Direct3D 11 the RTX and T cards of workstations and the
 * small MX ones. The other older classes come with the processors of their years.
 */
const GRAPHICS_THREADS: Array<[RegExp, number[]]> = [
  [/GeForce GTX 980|Radeon R9 200|HD Graphics 400|Arc\(TM\)/, [4, 6, 8, 12, 16, 20, 24, 32]],
  [/Intel\(R\) HD Graphics/, [4, 8, 12, 16, 20]],
  [/Radeon HD 3200/, [4, 6, 8, 12, 16]],
  [/GeForce GTX 480|Radeon HD 5850/, [2, 4, 8, 12]],
  [/GeForce 8800 GTX Direct3D11 vs_5/, [4, 8, 12, 16, 20]],
  [/GeForce 8800 GTX|Intel 945GM/, [2, 4]],
];

/**
 * Keep the processor count to one a computer with the profile's graphics card has. A macOS profile
 * on an Intel Mac reports a count of its card's class of Mac; one with Apple graphics keeps its own.
 */
function fitThreads(config: Record<string, JsonValue>, os: PersonaOs, intelMac: boolean, fraction: (key: string) => number): void {
  if (!storesGraphics(config)) return;
  const threads = os === "macos"
    ? intelMac ? INTEL_MAC_THREADS[config["webGl:vendor"] === INTEL_MAC_VENDORS.amd ? "amd" : "intel"] : undefined
    : GRAPHICS_THREADS.find(([pattern]) => pattern.test(String(config["webGl:renderer"])))?.[1];
  if (threads && !threads.includes(Number(config["navigator.hardwareConcurrency"]))) {
    config["navigator.hardwareConcurrency"] = threads[Math.floor(fraction(os === "macos" ? "intelMac:threads" : "threads") * threads.length)]!;
  }
}

/** The end of every graphics card's name in Firefox (SanitizeRenderer.cpp). */
const SIMILAR = ", or similar";

const RADEON_OLD = "Radeon HD 3200 Graphics", RADEON = "Radeon R9 200 Series";
const NVIDIA_OTHER = "NVIDIA GeForce 8800 GTX", NVIDIA_400 = "NVIDIA GeForce GTX 480", NVIDIA_900 = "NVIDIA GeForce GTX 980";
const INTEL_NUMBERED = "Intel(R) HD Graphics 400", INTEL_ARC = "Intel(R) Arc(TM) A750 Graphics";

/** Card names that stand for others in the data set, which has no row of theirs: the values of both are the same. */
const NO_ROW: Record<string, string> = { [NVIDIA_OTHER]: NVIDIA_900, "Radeon HD 5850": RADEON, [INTEL_ARC]: INTEL_NUMBERED };

/**
 * The name Firefox shows for a Windows graphics card, from the name of the adapter: one of a few
 * classes (ChooseDeviceReplacement in SanitizeRenderer.cpp). Undefined for a card it has no class for here.
 */
export function firefoxCardName(adapter: string): string | undefined {
  if (/Radeon|Vega/.test(adapter)) {
    // Firefox 154 and newer sees the card's device id behind the name and takes its digits for the
    // model when the name has none: "AMD Radeon(TM) Graphics", in most Ryzen laptops, is no old card.
    const model = /Radeon.*?(?:(R[579X]|HD) )?([0-9]{3,})/.exec(adapter);
    return model?.[1] !== "HD" ? RADEON : Number(model[2]) >= 5000 ? "Radeon HD 5850" : RADEON_OLD;
  }
  if (adapter.startsWith("NVIDIA")) {
    const geForce = Number(/GeForce.*?([0-9]{3,})/.exec(adapter)?.[1]);
    if (geForce) return geForce >= 8000 || geForce < 400 ? NVIDIA_OTHER : geForce >= 900 ? NVIDIA_900 : NVIDIA_400;
    const quadro = /Quadro.*?([KMPVT]?)[0-9]{3,}/.exec(adapter);
    if (quadro) return adapter.includes("RTX") || /[MPVT]/.test(quadro[1]!) ? NVIDIA_900 : quadro[1] ? NVIDIA_400 : NVIDIA_OTHER;
    return /TITAN [XVR]/.test(adapter) ? NVIDIA_900 : NVIDIA_OTHER;
  }
  if (adapter.includes("Intel(R) Arc(TM)")) return INTEL_ARC;
  const intel = /Intel.*Graphics(?: P?([0-9]{3,}))?/.exec(adapter);
  if (!intel) return undefined;
  const number = Number(intel[1] ?? 1000);
  return number >= 1000 && number < 5000 ? "Intel(R) HD Graphics" : INTEL_NUMBERED;
}

/** Graphics keys with the card's name replaced where they show it: the renderer and both parameter lists. */
function renamedCard<T>(keys: T, from: string, to: string): T {
  return JSON.parse(JSON.stringify(keys).replaceAll(from, to)) as T;
}

/**
 * Real graphics identities per system from the engine's data set, weighted by how
 * common they are. Each has the vendor, the renderer and the matching WebGL limits.
 * Software renderers are left out: they are no device identity. So are names without
 * ", or similar", recorded with an old or changed Firefox. On macOS only Apple's:
 * stock Firefox names every Apple Silicon GPU "Apple M1, or similar" (SanitizeRenderer.cpp),
 * and the set's Intel, AMD and Direct3D rows are no current Mac. Its 8192 texture limits are
 * the ones stock Firefox reports and enforces on every Mac (GLContext.cpp, bug 1544446).
 * An Intel Mac shows its own Intel or AMD card instead (intelMac). The set was recorded before
 * Firefox 154, which gives most Windows cards of the old Radeon class another one (firefoxCardName).
 */
const graphicsIdentities = await (async (): Promise<Record<PersonaOs | "intelMac", GraphicsIdentity[]>> => {
  const database = Database.deserialize(new Uint8Array(await Bun.file(webglDataPath).arrayBuffer()));
  const rows = database
    .prepare("SELECT renderer, data, win, mac, lin FROM webgl_fingerprints ORDER BY vendor, renderer, data")
    .all() as Array<{ renderer: string; data: string; win: number; mac: number; lin: number }>;
  database.close();
  const forSystem = (column: "win" | "mac" | "lin", accept = (_keys: Record<string, JsonValue>) => true) => rows.flatMap((row) => {
    const { webGl2Enabled, ...keys } = JSON.parse(row.data) as Record<string, JsonValue>;
    return row[column] > 0 && webGl2Enabled === true && row.renderer.endsWith(SIMILAR) && !isSoftwareRenderer(row.renderer) && accept(keys)
      ? [{ weight: row[column], keys }]
      : [];
  });
  return {
    windows: renamedCard(forSystem("win"), RADEON_OLD, RADEON),
    macos: forSystem("mac", isAppleGraphics),
    linux: forSystem("lin"),
    intelMac: forSystem("mac", (keys) => isIntelMacGraphics(keys)),
  };
})();

const GPU_VENDOR_CARDS: Record<string, RegExp> = {
  nvidia: /NVIDIA|GeForce/, intel: /Intel/, amd: /\bAMD\b|\bATI\b|Radeon/, apple: /^Apple/, qualcomm: /Qualcomm|Adreno/,
};

/**
 * Choose the graphics identity of a profile. The same seed always gives the same one. With
 * `gpuVendor`, this computer's GPU vendor, only cards of that vendor (GPU-family rule), when the
 * system has any: pages draw on this computer's GPU. With `gpuName`, the name of its adapter in
 * Windows, a Windows profile has the class of that very card, as stock Firefox shows it here:
 * checkers compare the name with what the card draws.
 */
export function graphicsIdentity(platformOs: PersonaOs, seed: number, gpuVendor?: string, gpuName?: string): Record<string, JsonValue> {
  const pattern = gpuVendor ? GPU_VENDOR_CARDS[gpuVendor] : undefined;
  const family = pattern
    ? graphicsIdentities[platformOs].filter((option) => pattern.test(`${option.keys["webGl:vendor"]} ${option.keys["webGl:renderer"]}`))
    : [];
  const own = platformOs === "windows" && gpuName ? firefoxCardName(gpuName) : undefined;
  if (own) {
    const listed = NO_ROW[own] ?? own;
    const row = family.find((option) => String(option.keys["webGl:renderer"]).includes(`, ${listed} Direct3D11 vs_5_0 `));
    if (row) return renamedCard(row.keys, listed, own);
  }
  return pickGraphics(family.length ? family : graphicsIdentities[platformOs], seed);
}

/** The card of a macOS profile on an Intel Mac: one of that Mac's GPU vendor when it is known. */
function intelMacGraphicsIdentity(seed: number, vendor?: MacGraphicsVendor): Record<string, JsonValue> {
  const options = graphicsIdentities.intelMac.filter((option) => isIntelMacGraphics(option.keys, vendor));
  return pickGraphics(options.length ? options : graphicsIdentities.intelMac, seed);
}

function pickGraphics(options: GraphicsIdentity[], seed: number): Record<string, JsonValue> {
  const total = options.reduce((sum, option) => sum + option.weight, 0);
  let remaining = seedFraction(seed) * total;
  for (const option of options) {
    remaining -= option.weight;
    if (remaining < 0) return structuredClone(option.keys);
  }
  return structuredClone(options.at(-1)!.keys);
}

/** Extensions no release Firefox shows: drafts, and one for phones. */
const NEVER_SHOWN_EXTENSIONS = new Set(["WEBGL_multi_draw", "WEBGL_clip_cull_distance", "WEBGL_compressed_texture_etc1"]);
const MAX_UNIFORM_BLOCK_SIZE = "35376";

/**
 * Bring a stored graphics identity to what stock Firefox 159 shows on that card. The data set was
 * recorded with Firefox 146 and older, and stored profiles keep its values. Since then Firefox:
 * - shows EXT_depth_clamp, EXT_polygon_offset_clamp, EXT_clip_control and EXT_texture_mirror_clamp_to_edge
 *   with Direct3D 11 and with the OpenGL drivers of Linux. OpenGL 4.1 of macOS has only the first.
 * - shows EXT_texture_norm16 on WebGL2.
 * - makes WebGL1 on the same OpenGL profile as WebGL2, so both show the same line and point sizes.
 * - caps the uniform block size at 64 KiB.
 * - ends every card's name in ", or similar" (SanitizeRenderer.cpp).
 * - names a Radeon without a model number "Radeon R9 200 Series" on Windows (firefoxCardName).
 * The same rules as in the engine's own launcher (aliasmode-firefox typescript/src/webgl.ts).
 */
function currentWebGl(config: Record<string, JsonValue>, os: PersonaOs): void {
  const renderer = config["webGl:renderer"];
  if (typeof renderer === "string" && renderer && !renderer.endsWith(SIMILAR)) {
    config["webGl:renderer"] = renderer.replace(/\/PCIe?\/SSE2$/, "") + SIMILAR;
  }
  if (os === "windows") {
    for (const key of ["webGl:renderer", "webGl:parameters", "webGl2:parameters"]) {
      if (config[key] !== undefined) config[key] = renamedCard(config[key]!, RADEON_OLD, RADEON);
    }
  }
  const added = os === "macos" ? [] : ["EXT_depth_clamp", "EXT_polygon_offset_clamp", "EXT_clip_control", "EXT_texture_mirror_clamp_to_edge"];
  for (const [context, own] of [["webGl", []], ["webGl2", ["EXT_texture_norm16"]]] as const) {
    const list = config[`${context}:supportedExtensions`];
    if (!isStrings(list)) continue;
    const shown = new Set([...list.filter((name) => !NEVER_SHOWN_EXTENSIONS.has(name)), ...added, ...own]);
    // Firefox lists them by name, ignoring case.
    config[`${context}:supportedExtensions`] = [...shown].sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : 1);
  }
  const one = config["webGl:parameters"], two = config["webGl2:parameters"];
  if (!isRecord(one) || !isRecord(two)) return;
  const second = { ...two } as Record<string, JsonValue>;
  if (Number(second[MAX_UNIFORM_BLOCK_SIZE]) > 65536) second[MAX_UNIFORM_BLOCK_SIZE] = 65536;
  const first = { ...one } as Record<string, JsonValue>;
  for (const [name, value] of Object.entries(second)) {
    if (first[name] != null && value != null && typeof value !== "string") first[name] = value;
  }
  config["webGl:parameters"] = first;
  config["webGl2:parameters"] = second;
}

function isAppleGraphics(config: Record<string, JsonValue>): boolean {
  return config["webGl:vendor"] === "Apple" && String(config["webGl:renderer"]).startsWith("Apple");
}

const storesGraphics = (config: Record<string, JsonValue>) => config["webGl:vendor"] !== undefined || config["webGl:renderer"] !== undefined;

/**
 * The card for a macOS profile saved with another kind (a Windows Direct3D one, say): Apple's,
 * and on an Intel Mac an Intel or AMD one of that Mac's vendor, because pages draw on the real GPU.
 */
function replacedGraphics(
  profile: Profile, config: Record<string, JsonValue>, intelMac?: { vendor?: MacGraphicsVendor },
): Record<string, JsonValue> | undefined {
  if (!storesGraphics(config) || firefoxPersonaOs(profile, config) !== "macos") return undefined;
  if (intelMac) {
    return isIntelMacGraphics(config, intelMac.vendor) ? undefined : intelMacGraphicsIdentity(profile.fingerprintSeed, intelMac.vendor);
  }
  return isAppleGraphics(config) ? undefined : graphicsIdentity("macos", profile.fingerprintSeed);
}

/** The graphics card a launch of this profile shows, when the profile stores one (firefoxLaunchConfig). */
export function firefoxGraphicsRenderer(profile: Profile, intelMac?: { vendor?: MacGraphicsVendor }): JsonValue | undefined {
  const config = profile.firefox?.config ?? {};
  const renderer = (replacedGraphics(profile, config, intelMac) ?? config)["webGl:renderer"];
  return renderer !== undefined && firefoxPersonaOs(profile, config) === "windows" ? renamedCard(renderer, RADEON_OLD, RADEON) : renderer;
}

function isIntelMacGraphics(config: Record<string, JsonValue>, vendor?: MacGraphicsVendor): boolean {
  const vendors = vendor ? [INTEL_MAC_VENDORS[vendor]] : Object.values(INTEL_MAC_VENDORS);
  return vendors.includes(String(config["webGl:vendor"]));
}

/**
 * The GPU vendor of an Intel Mac, from `system_profiler SPDisplaysDataType -json`. A Mac with
 * both draws WebGL on its integrated Intel GPU unless a page asks for high performance.
 */
export function intelMacGraphicsVendor(report: string): MacGraphicsVendor | undefined {
  let cards: unknown;
  try {
    cards = (JSON.parse(report) as { SPDisplaysDataType?: unknown }).SPDisplaysDataType;
  } catch {
    return undefined;
  }
  if (!Array.isArray(cards)) return undefined;
  const names = cards.map((card) => ["spdisplays_vendor", "sppci_vendor", "sppci_model", "_name"]
    .map((key) => String(card?.[key] ?? "")).join(" ").toLowerCase());
  if (names.some((name) => name.includes("intel"))) return "intel";
  if (names.some((name) => /amd|radeon|vendor_ati|\bati\b/.test(name))) return "amd";
  return undefined;
}

export const FIREFOX_RUNTIME_VERSION = "159.0-beta.43";
const FIREFOX_UA_MAJOR_VERSION = "159";

/**
 * Generate an OS-matched identity once, for durable profile storage. With a seed the
 * identity also has its own graphics card, so the profile shows the same hardware on
 * every computer instead of the graphics card of the computer that opens it. The card is
 * of `gpuVendor`, this computer's GPU vendor, where the system has one, and of the class of
 * `gpuName`, its adapter in Windows (graphicsIdentity).
 */
export function createFirefoxProfileConfig(
  screenWidth: number,
  screenHeight: number,
  platformOs: PersonaOs = "windows",
  seed?: number,
  gpuVendor?: string,
  gpuName?: string,
): FirefoxProfileConfig {
  // The chosen size is the screen. The profile's own window opens on it (launchWindow).
  const window = launchWindow({ fingerprintSeed: seed ?? 0, screenWidth, screenHeight }, platformOs);
  const windowSize: [number, number] = [window.width, window.height];
  const options = { browsers: ["firefox" as const], operatingSystems: [platformOs] };
  let fingerprint;
  try {
    fingerprint = generateFingerprint(windowSize, {
      ...options,
      screen: { minWidth: screenWidth, maxWidth: screenWidth, minHeight: screenHeight, maxHeight: screenHeight },
    });
  } catch {
    // No Firefox sample has this screen size. The size is set below instead.
    fingerprint = generateFingerprint(windowSize, options);
  }
  const config = fromBrowserforge(fingerprint, FIREFOX_UA_MAJOR_VERSION);
  // The generator can also drop a screen it cannot match: the chosen size is the screen.
  config["screen.width"] = screenWidth;
  config["screen.height"] = screenHeight;
  fitDesktopPersona(config, platformOs);
  setFirefoxWindow(config, seed ?? 0, platformOs);
  if (typeof config.timezone !== "string" || !config.timezone.trim()) {
    config.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
  if (seed !== undefined) {
    Object.assign(config, graphicsIdentity(platformOs, seed, gpuVendor, gpuName));
    // The same count a launch would pick for this card (firefoxLaunchConfig).
    fitThreads(config, platformOs, false, (key) => seedFraction(deterministicSeed(`${seed}:${key}`)));
  }
  return normalizeFirefoxProfileConfig({
    version: 1,
    runtimeVersion: FIREFOX_RUNTIME_VERSION,
    config,
  });
}

/** navigator.oscpu of stock Firefox on each system. */
const OSCPU: Record<PersonaOs, string> = {
  windows: "Windows NT 10.0; Win64; x64", macos: "Intel Mac OS X 10.15", linux: "Linux x86_64",
};

/** The usable area's top and the height it leaves out, per system (see fitDesktopPersona). */
const BASELINE_AVAIL: Record<PersonaOs, { top: number; less: number }> = {
  windows: { top: 0, less: 48 }, macos: { top: 25, less: 76 }, linux: { top: 0, less: 0 },
};

/**
 * The usable screen area stock Firefox 156 reports with its default baseline fingerprinting
 * protection (ScreenAvailToResolution, nsRFPService::GetSpoofedScreenAvailSize): the full width
 * from 0, and the height less 48 on Windows, less 76 from top 25 on macOS, and all of it on Linux.
 * The generator's own values put the area beside its screen on most Windows samples (availLeft
 * 1920 with screen.left 0). Touch points are 0, a desktop without a touch screen; the baseline
 * shows only 0, 1 or 5 (MaxTouchPointsCollapse), and the generator gave some 1 or 2 without
 * touch events.
 */
function fitDesktopPersona(config: Record<string, JsonValue>, os: PersonaOs): void {
  const width = config["screen.width"];
  const height = config["screen.height"];
  if (typeof width === "number" && typeof height === "number") {
    const { top, less } = BASELINE_AVAIL[os];
    Object.assign(config, {
      "screen.availLeft": 0, "screen.availTop": top, "screen.availWidth": width, "screen.availHeight": Math.max(1, height - less),
    });
  }
  config["navigator.maxTouchPoints"] = 0;
}

/**
 * Give the config the profile's own window (launchWindow) with the same frame around the page. The
 * engine sizes and places the real first window from these values. On a display smaller than the
 * profile's screen the window fits `display`, that display's available area.
 */
function setFirefoxWindow(config: Record<string, JsonValue>, seed: number, os: PersonaOs, display?: { width: number; height: number }): void {
  const screenWidth = config["screen.width"];
  const screenHeight = config["screen.height"];
  if (typeof screenWidth !== "number" || typeof screenHeight !== "number") return;
  const window = launchWindow({ fingerprintSeed: seed, screenWidth, screenHeight }, os, display);
  for (const [axis, outer] of [["Width", window.width], ["Height", window.height]] as const) {
    const frame = Number(config[`window.outer${axis}`]) - Number(config[`window.inner${axis}`]);
    if (frame >= 0) config[`window.inner${axis}`] = Math.max(1, outer - frame);
    else delete config[`window.inner${axis}`];
    config[`window.outer${axis}`] = outer;
  }
  config["window.screenX"] = window.left;
  config["window.screenY"] = window.top;
}

/**
 * Keys the 156 engine ignores (canvas:seed, fonts:spacing_seed) or that are a tell:
 * navigator.globalPrivacyControl is true without the Sec-GPC header stock Firefox sends with it, and
 * audio:seed adds noise to audio that stock Firefox renders the same on every computer and OS, so it
 * changed signals that must stay exact (a constant 0.5 signal, silence) and gave sums no stock
 * Firefox gives. aliasmode:textSeed changes glyph widths no stock Firefox has, so text must measure
 * as in stock; the engine reads the key only if present.
 */
const DROPPED_LAUNCH_KEYS = [
  "canvas:seed", "fonts:spacing_seed", "navigator.globalPrivacyControl", "audio:seed", "aliasmode:textSeed",
];

/** The persona OS of a computer: its Node platform name. */
export function hostPersonaOs(platform: string): PersonaOs {
  return platform === "win32" ? "windows" : platform === "darwin" ? "macos" : "linux";
}

/**
 * The config one launch sends to the engine. Seeds, voices, media devices, the window label and
 * the window are derived here and never stored, so saved Local and Cloud profiles keep their
 * exact shape. A value the profile stores itself is kept, unless no real desktop of its system
 * shows it (fitDesktopPersona, a macOS card that is not Apple's). The window always comes from the
 * profile's seed (setFirefoxWindow): older versions stored one size for all profiles. On a display
 * smaller than the profile's screen it fits `hostAvail`, the display's available area, and the screen
 * keeps its size: a window smaller than its screen is normal. On a computer that draws in software
 * (`softwareHost`, software-host.ts) the profile shows that computer's software renderer and draws
 * without noise, as stock Firefox there does; its text bucket comes with the launch (real-variation.ts).
 */
export function firefoxLaunchConfig(
  profile: Profile, windowLabel?: { text: string; badge?: string }, fontsDir?: string, webRtcIp?: string, intelMac?: { vendor?: MacGraphicsVendor },
  hostAvail?: { width: number; height: number }, hostCores = availableParallelism(), geolocation?: ProfileGeolocation,
  closedLoopbackPorts?: string, hostOs: PersonaOs = hostPersonaOs(process.platform), softwareHost = false,
): Record<string, JsonValue> {
  const config = { ...profile.firefox!.config };
  // Keep the launched timezone authoritative with profile.timezone even if an update wrote
  // profiles.timezone without calling syncFirefoxTimezone (e.g. store.setTimezone / Cloud restore).
  if (profile.timezone) config.timezone = canonicalTimezone(profile.timezone);
  else if (typeof config.timezone === "string" && config.timezone.trim()) config.timezone = canonicalTimezone(config.timezone);
  for (const key of DROPPED_LAUNCH_KEYS) delete config[key];
  // The engine gives a locale the language list of Firefox's own build of it: "de, en-US, en". Profiles
  // store the pair "de-DE, de", which no build has; a longer list is the user's.
  const locale = firefoxStartupLocale(profile);
  if (config["locale:all"] === [...new Set([locale, new Intl.Locale(locale).language])].join(", ")) delete config["locale:all"];
  // The loopback ports this launch's pages must find closed (ports.ts closedLoopbackPorts). An engine
  // without the key ignores it; it is a launch value of this run and never stored.
  if (closedLoopbackPorts) config["aliasmode:closedLoopbackPorts"] = closedLoopbackPorts;
  else delete config["aliasmode:closedLoopbackPorts"];
  // The font pack of the profile's OS, when it is not this computer's OS (firefox-fonts.ts).
  if (fontsDir) config["aliasmode:fontsDir"] = fontsDir;
  else delete config["aliasmode:fontsDir"];
  const seed = (key: string) => deterministicSeed(`${profile.fingerprintSeed}:${key}`);
  // Without these, profiles on one computer read back the same canvas and WebGL pixels.
  config["aliasmode:canvasSeed"] ??= seed("aliasmode:canvasSeed");
  const os = firefoxPersonaOs(profile, config);
  // Without it all profiles show the error of this computer's clock. An engine without the key ignores it.
  config["clock:offset"] = profileClockOffset(profile.fingerprintSeed, os);
  // A few generated configs have none, and the engine then gives pages this computer's.
  config["navigator.oscpu"] ??= OSCPU[os];
  const graphics = replacedGraphics(profile, config, intelMac);
  if (graphics) {
    for (const key of Object.keys(config)) if (/^webGl2?:/.test(key)) delete config[key];
    Object.assign(config, graphics);
  }
  currentWebGl(config, os);
  fitThreads(config, os, !!intelMac, (key) => seedFraction(seed(key)));
  // A count the user set wins, even one no real desktop of this card shows.
  if (profile.hardware) config["navigator.hardwareConcurrency"] = profile.hardware.cores;
  // Pages that run workers in parallel measure this computer's count, so more is a tell. Chromium 155 caps it the same way.
  if (Number(config["navigator.hardwareConcurrency"]) > hostCores) config["navigator.hardwareConcurrency"] = hostCores;
  // With the stock list every profile of one OS shows the same fonts.
  if (isStrings(config.fonts)) config.fonts = firefoxProfileFonts(os, config.fonts, (group) => seedFraction(seed(`fonts:${group}`)), !fontsDir, locale);
  // The voices of a stock Windows or macOS in the profile's language. Those installed on this computer
  // would be the same in all its profiles, and Russian in a US profile on a Russian Windows. A listed
  // voice that this computer has speaks through it. The voices of every Linux are speech-dispatcher's,
  // so a Linux computer shows its own and another one the grid measured on Ubuntu.
  if (config.voices === undefined && config["voices:speechd"] === undefined) {
    if (os !== "linux") {
      config.voices = firefoxVoices(os, locale, seed("voices"), os === hostOs ? hostOsRelease() : undefined);
      config["voices:blockIfNotDefined"] ??= true;
    } else if (os !== hostOs) config["voices:speechd"] = firefoxSpeechdGrid(seed("voices"));
  }
  // A page reads the rate and the channels of the sound device, so a 96 kHz or a surround set marks all
  // profiles of its computer. These are the usual ones, as in Chromium; the engine still plays on any device.
  config["AudioContext:sampleRate"] ??= 48000;
  config["AudioContext:maxChannelCount"] ??= 2;
  if (!Object.keys(config).some((key) => key.startsWith("mediaDevices:"))) {
    Object.assign(config, firefoxMediaDevices(os, seed("mediaDevices")));
  }
  // Windows' own text shortcuts and AltGr key code, where the engine would use this computer's.
  if (os === "windows" && hostOs !== "windows") config["input:windowsKeyboard"] ??= true;
  // The engine shows the label in the native window title, adding its own separator, and next to the
  // address bar, and the badge (the profile number) on the window's taskbar button, Dock or window
  // icon. An engine without the badge ignores the key.
  if (windowLabel) config["aliasmode:windowLabel"] = windowLabel.text;
  if (windowLabel?.badge) config["aliasmode:windowBadge"] = windowLabel.badge;
  // Behind a proxy the engine shows the proxy's exit IP as WebRTC's public address, as a browser
  // at that exit would, in place of no address. The current exit replaces any stored one.
  if (profile.proxy && webRtcIp) config[isIP(webRtcIp) === 6 ? "webrtc:ipv6" : "webrtc:ipv4"] = webRtcIp;
  // navigator.geolocation answers with a place near the proxy exit (profileGeolocation), never this computer's.
  if (geolocation) {
    config["geolocation:latitude"] = geolocation.latitude;
    config["geolocation:longitude"] = geolocation.longitude;
    config["geolocation:accuracy"] = geolocation.accuracy;
  }
  // Without a proxy, the computer's IPv6 address is the same for every profile on it.
  if (!profile.proxy) config["network:ipv4Only"] ??= true;
  fitDesktopPersona(config, os);
  setFirefoxWindow(config, profile.fingerprintSeed, os, hostAvail);
  // A page of a macOS persona on another system reads every position lower by the menu bar, which the
  // engine adds (its zz-window-menu-bar.patch), so the real window stands that much higher.
  if (os === "macos" && hostOs !== "macos") config["window.screenY"] = Number(config["window.screenY"]) - BASELINE_AVAIL.macos.top;
  // A window of Windows has an invisible border of 8 px at the left, the right and the bottom, and pages count it.
  // The engine adds it to what a page of a Windows persona reads on another system, and hides it from another
  // persona's page on Windows (its zzz-identity-window-frame.patch), so the real window is smaller or larger by it.
  const border = os === hostOs ? 0 : os === "windows" ? 8 : hostOs === "windows" ? -8 : 0;
  const frame = { "window.outerWidth": -2 * border, "window.outerHeight": -border, "window.screenX": border };
  for (const [key, change] of Object.entries(frame)) if (change && typeof config[key] === "number") config[key] += change;
  if (softwareHost) {
    for (const key of Object.keys(config)) if (/^webGl2?:/.test(key)) delete config[key];
    config["aliasmode:canvasSeed"] = 0;
  }
  return config;
}

/**
 * Give a Firefox profile another screen with the values that follow from it, as creation sets
 * them: the available area (fitDesktopPersona) and the profile's window on it (setFirefoxWindow).
 */
export function setFirefoxScreen(profile: Profile, width: number, height: number): void {
  if (!profile.firefox) throw new Error("Firefox profile is missing its saved configuration");
  const config: Record<string, JsonValue> = { ...profile.firefox.config, "screen.width": width, "screen.height": height };
  const os = firefoxPersonaOs(profile, config);
  fitDesktopPersona(config, os);
  setFirefoxWindow(config, profile.fingerprintSeed, os);
  profile.firefox = { ...profile.firefox, config };
  profile.screenWidth = width;
  profile.screenHeight = height;
}

const OS_FONT_KEYS: Record<PersonaOs, "win" | "mac" | "lin"> = { windows: "win", macos: "mac", linux: "lin" };

/** Noto families for historic scripts; a name ending in "*" matches every name it starts. */
const HISTORIC_NOTO = [
  "Avestan", "Bhaiksuki", "Brahmi", "Carian", "Cauc*", "Cuneiform", "Cypriot", "Duployan", "Egypt*", "Elbasan",
  "Glagolitic", "Gothic", "Grantha", "Hatran", "Imp*", "Ins*", "Kaithi", "Kharoshthi", "Khojki", "Khudawadi",
  "Linear*", "Lycian", "Lydian", "Mahajani", "Manichaean", "Marchen", "Meroitic", "Modi", "Multani", "Nabataean",
  "Old*", "Palmyrene", "Phoenician", "Psa*", "Runic", "Sharada", "Siddham", "Takri", "Tirhuta", "Ugaritic",
].map((script) => `Noto Sans ${script}`);

/**
 * Groups of rarely used families of a Linux computer, each shown by `presence` of profiles. Windows and macOS have
 * none: every installation has all fonts of its system, and Pixelscan treats a missing one as a tell. The fonts real
 * Windows computers differ by (Microsoft Office, optional language features) are not in the Windows font pack.
 */
const LINUX_FONT_GROUPS: Array<{ id: string; presence: number; fonts: string[] }> = [
  { id: "noto-serif", presence: 0.7, fonts: ["Noto Serif *"] },
  { id: "tifinagh-variants", presence: 0.75, fonts: ["Noto Sans Tifinagh *"] },
  { id: "historic-scripts", presence: 0.7, fonts: HISTORIC_NOTO },
  { id: "minority-scripts", presence: 0.75, fonts: [
    "Adlam", "Bamum", "Bassa Vah", "Batak", "Buginese", "Buhid", "Chakma", "Cham", "Deseret", "Hanifi*", "Hanunoo",
    "Kayah Li", "Lepcha", "Limbu", "Lisu", "Mandaic", "Medefaidrin", "Meetei Mayek", "Mende Kikakui", "Miao", "Mro",
    "NKo", "Newa", "Ol Chiki", "Osage", "Osmanya", "Pahawh Hmong", "Pau Cin Hau", "Rejang", "Samaritan", "Saurashtra",
    "Shavian", "Sora*", "Soyombo", "Sundanese", "Syloti Nagri", "Tagalog", "Tagbanwa", "Tai Le", "Tai Tham", "Tai Viet",
    "Vai", "Wancho", "Warang Citi", "Yi", "Zanabazar Square",
  ].map((script) => `Noto Sans ${script}`) },
];

const isStrings = (value: JsonValue | undefined): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

/**
 * Families of a stock Windows 11 25H2 that the engine's stock list lacks (read in stock Firefox there). The
 * Windows font pack holds them. A family that a Windows computer does not have stays absent there. local()
 * needs the family of the face in the list too: "Franklin Gothic Medium" is a face of "Franklin Gothic".
 */
const WINDOWS_11_FONTS = [
  "Cascadia Code", "Cascadia Mono", "Franklin Gothic", "MingLiU_MSCS-ExtB", "細明體_MSCS-ExtB", "Nirmala Text", "Nirmala Text Semilight",
  "Sans Serif Collection", "Segoe UI Variable Text", "SimSun-ExtG",
];

/**
 * Families of a stock macOS that the engine's stock list lacks (read in stock Firefox on both kinds of Mac): some
 * newer ones, and the names that Apple's fonts for India and Urdu have in their own scripts. The macOS font pack
 * holds all but Kefa III, as macOS 26 calls Kefa, and Noto Sans Sunuwar, which came with macOS 27.
 */
const MACOS_FONTS = [
  "PingFang MO", "苹方-澳", "蘋方-澳", "Noto Sans Sunuwar", "Noto Sans MeeteiMayek", "Noto Sans NewTaiLue", "Noto Sans OldPersian", "Noto Sans PauCinHau", "Noto Sans WarangCiti", "华文宋体", "Kefa III",
  "نوٹو نستعلیق اردو", "ڈیمسکس", "گیزا پرو", "आईटीएफ़ देवनागरी", "आईटीएफ़ देवनागरी मराठी", "आयटीएफ देवनागरी", "आयटीएफ देवनागरी मराठी", "इनाईमाथी",
  "उड़िया एमएन", "उड़िया संग एमएन", "कन्नड़ एमएन", "कन्नड़ संगम एमएन", "कोहिनूर गुजराती", "कोहिनूर तेलुगु", "कोहिनूर बांग्ला", "गीज़ा प्रो",
  "गुजराती एचटी", "गुजराती संगम एमएन", "गुरुमुखी एमएन", "गुरुमुखी एमटी", "गुरुमुखी संगति एमएन", "ग्रंथ संगम एमएन", "तमिल एमएन", "तमिल संगम एमएन",
  "तेलुगु एमएन", "तेलुगु संगम एमएन", "दमिश्कश", "देवनागरी एमटी", "देवनागरी संगम एमएन", "नोटो नास्तालिक़ उर्दू", "नोटो संस कन्नड़",
  "नोटो संस कन्नड़ एक्स्ट्रा बोल्ड", "नोटो संस कन्नड़ एक्स्ट्रा लाइट", "नोटो संस कन्नड़ थिन", "नोटो संस कन्नड़ ब्लैक", "नोटो संस कन्नड़ मीडियम",
  "नोटो संस कन्नड़ लाइट", "नोटो संस कन्नड़ सेमी बोल्ड", "नोटो सैंस उडिया", "बांग्ला एमएन", "बांग्ला संगम एमएन", "मलयालम एमएन", "मलयालम संगम एमएन",
  "मुक्ता माही", "मुक्ता माही एक्स्ट्रा बोल्ड", "मुक्ता माही एक्स्ट्रा लाइट", "मुक्ता माही मीडियम", "मुक्ता माही लाइट", "मुक्ता माही सेमी बोल्ड",
  "श्री देवनागरी 714", "কোহিনূর বাংলা", "বাংলা এমএন", "বাংলা সংগ্রাম এমএন", "ਗੁਰਮੁਖੀ ਐਮਐੱਨ", "ਗੁਰਮੁਖੀ ਐਮਜੀ", "ਗੁਰਮੁਖੀ ਸੰਗਮ ਐਮਐੱਨ", "ਮੁਕਤਾ ਮਾਹੀ",
  "ਮੁਕਤਾ ਮਾਹੀ ਐਕਸਟ੍ਰਾਬੋਲਡ", "ਮੁਕਤਾ ਮਾਹੀ ਐਕਸਟ੍ਰਾਲਾਈਟ", "ਮੁਕਤਾ ਮਾਹੀ ਮੀਡੀਅਮ", "ਮੁਕਤਾ ਮਾਹੀ ਲਾਈਟ", "ਮੁਕਤਾ ਮਾਹੀ ਸੈਮੀਬੋਲਡ", "કોહિનૂર ગુજરાતી",
  "ગુજરાતી એમટી", "ગુજરાતી સંગમ એમએન", "ଓରିୟା ଏମ୍ଏନ୍", "ଓରିୟା ସଙ୍ଗମ ଏମ୍ଏନ୍", "ନୋଟୋ ସାନ୍ସ ଓରିୟା", "இணைமதி", "கிரந்த சங்கம் எம்என்", "தமிழ் எம்என்",
  "தமிழ் சங்கம் எம்என்", "కోహినూర్ తెలుగు", "తెలుగు ఎమ్ఎన్", "తెలుగు సంగం ఎమ్ఎన్", "ಕನ್ನಡ ಎಮ್ಎನ್", "ಕನ್ನಡ ಸಂಗಂ ಎಮ್ಎನ್", "ನೊಟೊ ಸ್ಯಾನ್ಸ್ ಕನ್ನಡ",
  "ನೊಟೊ ಸ್ಯಾನ್ಸ್ ಕನ್ನಡ ಎಕ್ಸ್‌ಟ್ರಾ ಲೈಟ್", "ನೊಟೊ ಸ್ಯಾನ್ಸ್ ಕನ್ನಡ ಎಕ್ಸ್‌ಟ್ರಾಬೋಲ್ಡ್", "ನೊಟೊ ಸ್ಯಾನ್ಸ್ ಕನ್ನಡ ಥಿನ್", "ನೊಟೊ ಸ್ಯಾನ್ಸ್ ಕನ್ನಡ ಬ್ಲ್ಯಾಕ್",
  "ನೊಟೊ ಸ್ಯಾನ್ಸ್ ಕನ್ನಡ ಮೀಡಿಯಮ್", "ನೊಟೊ ಸ್ಯಾನ್ಸ್ ಕನ್ನಡ ಲೈಟ್", "ನೊಟೊ ಸ್ಯಾನ್ಸ್ ಕನ್ನಡ ಸೆಮಿಬೋಲ್ಡ್", "മലയാളം എംഎൻ", "മലയാളം സംഗം എംഎൻ",
];

/**
 * Families in the font files of macOS that macOS gives to no page, by name or by local() (stock Firefox, macOS 15): the
 * system font, legacy STIX fonts, some fallback fonts. On another OS the font pack would show them.
 */
const MACOS_HIDDEN_FONTS = new Set([
  "Czcionka systemowa", "Font Sistem", "Font de sistem", "Font di sistema", "Font sustava", "Fonte do Sistema", "Järjestelmäfontti",
  "Noto Sans CanAborig", "Noto Sans Canadian Aboriginal", "Noto Serif Hmong Nyiakeng", "Phông chữ Hệ thống", "Police système", "Rendszerbetűtípus",
  "STIXGeneral", "STIXIntegralsD", "STIXIntegralsSm", "STIXIntegralsUp", "STIXIntegralsUpD", "STIXIntegralsUpSm", "STIXNonUnicode",
  "STIXSizeFiveSym", "STIXSizeFourSym", "STIXSizeOneSym", "STIXSizeThreeSym", "STIXSizeTwoSym", "STIXVariants", "Sistem Fontu", "Systeemlettertype",
  "System Font", "Systemschrift", "Systemskrift", "Systemtypsnitt", "Systémové písmo", "Tipo de letra del sistema", "Tipo de letra do sistema",
  "Tipus de lletra del sistema", "Γραμματοσειρά συστήματος", "Системний шрифт", "Системный шрифт", "גופן מערכת", "خط النظام", "आई॰टी॰एफ़॰ देवनागरी",
  "आई॰टी॰एफ़॰ देवनागरी मराठी", "देवनागरी एम॰टी॰", "देवनागरी संगम एम॰एन॰", "श्री देवनागरी ७१४", "แบบอักษรระบบ", "システムフォント", "ヒラギノ角ゴ 簡体中文",
  "ヒラギノ角ゴ 簡体中文 W3", "ヒラギノ角ゴ 簡体中文 W6", "系統字體", "系统字体", "시스템 서체",
]);

/**
 * Families of a stock install that the engine's stock list lacks, on that OS itself: those of Windows 11, the
 * styles of Sitka, which Windows 10 names as families of their own, and two of Segoe UI Variable, which Windows
 * Server 2025 has. The font pack's Sitka is Windows 11's, one variable font with the family Sitka Text, and a
 * listed font that never loads is a tell.
 */
const MISSING_STOCK_FONTS: Partial<Record<PersonaOs, string[]>> = {
  windows: [
    "Sitka Small", "Sitka Text", "Sitka Subheading", "Sitka Heading", "Sitka Display", "Sitka Banner",
    "Segoe UI Variable Display", "Segoe UI Variable Small", ...WINDOWS_11_FONTS,
  ],
  macos: MACOS_FONTS,
};

/**
 * Families that a profile of another OS than this computer's shows beside the stock list. Windows: what the
 * list lacks of the font pack, as on macOS. Linux: fontconfig's standard metric aliases answer Arial, Courier New and Times
 * New Roman with Arimo, Cousine and Tinos (measured in stock Firefox on Linux); on another OS they are that
 * computer's own, with the same metrics.
 */
const PACK_FONTS: Partial<Record<PersonaOs, string[]>> = { windows: WINDOWS_11_FONTS, macos: MACOS_FONTS, linux: ["Arial", "Courier New", "Times New Roman"] };

/**
 * Families of a Linux computer that the engine's stock list lacks. The engine shows a family only
 * when the font list names it, and the computer draws the generic families, the stock emoji list
 * (Noto Color Emoji first) and Arial, Courier New and Times New Roman (fontconfig's aliases) in
 * these. Without the names a page saw a `serif` that no font it could name draws, and emoji came
 * from Twemoji Mozilla. A family this computer does not have stays absent, as in stock Firefox.
 * The seven after those are the interface fonts of Ubuntu and GNOME desktops: `font: caption`, buttons and
 * `system-ui` read the desktop's font, and a listed one draws where a page names it. Chinese, Japanese
 * and Korean text draws in the others, which the distributions install.
 * The Linux font pack has none of them, so on another OS these names stay out.
 */
const OWN_OS_FONTS: Partial<Record<PersonaOs, string[]>> = {
  linux: ["Noto Color Emoji", "DejaVu Sans", "DejaVu Sans Mono", "DejaVu Serif", "Liberation Sans", "Liberation Mono", "Liberation Serif",
    "Noto Sans", "Noto Sans Mono", "Noto Serif", "Arial", "Courier New", "Times New Roman",
    "Ubuntu", "Ubuntu Mono", "Ubuntu Sans", "Ubuntu Sans Mono", "Cantarell", "Adwaita Sans", "Adwaita Mono",
    ...["JP", "KR", "SC", "TC", "HK"].flatMap((region) => [`Noto Sans CJK ${region}`, `Noto Sans Mono CJK ${region}`, `Noto Serif CJK ${region}`]),
    "Droid Sans Fallback",
    // These two carry Chinese names as well, and the engine looks up the simplified one for `local()`.
    "WenQuanYi Micro Hei", "WenQuanYi Micro Hei Mono", "文泉驛微米黑", "文泉驿微米黑", "文泉驛等寬微米黑", "文泉驿等宽微米黑",
    "WenQuanYi Zen Hei", "WenQuanYi Zen Hei Mono", "WenQuanYi Zen Hei Sharp", "文泉驛正黑", "文泉驿正黑", "文泉驛等寬正黑", "文泉驿等宽正黑", "文泉驛點陣正黑", "文泉驿点阵正黑"],
};

/**
 * The fonts that Windows installs together with a language, by their names in English and in that language.
 * Nearly every Chinese Windows has SimHei, so a Chinese profile without it stands out. The engine gives the
 * same fonts to Chromium profiles (its patch 0270).
 */
const WINDOWS_LANGUAGE_FONTS: Array<[languages: string, fonts: string]> = [
  ["zh-Hans", "DengXian,DengXian Light,等线,等线 Light,FangSong,仿宋,KaiTi,楷体,SimHei,黑体"],
  ["zh-Hant", "DFKai-SB,標楷體,MingLiU,細明體,MingLiU_HKSCS,細明體_HKSCS,PMingLiU,新細明體"],
  ["ja", "BIZ UDGothic,BIZ UDゴシック,BIZ UDMincho,BIZ UD明朝,BIZ UDMincho Medium,BIZ UD明朝 Medium,BIZ UDPGothic,BIZ UDPゴシック,BIZ UDPMincho,BIZ UDP明朝,BIZ UDPMincho Medium,BIZ UDP明朝 Medium,"
    + "Meiryo,メイリオ,Meiryo UI,MS Mincho,ＭＳ 明朝,MS PMincho,ＭＳ Ｐ明朝,Yu Mincho,游明朝,Yu Mincho Demibold,游明朝 Demibold,Yu Mincho Light,游明朝 Light,"
    + ["N-B", "N-R", "NK-B", "NK-R", "NP-B", "NP-R"].flatMap((style) => [`UD Digi Kyokasho ${style}`, `UD デジタル 教科書体 ${style}`]).join()],
  ["ko", "Batang,바탕,BatangChe,바탕체,Dotum,돋움,DotumChe,돋움체,Gulim,굴림,GulimChe,굴림체,Gungsuh,궁서,GungsuhChe,궁서체"],
  ["th", "Angsana New,AngsanaUPC,Browallia New,BrowalliaUPC,Cordia New,CordiaUPC,DilleniaUPC,EucrosiaUPC,FreesiaUPC,IrisUPC,JasmineUPC,KodchiangUPC,Leelawadee,LilyUPC"],
  ["he iw", "Aharoni,David,FrankRuehl,Gisha,Levenim MT,Miriam,Miriam Fixed,Narkisim,Rod"],
  ["ar ckb fa ku prs ps sd ug ur", "Aldhabi,Andalus,Arabic Typesetting,Microsoft Uighur,Sakkal Majalla,Simplified Arabic,Simplified Arabic Fixed,Traditional Arabic,Urdu Typesetting"],
  ["as bn gu hi kn kok ml mr ne or pa sa si ta te",
    "Aparajita,Gautami,Iskoola Pota,Kalinga,Kartika,Kokila,Latha,Mangal,Raavi,Sanskrit Text,Shonar Bangla,Shruti,Tunga,Utsaah,Vani,Vijaya,Vrinda"],
  ["am chr iu km lo syr ti", "DaunPenh,DokChampa,Estrangelo Edessa,Euphemia,Khmer UI,Lao UI,MoolBoran,Nyala,Plantagenet Cherokee"],
];

function windowsLanguageFonts(locale: string): string[] {
  const [language, ...parts] = locale.split("-");
  const key = language !== "zh" ? language! : parts.some((part) => /^(TW|HK|MO|Hant)$/.test(part)) ? "zh-Hant" : "zh-Hans";
  return WINDOWS_LANGUAGE_FONTS.find(([languages]) => languages.split(" ").includes(key))?.[1].split(",") ?? [];
}

/**
 * The fonts one launch shows: a stored list that is the stock list of the profile's OS, with the
 * stock families that list lacks (MISSING_STOCK_FONTS on that OS itself, PACK_FONTS on another one),
 * less the groups a Linux profile does not draw and the fonts macOS keeps to itself. A family that
 * this computer does not have stays absent. A list the user changed is shown as stored.
 */
function firefoxProfileFonts(os: PersonaOs, stored: string[], fraction: (group: string) => number, ownOs: boolean, locale: string): string[] {
  const stock = fonts[OS_FONT_KEYS[os]] as string[];
  if (stored.length !== stock.length || !stock.every((font) => stored.includes(font))) return stored;
  const groups = os === "linux" ? LINUX_FONT_GROUPS.filter((group) => fraction(group.id) >= group.presence).flatMap((group) => group.fonts) : [];
  const hidden = (font: string) => (os === "macos" && !ownOs && MACOS_HIDDEN_FONTS.has(font))
    || (font !== "Noto Serif Yezidi" && groups.some((pattern) => pattern.endsWith("*") ? font.startsWith(pattern.slice(0, -1)) : font === pattern));
  const shown = [...stored, ...(ownOs ? MISSING_STOCK_FONTS : PACK_FONTS)[os] ?? []].filter((font) => !hidden(font));
  return [...new Set([...shown, ...(ownOs ? OWN_OS_FONTS[os] ?? [] : []), ...(ownOs && os === "windows" ? windowsLanguageFonts(locale) : [])])];
}

/** The profile's language for the browser interface, Intl and form messages (as upstream Camoufox sets it). */
function firefoxStartupLocale(profile: Profile): string {
  return configuredFirefoxLocale(profile.firefox!.config) ?? normalizeProfileLocale(profile.locale) ?? "en-US";
}

/**
 * Half the disk of the profile's computer, in KB: Firefox's limit for all that sites store. In
 * navigator.storage.estimate() a page reads a tenth of a disk below 100 GB, and half of any disk where the
 * user lets the site keep its data, so this computer's own disk would link its profiles. A Mac with 256 GB,
 * 512 GB or 1 TB has one number for each size; a PC has what its other partitions leave.
 */
function halfDisk(fingerprintSeed: number, os: PersonaOs): number {
  const draw = (name: string) => seedFraction(deterministicSeed(`${fingerprintSeed}:disk:${name}`));
  const size = Math.floor(draw("size") * 3);
  if (os === "macos") return [245_107_195_904, 494_384_795_648, 994_662_584_320][size]! / 2048;
  const mebibytes = [244_198, 488_386, 953_869][size]! - 600 - Math.floor(draw("partitions") * 3000);
  return mebibytes * 512 - 2; // A Windows volume ends one cluster before its partition.
}

/**
 * Preferences the engine applies at startup (CAMOU_PREFS_n). Without intl.locale.requested the
 * 156 engine keeps an English interface and Intl locale whatever the profile's language.
 * navigator.gpu shows where stock Firefox 156 has it: Windows and Apple graphics on macOS
 * (dom.webgpu.enabled; upstream Camoufox's set_webgpu). requestAdapter() gives this computer's
 * card to a Windows profile on Windows and to a macOS profile on an Apple Silicon Mac: Firefox
 * names no card there, and its features and limits are those of the system. Any other profile
 * would show the system of the computer, so WebGPU is blocked and the answer is null. The app
 * restores sessions itself, so Firefox's "Open previous tabs?" bar stays off. When the
 * profile's font list hides the font the system picks for a character (CJK text with a Windows
 * font list on Linux), Firefox searches the listed fonts instead; asynchronous fallback skips
 * the ones whose character maps are still loading, so text measured in the first seconds after
 * startup differs from the same text measured later. Synchronous fallback gives one result.
 * The engine turns the new tab page off, so a new tab was blank; Firefox's own page (logo and a
 * search box that uses the default search engine) is local, makes no requests and adds nothing
 * a site can see. WebGPU in service workers follows WebGPU, as in stock Firefox. A profile of
 * another OS than this computer's gets that OS's stock fonts and behaviour (personaOsPrefs), and none
 * shows the settings of the person at this computer (stockSettingPrefs).
 */
/**
 * Site caches (HTTP and compiled-script caches) stay across closes up to this total per profile
 * (the user's choice, 2026-11-03), so a reopen does not download every site again through the
 * proxy. Chromium's HTTP cache is capped at 20 MB by --disk-cache-size, Firefox's whole cache at
 * this total by its cache prefs; the launcher trims what is over it after a stop.
 */
export const SITE_CACHE_CAP_BYTES = 35 * 1024 * 1024;

export function firefoxStartupPrefs(
  profile: Profile, hostPlatform?: NodeJS.Platform, hostArch?: string,
  hostRelease = hostPlatform === process.platform ? hostOsRelease() : undefined,
): Record<string, JsonValue> {
  const os = firefoxPersonaOs(profile);
  const appleSilicon = hostPlatform === "darwin" && hostArch === "arm64";
  // A profile without a stored card shows this computer's; on an Intel Mac a macOS one shows an Intel or AMD card.
  const renderer = firefoxGraphicsRenderer(profile, hostPlatform === "darwin" && hostArch === "x64" ? {} : undefined);
  const appleGraphics = renderer === undefined ? appleSilicon : String(renderer).startsWith("Apple");
  const webGpu = os === "windows" || (os === "macos" && appleGraphics);
  const host = hostPlatform === "win32" ? "windows" : hostPlatform === "darwin" ? "macos" : hostPlatform === "linux" ? "linux" : undefined;
  // The processor whose rounding pages can compute (canvas, audio, Opus, the sign of NaN): 1 Intel, 2 AMD,
  // 3 ARM. Only for a profile whose processor type is not this computer's; an Apple card means an Apple processor.
  const arm = os === "macos" && appleGraphics;
  const cpu = hostArch === "arm64" && !arm ? (/Radeon|AMD/.test(String(renderer)) ? 2 : 1) : hostArch === "x64" && arm ? 3 : 0;
  return {
    "intl.locale.requested": firefoxStartupLocale(profile),
    ...(cpu ? { "general.cpu_identity": cpu } : {}),
    "dom.webgpu.enabled": webGpu,
    "dom.webgpu.service-workers.enabled": webGpu,
    ...((os === "windows" && host === "windows") || (os === "macos" && appleSilicon) ? {} : { "gfx.blacklist.webgpu": 4 }),
    "browser.startup.couldRestoreSession.count": -1,
    "gfx.font_rendering.fallback.async": false,
    "browser.newtabpage.enabled": true,
    // A fixed cache size (in KB) instead of one sized from free disk; pages cannot read it.
    "browser.cache.disk.smart_size.enabled": false,
    "browser.cache.disk.capacity": SITE_CACHE_CAP_BYTES / 1024,
    "dom.quotaManager.temporaryStorage.fixedLimit": halfDisk(profile.fingerprintSeed, os),
    ...(host && host !== os ? personaOsPrefs(os, host) : {}),
    ...(host ? stockSettingPrefs(os, host, hostRelease) : {}),
    // Never this computer's location: no OS or network provider. A profile behind a proxy gets the
    // geolocation:* position near the exit; one without fails like a computer that cannot locate itself.
    "geo.provider.use_corelocation": false,
    "geo.provider.ms-windows-location": false,
    "geo.provider.use_geoclue": false,
    "geo.provider.network.url": "",
    // "Save proxy traffic": no images (2 = block), and no video that plays before a click (5 = block all).
    ...(profile.blockMedia ? { "permissions.default.image": 2, "media.autoplay.default": 5 } : {}),
  };
}

const GENERIC_FAMILIES = ["serif", "sans-serif", "monospace", "cursive", "fantasy"] as const;

/** Firefox's language groups: each has a list of its own for every generic family (gfxFontPrefLangList.h). */
const LANGUAGE_GROUPS = [
  "x-western", "x-unicode", "x-cyrillic", "el", "ar", "he", "th", "ja", "ko", "zh-CN", "zh-TW", "zh-HK", "x-math", "x-armn", "x-beng",
  "x-cans", "x-devanagari", "x-ethi", "x-geor", "x-gujr", "x-guru", "x-khmr", "x-knda", "x-mlym", "x-orya", "x-sinh", "x-tamil", "x-telu", "x-tibt",
];

/**
 * Linux's generic families in the Linux font pack. Stock Firefox on Linux names fontconfig's serif,
 * sans-serif, monospace and cursive, which no other OS resolves: a Linux profile on Windows drew all
 * five (monospace too) in one Arial-wide fallback (measured). These are the pack's serif, sans-serif
 * and monospace faces, metric-compatible with the Liberation fonts most Linux desktops resolve to;
 * cursive and fantasy fall back to sans-serif, as on a Linux desktop without such fonts.
 */
const LINUX_LATIN = ["Tinos", "Arimo", "Cousine", "Arimo", "Arimo"];

/** The lists of a script on macOS: every monospace one starts with Menlo. */
const macScript = (serif: string, sans = serif) => [serif, sans, `Menlo, ${sans}`];

/**
 * The fonts stock Firefox 159 names for the generic families (in GENERIC_FAMILIES order) of each
 * language group, and for emoji, on Windows and macOS (font.name-list.* in modules/libpref/init/
 * all.js of FIREFOX_159_0_RELEASE; font.name.* are empty). A group or a family that is missing here
 * has no font on a stock computer: Firefox draws it in the default font of the OS (Arial, Helvetica;
 * measured), and so does the engine. Linux: its stock emoji list, LINUX_LATIN for every group, and
 * for Chinese, Japanese and Korean the pack's Noto Sans face of the language, as fontconfig picks.
 */
const PERSONA_FONTS: Record<PersonaOs, { emoji: string; groups: Record<string, string[]> }> = {
  linux: {
    emoji: "Noto Color Emoji, Twemoji Mozilla",
    groups: {
      ...Object.fromEntries(LANGUAGE_GROUPS.map((group) => [group, LINUX_LATIN])),
      ja: Array(4).fill("Noto Sans JP"), ko: Array(4).fill("Noto Sans KR"), "zh-CN": Array(4).fill("Noto Sans SC"),
      "zh-TW": Array(4).fill("Noto Sans TC"), "zh-HK": Array(4).fill("Noto Sans TC"),
    },
  },
  windows: {
    emoji: "Segoe UI Emoji, Twemoji Mozilla",
    groups: {
      "x-western": ["Times New Roman", "Arial", "Consolas", "Comic Sans MS"],
      "x-unicode": ["Times New Roman", "Arial", "Consolas", "Comic Sans MS"],
      "x-cyrillic": ["Times New Roman", "Arial", "Consolas", "Comic Sans MS"],
      el: ["Times New Roman", "Arial", "Consolas", "Comic Sans MS"],
      ar: ["Times New Roman", "Segoe UI, Tahoma, Arial", "Consolas", "Comic Sans MS"],
      he: ["Narkisim, David", "Arial", "Fixed Miriam Transparent, Miriam Fixed, Rod, Consolas, Courier New", "Guttman Yad, Ktav, Arial"],
      th: ["Tahoma", "Tahoma", "Tahoma", "Tahoma"],
      ja: [
        "Yu Mincho, MS PMincho, MS Mincho, Noto Serif CJK JP, Noto Serif JP, Meiryo, Yu Gothic, MS PGothic, MS Gothic",
        "Meiryo, Yu Gothic, MS PGothic, MS Gothic, Noto Sans CJK JP, Noto Sans JP",
        "BIZ UDGothic, MS Gothic, MS Mincho, Meiryo, Yu Gothic, Yu Mincho",
      ],
      ko: ["Batang, Noto Serif CJK KR, Noto Serif KR, Gulim", "Malgun Gothic, Gulim, Noto Sans CJK KR, Noto Sans KR", "GulimChe", "Gungsuh"],
      "zh-CN": [
        "SimSun, MS Song, SimSun-ExtB, Noto Serif CJK SC, Noto Serif SC", "Microsoft YaHei, SimHei, Noto Sans CJK SC, Noto Sans SC",
        "NSimSun, SimSun, MS Song, SimSun-ExtB", "KaiTi, KaiTi_GB2312",
      ],
      "zh-TW": [
        "Times New Roman, PMingLiu, MingLiU, MingLiU-ExtB, Noto Serif CJK TC, Noto Serif TC",
        "Arial, Microsoft JhengHei, PMingLiU, MingLiU, MingLiU-ExtB, Noto Sans CJK TC, Noto Sans TC", "MingLiU, MingLiU-ExtB", "DFKai-SB",
      ],
      "zh-HK": [
        "Times New Roman, MingLiu_HKSCS, Ming(for ISO10646), MingLiU, MingLiU_HKSCS-ExtB, Noto Serif CJK HK, Noto Serif HK, Microsoft JhengHei",
        "Arial, MingLiU_HKSCS, Ming(for ISO10646), MingLiU, MingLiU_HKSCS-ExtB, Microsoft JhengHei, Noto Sans CJK HK, Noto Sans HK",
        "MingLiU_HKSCS, Ming(for ISO10646), MingLiU, MingLiU_HKSCS-ExtB, Microsoft JhengHei", "DFKai-SB",
      ],
      "x-math": ["Cambria Math, Times New Roman", "Arial", "Consolas", "Comic Sans MS"],
      "x-armn": ["Sylfaen"], "x-geor": ["Sylfaen"], "x-beng": ["", "Nirmala Text"], "x-devanagari": ["", "Nirmala UI", "Nirmala UI"],
      "x-tibt": ["Microsoft Himalaya", "Microsoft Himalaya", "Microsoft Himalaya"],
    },
  },
  macos: {
    emoji: "Apple Color Emoji",
    groups: {
      "x-western": ["Times, Times New Roman", "Helvetica, Arial", "Menlo", "Apple Chancery", "Papyrus"],
      "x-unicode": ["Times", "Helvetica", "Menlo", "Apple Chancery", "Papyrus"],
      "x-cyrillic": ["Times, Times New Roman", "Helvetica, Arial", "Menlo", "Geneva", "Charcoal CY"],
      el: ["Times, Times New Roman", "Helvetica, Lucida Grande", "Menlo", "Lucida Grande, Times", "Lucida Grande, Times"],
      ar: ["Al Bayan", "Geeza Pro", "Menlo, Geeza Pro", "DecoType Naskh", "KufiStandardGK"],
      he: ["Times New Roman", "Arial", "Menlo, Courier New", "Times New Roman", "Times New Roman"],
      th: ["Thonburi", "Thonburi", "Menlo, Ayuthaya"],
      ja: [
        "Hiragino Mincho ProN, Hiragino Mincho Pro", "Hiragino Kaku Gothic ProN, Hiragino Kaku Gothic Pro, Hiragino Sans",
        "Osaka-Mono, Menlo, Hiragino Kaku Gothic ProN, Hiragino Sans",
      ],
      ko: ["AppleMyungjo", "Apple SD Gothic Neo, AppleGothic", "Menlo, Apple SD Gothic Neo, AppleGothic"],
      "zh-CN": ["Times New Roman, Songti SC, STSong, Heiti SC", "Arial, PingFang SC, STHeiti, Heiti SC", "Menlo, PingFang SC, STHeiti, Heiti SC", "Kaiti SC"],
      "zh-TW": ["Times New Roman, Songti TC, LiSong Pro, Heiti TC", "Arial, PingFang TC, Heiti TC, LiHei Pro", "Menlo, PingFang TC, Heiti TC, LiHei Pro", "Kaiti TC"],
      "zh-HK": ["Times New Roman, Songti TC, LiSong Pro, Heiti TC", "Arial, PingFang TC, Heiti TC, LiHei Pro", "Menlo, PingFang TC, Heiti TC, LiHei Pro", "Kaiti TC"],
      "x-math": ["STIX Two Math, STIXGeneral, Symbol, Times", "Helvetica", "Menlo", "Apple Chancery", "Papyrus"],
      "x-armn": macScript("Noto Sans Armenian"), "x-beng": macScript("Bangla MN", "Bangla Sangam MN"), "x-cans": macScript("Euphemia UCAS"),
      "x-devanagari": macScript("ITF Devanagari, Devanagari MT", "Kohinoor Devanagari, Devanagari Sangam MN, Devanagari MT"),
      "x-ethi": macScript("Kefa"), "x-geor": ["", "", "Menlo"], "x-gujr": macScript("Gujarati MT", "Gujarati Sangam MN, Gujarati MT"),
      "x-guru": macScript("Gurmukhi MT"), "x-khmr": macScript("Khmer MN", "Khmer Sangam MN"), "x-knda": macScript("Kannada MN", "Kannada Sangam MN"),
      "x-mlym": macScript("Malayalam MN", "Malayalam Sangam MN"), "x-orya": macScript("Oriya MN", "Oriya Sangam MN"),
      "x-sinh": macScript("Sinhala MN", "Sinhala Sangam MN"), "x-tamil": macScript("InaiMathi"), "x-telu": macScript("Telugu MN", "Telugu Sangam MN"),
      "x-tibt": macScript("Kailasa"),
    },
  },
};

/**
 * System colours stock Firefox shows pages where the systems differ or the user chooses them, as [light, dark] (read on
 * Windows 11, macOS 15 and Linux with GTK's default theme; pref names from widget/nsXPLookAndFeel.cpp). Two are Gecko's own
 * marks: rgba(1, 0, 0, 0) is transparent and rgba(2, 0, 0, 0) is the text's own colour.
 */
const PERSONA_COLORS: Record<PersonaOs, Record<string, readonly [string, string]>> = {
  windows: {
    "ui.accentcolor": ["#0060df", "#0060df"],
    "ui.highlight": ["#0078d4", "rgba(0, 221, 255, 0.306)"], "ui.highlighttext": ["#ffffff", "rgba(2, 0, 0, 0)"],
    "ui.selecteditem": ["#0078d4", "#00ddff"], "ui.selecteditemtext": ["#ffffff", "#2b2a33"],
    "ui.-moz-cellhighlight": ["#cecece", "#00ddff"], "ui.-moz_cellhighlighttext": ["#000000", "#2b2a33"],
    "ui.-moz-dialog": ["#ffffff", "#23222b"], "ui.-moz-dialogtext": ["#000000", "#fbfbfe"], "ui.-moz_oddtreerow": ["#ffffff", "#23222b"],
    "ui.-moz_menuhover": ["rgba(0, 0, 0, 0.118)", "rgba(255, 255, 255, 0.118)"],
    "ui.-moz_menuhovertext": ["#15141a", "#fbfbfe"], "ui.-moz_menubarhovertext": ["#15141a", "#fbfbfe"],
  },
  macos: {
    "ui.accentcolor": ["#007aff", "#007aff"],
    "ui.highlight": ["rgba(103, 176, 255, 0.498)", "#3f638b"], "ui.highlighttext": ["rgba(2, 0, 0, 0)", "rgba(2, 0, 0, 0)"],
    "ui.selecteditem": ["#0064e1", "#0059d1"], "ui.selecteditemtext": ["#ffffff", "#ffffff"],
    "ui.-moz-cellhighlight": ["#dcdcdc", "#464646"], "ui.-moz_cellhighlighttext": ["rgba(0, 0, 0, 0.847)", "rgba(255, 255, 255, 0.847)"],
    "ui.-moz-dialog": ["#ececec", "#282828"], "ui.-moz-dialogtext": ["rgba(0, 0, 0, 0.847)", "rgba(255, 255, 255, 0.847)"],
    "ui.-moz_oddtreerow": ["#f4f5f5", "rgba(255, 255, 255, 0.047)"],
    "ui.-moz_menuhover": ["#0064e1", "#0059d1"], "ui.-moz_menuhovertext": ["#ffffff", "#ffffff"], "ui.-moz_menubarhovertext": ["#000000", "#000000"],
  },
  linux: {
    "ui.accentcolor": ["#3584e4", "#3584e4"],
    "ui.highlight": ["#3584e4", "#3584e4"], "ui.highlighttext": ["#ffffff", "#ffffff"],
    "ui.selecteditem": ["#3584e4", "#15539e"], "ui.selecteditemtext": ["#ffffff", "#ffffff"],
    "ui.-moz-cellhighlight": ["#e1e1e1", "#0f0f0f"], "ui.-moz_cellhighlighttext": ["#000000", "#ffffff"],
    "ui.-moz-dialog": ["#fafafb", "#36363a"], "ui.-moz-dialogtext": ["#323237", "#ffffff"], "ui.-moz_oddtreerow": ["rgba(1, 0, 0, 0)", "rgba(1, 0, 0, 0)"],
    "ui.-moz_menuhover": ["#3584e4", "#15539e"], "ui.-moz_menuhovertext": ["#ffffff", "#ffffff"], "ui.-moz_menubarhovertext": ["#000000", "#000000"],
  },
};

/** Windows 10 where it differs from Windows 11. */
const WINDOWS_10_COLORS: Record<string, readonly [string, string]> = {
  "ui.highlight": ["#0078d7", "rgba(0, 221, 255, 0.306)"], "ui.selecteditem": ["#0078d7", "#00ddff"], "ui.-moz_menuhover": ["#e0e0e6", "#52525e"],
};

/**
 * Settings of the person at this computer that stock Firefox lets every page read, so a site could know all profiles of
 * the computer by them: found by changing them on Windows and on a Mac. Each profile has the defaults of its system: the
 * colours (that of selected text follows the accent colour) and, on Windows, the text size (a part of devicePixelRatio) and
 * the width of scroll bars. On Linux the text size is often the only scale of a large screen, so it stays.
 *
 * A picture with a colour profile gets the pixels of a monitor without one: in a Windows profile the engine takes the
 * numbers of the file that Windows has for that monitor. Firefox on a Mac never uses the monitor's.
 */
function stockSettingPrefs(os: PersonaOs, host: PersonaOs, release: number | undefined): Record<string, JsonValue> {
  const prefs: Record<string, JsonValue> = {};
  const colors = { ...PERSONA_COLORS[os], ...os === "windows" && release === 10 ? WINDOWS_10_COLORS : {} };
  for (const [name, [light, dark]] of Object.entries(colors)) {
    prefs[name] = light;
    prefs[`${name}.dark`] = dark;
  }
  if (host === "windows") {
    prefs["ui.textScaleFactor"] = 100;
    prefs["widget.non-native-theme.win.scrollbar.use-system-size"] = false;
  }
  if (host !== "macos") prefs["gfx.color_management.force_srgb"] = true;
  return prefs;
}

/**
 * What stock Firefox does on Windows and other systems do in their own way: the last bit of Math.sin,
 * cos, tan and pow, double-click and middle-click, the context menu when the right button goes up,
 * and Windows 11's scrollbars.
 */
const WINDOWS_BEHAVIOR = {
  "javascript.options.use_ucrt_math": true,
  "layout.word_select.eat_space_to_next_word": true,
  "ui.context_menus.after_mouseup": true,
  "widget.non-native-theme.scrollbar.style": 5,
};

/**
 * Stock defaults that depend on the system Firefox was built for and that a page can see
 * (modules/libpref/init): -moz-osx-font-smoothing, Notification.requireInteraction, GPUDevice's
 * importExternalTexture, the keys of accesskey, whether a click focuses a button, touch events (never
 * on a Mac), HDR video, automatic scrolling, the full-screen fade, what a double-click and a right click select,
 * and whether the middle button pastes. Further the ones its code has per system (widget/<system>/nsLookAndFeel): how far the
 * mouse goes before a drag starts, the line below a spelling error, and where a click or a drag on a scroll bar goes.
 * Firefox's controls take the system's accent colour everywhere but on Windows.
 */
function builtForPrefs(os: PersonaOs): Record<string, JsonValue> {
  const mac = os === "macos", fade = os === "linux" ? "0 0" : "200 200", drag = { windows: 3, macos: 4, linux: 8 }[os];
  return {
    "layout.css.osx-font-smoothing.enabled": mac, "dom.webnotifications.requireinteraction.enabled": !mac,
    "dom.webgpu.external-texture.enabled": os !== "linux", "ui.key.contentAccess": mac ? 6 : 5,
    "accessibility.mouse_focuses_formcontrol": mac ? 2 : 1, ...(mac ? { "dom.w3c_touch_events.enabled": 0 } : { "gfx.color_management.hdr": false }),
    "ui.scrollToClick": os === "linux" ? 1 : 0, "layout.scrollbars.click_and_hold_track.continue_to_end": os === "linux", "slider.snapMultiplier": os === "windows" ? 6 : 0,
    "general.autoScroll": os !== "linux", "full-screen-api.transition-duration.enter": fade, "full-screen-api.transition-duration.leave": fade,
    "ui.mouse.right_click.select_under_cursor": mac, "middlemouse.paste": os === "linux", "middlemouse.scrollbarPosition": os === "linux",
    "ui.dragThresholdX": drag, "ui.dragThresholdY": drag, "ui.SpellCheckerUnderlineStyle": mac ? 1 : 5, "ui.SpellCheckerUnderlineRelativeSize": mac ? 200 : 100,
    "editor.word_select.delete_space_after_doubleclick_selection": mac, "widget.non-native-theme.use-theme-accent": os !== "windows",
    // Math.pow is the C library's: 1 computes it as Linux does, 2 as a Mac with an Apple chip. WINDOWS_BEHAVIOR has the one of Windows.
    ...(os === "windows" ? {} : { "javascript.options.pow_library": mac ? 2 : 1 }),
  };
}

/**
 * Stock defaults of a profile's OS that a computer of another OS would replace with its own:
 * generic and emoji fonts, the tabs in the title bar, the monospace size and Thai minimum size, overlay scrollbars that take no
 * room in the page, the doubled wheel step (not on macOS) and the wheel with Shift (macOS turns it sideways itself), what Firefox is built
 * with for that system, and Windows' behaviour. On Windows, Math.sin, cos and tan of the other systems
 * come from Firefox's own code (fdlibm), as there, and a double click leaves the space after the word.
 */
function personaOsPrefs(os: PersonaOs, host: PersonaOs): Record<string, JsonValue> {
  const { emoji, groups } = PERSONA_FONTS[os];
  const linux = os === "linux";
  const prefs: Record<string, JsonValue> = {
    "font.name-list.emoji": emoji, "font.minimum-size.th": linux ? 13 : 10, "font.default.x-devanagari": os === "windows" ? "sans-serif" : "serif",
    // Every name of the font pack is there from the first page on. Read in parts, some came late or went away again on a slow Mac.
    "gfx.font_loader.delay": 0,
  };
  for (const group of LANGUAGE_GROUPS) {
    // An empty list is a missing one: this computer's own names none of the profile's fonts.
    GENERIC_FAMILIES.forEach((generic, index) => { prefs[`font.name-list.${generic}.${group}`] = groups[group]?.[index] ?? ""; });
  }
  // Core Text calls Impact a bold font and macOS does not make it bolder; Windows does.
  if (os === "windows" && host === "macos") prefs["font.weight-override.Impact"] = 400;
  // macOS gives letters no coloured edges, Windows does on an opaque canvas. On Linux fontconfig says it (personaText in real-variation.ts).
  // Bold letters of a font without them are several strikes on macOS, DirectWrite makes them wider.
  if (os === "macos" && host === "windows") Object.assign(prefs, { "gfx.font_rendering.cleartype_params.cleartype_level": 0, "gfx.font_rendering.directwrite.bold_simulation": 0 });
  // Windows draws letters at quarters of a pixel, Linux only at whole ones with the full hinting that personaText gives them.
  if (os === "windows" && host === "linux") prefs["gfx.text.subpixel-position.force-enabled"] = true;
  // Windows and macOS have the tabs in the title bar; a Linux desktop can put a title bar of its own above them.
  if (!linux && host === "linux") prefs["browser.tabs.inTitlebar"] = 1;
  // Firefox plays protected video and encodes H.264 on Windows and macOS. On Linux both wait for a setting.
  if (!linux && host === "linux") Object.assign(prefs, { "media.eme.enabled": true, "media.gmp.encoder.enabled": true });
  if (linux && host !== "linux") prefs["media.eme.enabled"] = false;
  for (const group of ["ar", "el", "he", "x-cyrillic", "x-unicode", "x-western"]) prefs[`font.size.monospace.${group}`] = linux ? 12 : 13;
  prefs["ui.useOverlayScrollbars"] = 1;
  prefs["mousewheel.system_scroll_override.enabled"] = os !== "macos";
  prefs["mousewheel.with_shift.action"] = os === "macos" ? 1 : 4;
  const elsewhere = { "javascript.options.use_fdlibm_for_sin_cos_tan": true, "layout.word_select.eat_space_to_next_word": false };
  return { ...prefs, ...builtForPrefs(os), ...os === "windows" ? WINDOWS_BEHAVIOR : host === "windows" ? elsewhere : {} };
}

export function firefoxPersonaOs(profile: Profile, config: Record<string, JsonValue> = profile.firefox?.config ?? {}): PersonaOs {
  const ua = typeof config["navigator.userAgent"] === "string" ? config["navigator.userAgent"] : "";
  const os = profile.platformOs || platformFromUA(profile.ua) || platformFromUA(ua);
  if (os === "windows" || os === "macos" || os === "linux") return os;
  return config["navigator.platform"] === "MacIntel" ? "macos"
    : String(config["navigator.platform"] ?? "").startsWith("Linux") ? "linux" : "windows";
}

/**
 * A profile saved for an older AliasMode Firefox moves to the current engine, as a normal browser
 * update would: the runtime and the Firefox version in its user agent change, nothing else.
 * A newer runtime is left alone, and the launcher then refuses it.
 */
function updateFirefoxRuntime(profile: Profile): Profile {
  const firefox = profile.firefox!;
  const major = Number.parseInt(firefox.runtimeVersion, 10);
  if (firefox.runtimeVersion === FIREFOX_RUNTIME_VERSION || !(major < Number(FIREFOX_UA_MAJOR_VERSION))) return profile;
  const update = (ua: string) => ua
    .replace(/\brv:\d+\.\d+/, `rv:${FIREFOX_UA_MAJOR_VERSION}.0`)
    .replace(/\bFirefox\/\d+\.\d+/, `Firefox/${FIREFOX_UA_MAJOR_VERSION}.0`);
  const config = { ...firefox.config };
  for (const key of ["navigator.userAgent", "headers.User-Agent"]) {
    if (typeof config[key] === "string") config[key] = update(config[key]);
  }
  return {
    ...profile,
    ua: update(profile.ua),
    firefox: { ...firefox, runtimeVersion: FIREFOX_RUNTIME_VERSION, config },
  };
}

function configuredFirefoxLocale(config: Record<string, JsonValue>): string | undefined {
  const language = config["locale:language"];
  const region = config["locale:region"];
  const explicit = config["locale:all"] || config["navigator.language"];
  const value = typeof explicit === "string" ? explicit.split(",")[0]?.trim()
    : typeof language === "string" ? [language, config["locale:script"], region].filter(Boolean).join("-")
    : undefined;
  return normalizeProfileLocale(value);
}

/** Complete missing identity only at creation or closed-profile persistence boundaries. */
export function completeProfileFingerprint(profile: Profile): Profile {
  const saved = profile.firefox?.config;
  const locale = normalizeProfileLocale(profile.locale)
    ?? (saved ? configuredFirefoxLocale(saved) : undefined)
    ?? localeForTimezone(profile.timezone);
  if (profile.engine !== "firefox" || !profile.firefox) return { ...profile, locale };

  profile = updateFirefoxRuntime(profile);
  const config = { ...profile.firefox!.config };
  if (profile.timezone) config.timezone = canonicalTimezone(profile.timezone);
  const tag = new Intl.Locale(locale);
  const previousLocale = configuredFirefoxLocale(config);
  config["locale:language"] = tag.language;
  if (tag.region) config["locale:region"] = tag.region;
  else delete config["locale:region"];
  if (tag.script) config["locale:script"] = tag.script;
  else delete config["locale:script"];
  config["navigator.language"] = locale;
  if (!config["locale:all"] || previousLocale !== locale) {
    config["locale:all"] = [...new Set([locale, tag.language])].join(", ");
  }
  if (config["navigator.languages"] !== undefined && previousLocale !== locale) {
    config["navigator.languages"] = [...new Set([locale, tag.language])];
  }
  if (config.fonts === undefined) {
    const platform = firefoxPersonaOs(profile, config);
    config.fonts = [...fonts[platform === "macos" ? "mac" : platform === "linux" ? "lin" : "win"]];
  }
  return { ...profile, locale, firefox: { ...profile.firefox!, config } };
}

export function syncFirefoxTimezone(profile: Profile): void {
  if (profile.engine !== "firefox") return;
  if (!profile.firefox) throw new Error("Firefox profile is missing its saved configuration");
  const { timezone: _timezone, ...config } = profile.firefox.config;
  const timezone = canonicalTimezone(profile.timezone);
  profile.firefox = {
    ...profile.firefox,
    config: { ...config, ...(timezone ? { timezone } : {}) },
  };
}

/** Normalize and validate the persisted Camoufox identity at every boundary. */
export function normalizeFirefoxProfileConfig(value: unknown): FirefoxProfileConfig {
  if (!isRecord(value) || !hasOnlyKeys(value, ["version", "runtimeVersion", "config"])) {
    throw new Error("invalid Firefox profile config");
  }
  if (value.version !== 1) throw new Error("unsupported Firefox profile config version");
  if (typeof value.runtimeVersion !== "string" || !value.runtimeVersion.trim()) {
    throw new Error("Firefox profile config runtimeVersion must be a non-empty string");
  }
  if (!isRecord(value.config)) throw new Error("Firefox profile config must include a config object");
  return {
    version: 1,
    runtimeVersion: value.runtimeVersion.trim(),
    config: normalizeJsonRecord(value.config),
  };
}

/** Treat a missing legacy engine as Chromium and reject malformed combinations. */
export function normalizeProfileEngine(value: unknown, firefox: unknown): {
  engine: ProfileEngine;
  firefox?: FirefoxProfileConfig;
} {
  const engine = value === undefined ? "chromium" : value;
  if (engine !== "chromium" && engine !== "firefox") throw new Error("unsupported profile engine");
  if (engine === "firefox") {
    if (firefox === undefined) throw new Error("Firefox profiles require a Firefox config");
    return { engine, firefox: normalizeFirefoxProfileConfig(firefox) };
  }
  if (firefox !== undefined) throw new Error("Chromium profiles cannot include a Firefox config");
  return { engine };
}

/** Absent, empty, or "cloakbrowser" means the CloakBrowser runtime, which is stored as no runtime. */
export function normalizeChromiumRuntime(value: unknown, engine: ProfileEngine): ChromiumRuntime | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (value !== "aliasmode" && value !== "cloakbrowser") throw new Error("unsupported Chromium runtime");
  if (engine !== "chromium") throw new Error("only Chromium profiles can choose a Chromium runtime");
  return value === "aliasmode" ? value : undefined;
}

function normalizeJsonRecord(value: Record<string, unknown>): Record<string, JsonValue> {
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalizeJson(item)]));
}

function normalizeJson(value: unknown): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Firefox profile config must contain JSON values");
    return value;
  }
  if (Array.isArray(value)) return value.map(normalizeJson);
  if (isRecord(value)) return normalizeJsonRecord(value);
  throw new Error("Firefox profile config must contain JSON values");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasOnlyKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.length && keys.every((key) => expected.includes(key));
}
