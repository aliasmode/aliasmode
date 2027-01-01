/**
 * Deterministic fingerprint derivation for CloakBrowser launches.
 *
 * Every value here is a pure function of the stored profile. The same profile
 * always yields the same seed and the same launch flags — there is no
 * randomness and no per-launch mutation. This is the manager-side equivalent
 * of the AdsPower invariant "launch with the profile state that already
 * exists; do not rewrite it".
 *
 * Flag names follow the CloakBrowser CLI:
 *   --fingerprint=SEED
 *   --fingerprint-platform=windows|macos|linux
 *   --fingerprint-screen-width=N / --fingerprint-screen-height=N
 */

import { availableParallelism, release as systemRelease } from "node:os";
import type { Profile, ProfileEngine, ProfileHardware, ProfileIdentity } from "./types.ts";
import { proxyUrl } from "./proxy.ts";
import { ALIASMODE_CHROMIUM_VERSION } from "./aliasmode-chromium.ts";
import { clockError } from "./clock.ts";

/** FNV-1a 32-bit hash → positive integer. Stable across runs and platforms. */
export function deterministicSeed(profileId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < profileId.length; i++) {
    h ^= profileId.charCodeAt(i);
    // 32-bit FNV prime multiply via shifts to stay in integer range.
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  // Keep it well clear of 0 so a seed is always "set".
  return h === 0 ? 1 : h;
}

/** One well-mixed fraction in [0, 1) from a profile seed (Mulberry32). */
export function seedFraction(seed: number): number {
  let mixed = (seed + 0x6d2b79f5) >>> 0;
  mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
  mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
}

// Logical processor counts of current desktop and laptop computers; repeats set the odds.
const CORE_COUNTS = [8, 8, 8, 12, 12, 12, 16, 16, 20, 24] as const;

/** Choose the hardware that a new CloakBrowser profile reports on every computer. */
export function generateProfileHardware(seed: number): ProfileHardware {
  // The extra constant keeps this draw apart from other values drawn from the same seed.
  return { cores: CORE_COUNTS[Math.floor(seedFraction(seed ^ 0x9e3779b9) * CORE_COUNTS.length)]! };
}

/**
 * How many milliseconds a profile's clock is ahead of this computer's: a small error of the profile's own from its
 * seed, and the computer's error taken out. Windows sets its clock rarely, macOS and Linux keep it closer.
 */
export function profileClockOffset(seed: number, platformOs: string): number {
  const draw = (key: string) => seedFraction(deterministicSeed(`${seed}:clock:${key}`));
  const limit = platformOs === "windows" ? 800 : 120;
  // The sum of two draws: small errors are more common than large ones.
  return Math.round(limit * (draw("a") + draw("b"))) - limit - clockError();
}

/** Validate stored hardware. CloakBrowser profiles always carry it; Chromium 155 from its first open; Firefox only when the user sets it. */
export function normalizeProfileHardware(value: unknown): ProfileHardware | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const cores = typeof value === "object" && !Array.isArray(value) ? (value as { cores?: unknown }).cores : undefined;
  if (typeof cores !== "number" || !Number.isInteger(cores) || cores < 1 || cores > 256
    || Object.keys(value as object).length !== 1) {
    throw new Error("unsupported profile hardware");
  }
  return { cores };
}

const IDENTITY_VALUE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/**
 * Validate a stored identity (types.ts ProfileIdentity). An id this version does not know (a GPU
 * anchor, say) is kept as it is. An unknown key is rejected, so a new key needs a new schema version.
 */
export function normalizeProfileIdentity(value: unknown): ProfileIdentity | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const fail = () => { throw new Error("unsupported profile identity"); };
  const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  const id = (v: unknown) => typeof v === "string" && IDENTITY_VALUE.test(v);
  if (!isObject(value) || Object.keys(value).some((key) => key !== "gpu" && key !== "textBucket" && key !== "mediaCatalogue" && key !== "gpuCatalogue" && key !== "osRelease")) fail();
  const { gpu, textBucket, mediaCatalogue, gpuCatalogue, osRelease } = value as Record<string, unknown>;
  if (gpu !== undefined && (!isObject(gpu) || !id(gpu.vendor) || (gpu.anchor !== undefined && !id(gpu.anchor))
    || Object.keys(gpu).some((key) => key !== "vendor" && key !== "anchor"))) fail();
  if (textBucket !== undefined && !id(textBucket)) fail();
  if (mediaCatalogue !== undefined && !(Number.isSafeInteger(mediaCatalogue) && (mediaCatalogue as number) > 0)) fail();
  if (gpuCatalogue !== undefined && !(Number.isSafeInteger(gpuCatalogue) && (gpuCatalogue as number) > 0)) fail();
  if (osRelease !== undefined && !(Number.isSafeInteger(osRelease) && (osRelease as number) > 0)) fail();
  const identity: ProfileIdentity = {
    ...(isObject(gpu) ? { gpu: { vendor: gpu.vendor as string, ...(gpu.anchor !== undefined ? { anchor: gpu.anchor as string } : {}) } } : {}),
    ...(textBucket !== undefined ? { textBucket: textBucket as string } : {}),
    ...(mediaCatalogue !== undefined ? { mediaCatalogue: mediaCatalogue as number } : {}),
    ...(gpuCatalogue !== undefined ? { gpuCatalogue: gpuCatalogue as number } : {}),
    ...(osRelease !== undefined ? { osRelease: osRelease as number } : {}),
  };
  return Object.keys(identity).length ? identity : undefined;
}

/**
 * Internal switches, for finding which change fails a gate: ALIASMODE_SWITCHES_OFF is a comma-separated
 * list of switch names. "gpu-family": new profiles store no host GPU and get no GPU flags at launch.
 * "software-host": no software-rendering read (software-host.ts); launches stay as on a GPU computer.
 */
export function switchOff(name: "gpu-family" | "software-host", env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.ALIASMODE_SWITCHES_OFF ?? "").split(",").map((part) => part.trim()).includes(name);
}

/**
 * The 159 engine's measured GPU families (aliasmode-chromium docs/guides/gpu.mdx), by system and vendor.
 * Read only when a profile is made: the profile stores the full id, so a later table never moves it.
 */
const CHROMIUM_GPU_ANCHORS: Record<string, string> = {
  "windows-intel": "windows-d3d11-intel-79dfeb5b4f99",
  "windows-nvidia": "windows-d3d11-nvidia-0947761dfbe9",
  "windows-qualcomm": "windows-d3d11-qualcomm-6388f9914f3f",
  "macos-apple": "macos-metal-apple-850a91233555",
};
/**
 * Host GPUs that the engine shows as they are, on their own system: those with no measured family, and
 * NVIDIA on Linux, where the measured family names Vulkan while Chrome draws with OpenGL there.
 */
const CHROMIUM_HOST_GPU_FAMILIES = new Set(["windows-amd", "linux-intel", "linux-amd", "linux-nvidia", "macos-intel", "macos-amd"]);
/** Selects a GPU family by its full id. */
export const CHROMIUM_ANCHOR_SWITCH = "--fingerprint-anchor";
/** The stored anchor for the engine's host-GPU switch. */
export const CHROMIUM_HOST_GPU_ANCHOR = "host";
/** Shows this computer's own GPU while the rest of the identity is composed. */
export const CHROMIUM_HOST_GPU_ARG = "--fingerprint-gpu-host";

/**
 * A Linux computer without a graphics card draws every page in software. In a Windows profile strong
 * checkers take that for tampering beside a strong card, many threads or much memory, but not beside
 * the Intel graphics, 4 threads and 8 GB of an office computer.
 */
export const needsOfficeMachine = (platformOs: string | undefined, hostOs: string | undefined, vendor: string | undefined): boolean =>
  platformOs === "windows" && hostOs === "linux" && !vendor;

/**
 * The GPU decision of a new AliasMode Chromium profile (GPU-family rule), for a profile with this
 * computer's system only: the engine family of this computer's GPU vendor, or the host-GPU switch
 * where the engine has no family. None for another system, a computer without a known GPU, or a
 * vendor with neither: the engine then draws a GPU from the seed, as for every profile made before.
 * Only a profile that needs an office computer (needsOfficeMachine) gets the Intel family there.
 * A macOS profile made on an Intel Mac always gets the host-GPU switch, also when the GPU read
 * fails: without it the engine shows an Apple Silicon Mac. machine.ts then keeps to the generation of
 * this computer's GPU, and sets the host-GPU switch where the family has none of it.
 */
export function newProfileGpuIdentity(
  platformOs: string, hostOs: string, vendor: string | undefined, hostArch: string = process.arch, env: NodeJS.ProcessEnv = process.env,
): ProfileIdentity["gpu"] {
  if (platformOs === "macos" && hostOs === "macos" && hostArch === "x64" && !switchOff("gpu-family", env)) {
    return { vendor: vendor || "unknown", anchor: CHROMIUM_HOST_GPU_ANCHOR };
  }
  if (needsOfficeMachine(platformOs, hostOs, vendor) && !switchOff("gpu-family", env)) return { vendor: "intel", anchor: CHROMIUM_GPU_ANCHORS["windows-intel"]! };
  if (!vendor || platformOs !== hostOs) return undefined;
  const key = `${platformOs}-${vendor}`;
  const anchor = CHROMIUM_GPU_ANCHORS[key] ?? (CHROMIUM_HOST_GPU_FAMILIES.has(key) ? CHROMIUM_HOST_GPU_ANCHOR : undefined);
  return anchor ? { vendor, anchor } : undefined;
}

/**
 * The GPU flags of one AliasMode Chromium launch: only the decision stored at creation. Profiles
 * without a stored anchor get none. A stored family is sent only while the profile has that family's
 * system, and the host switch only on a computer of the profile's system, so a system changed after
 * creation, or a Cloud profile opened on another system, never shows a GPU of another system.
 * Every Linux profile on Linux shows this computer's GPU: until beta.82 the app took all Linux
 * computers for software hosts, which do, so also profiles without a stored decision keep it.
 */
export function chromiumGpuArgs(
  profile: Pick<Profile, "chromiumRuntime" | "identity"> & Partial<Pick<Profile, "platformOs" | "ua">>,
  env: NodeJS.ProcessEnv = process.env,
  hostOs: string = hostPlatformOs(),
): string[] {
  if (!profile.chromiumRuntime || switchOff("gpu-family", env)) return [];
  // Without a platform flag the engine shows macOS on a Mac and Windows elsewhere.
  const platform = profile.platformOs || platformFromUA(profile.ua ?? "") || (hostOs === "macos" ? "macos" : "windows");
  const anchor = platform === "linux" && hostOs === "linux" ? CHROMIUM_HOST_GPU_ANCHOR : profile.identity?.gpu?.anchor;
  if (!anchor) return [];
  if (anchor === CHROMIUM_HOST_GPU_ANCHOR) return platform === hostOs ? [CHROMIUM_HOST_GPU_ARG] : [];
  return anchor.startsWith(`${platform}-`) ? [`${CHROMIUM_ANCHOR_SWITCH}=${anchor}`] : [];
}

/** Selects the engine's media device table. */
export const CHROMIUM_MEDIA_CATALOGUE_SWITCH = "--fingerprint-media-catalogue";
/** The media device table new AliasMode Chromium profiles store (ProfileIdentity.mediaCatalogue). */
export const NEW_PROFILE_MEDIA_CATALOGUE = 2;

/** Selects the engine's GPU table. */
export const CHROMIUM_GPU_CATALOGUE_SWITCH = "--fingerprint-gpu-catalogue";
/** The GPU table new AliasMode Chromium profiles store (ProfileIdentity.gpuCatalogue). */
export const NEW_PROFILE_GPU_CATALOGUE = 2;

/** Selects the release of the profile's system. */
export const CHROMIUM_OS_RELEASE_SWITCH = "--fingerprint-os-release";

/** The release of this computer's system, as the engine names it: 10 or 11 for Windows, 13 to 27 for macOS. */
export function hostOsRelease(platform: NodeJS.Platform = process.platform, release: string = systemRelease()): number | undefined {
  const [major = 0, , build = 0] = release.split(".").map(Number);
  if (platform === "win32") return build >= 22000 ? 11 : 10;
  // Darwin 20 is macOS 11, Darwin 24 is macOS 15, Darwin 25 is macOS 26 and Darwin 27 is macOS 27.
  if (platform === "darwin" && major >= 20) return major > 25 ? major : major === 25 ? 26 : major - 9;
  return undefined;
}

/**
 * The stored identity of a new AliasMode Chromium profile: its GPU decision, the second media device
 * table and, from Chromium 160, the second GPU table and the system release of this computer. An
 * older engine ignores both switches.
 */
export function newChromiumIdentity(gpu: ProfileIdentity["gpu"], osRelease: number | undefined, engineVersion: string = ALIASMODE_CHROMIUM_VERSION): ProfileIdentity {
  return {
    ...(gpu ? { gpu } : {}),
    mediaCatalogue: NEW_PROFILE_MEDIA_CATALOGUE,
    ...(Number.parseInt(engineVersion, 10) >= 160
      ? { gpuCatalogue: NEW_PROFILE_GPU_CATALOGUE, ...(osRelease ? { osRelease } : {}) }
      : {}),
  };
}

/**
 * The media device flag of one AliasMode Chromium launch: only for a profile made with the second
 * table. Every other profile keeps the devices the engine's first table gave it.
 */
export function chromiumMediaArgs(profile: Pick<Profile, "chromiumRuntime" | "identity">): string[] {
  return profile.chromiumRuntime && profile.identity?.mediaCatalogue === 2 ? [`${CHROMIUM_MEDIA_CATALOGUE_SWITCH}=2`] : [];
}

/**
 * The GPU table flag of one AliasMode Chromium launch: only for a profile made with the second
 * table. Every other profile keeps the GPU the engine's first table gave it.
 */
export function chromiumGpuCatalogueArgs(profile: Pick<Profile, "chromiumRuntime" | "identity">): string[] {
  return profile.chromiumRuntime && profile.identity?.gpuCatalogue === 2 ? [`${CHROMIUM_GPU_CATALOGUE_SWITCH}=2`] : [];
}

/** The releases of Windows and macOS that the app's font packs come from. */
export const FONT_PACK_RELEASE: Record<string, number | undefined> = { windows: 11, macos: 15 };

/**
 * The system release flag of one AliasMode Chromium launch: the one that the profile stores, else
 * `fallback`, else none, and the engine chooses by the seed.
 */
export function chromiumOsReleaseArgs(profile: Pick<Profile, "chromiumRuntime" | "identity">, fallback?: number): string[] {
  const release = profile.identity?.osRelease ?? fallback;
  return profile.chromiumRuntime && release ? [`${CHROMIUM_OS_RELEASE_SWITCH}=${release}`] : [];
}

/** The hardware after the user types a processor count, or clears it: CloakBrowser then draws its count from the seed again. */
export function editedProfileHardware(profile: Profile, cores: number | undefined): ProfileHardware | undefined {
  if (cores !== undefined) return { cores };
  return (profile.engine ?? "chromium") === "chromium" && !profile.chromiumRuntime ? generateProfileHardware(profile.fingerprintSeed) : undefined;
}

/**
 * The bars a desktop of a system may have at the left and the top of its screen, at most: the Dock and
 * the menu bar on a Mac, GNOME's dock and top bar on Linux (the engine's own desktops, its
 * furniture.json). No window manager puts a window on them.
 */
const DESKTOP_BARS: Record<string, { left: number; top: number }> = { macos: { left: 79, top: 44 }, linux: { left: 72, top: 32 } };

/** A window's place on its screen and its size, as pages measure them. */
export interface WindowPlace {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The window a profile opens with on a screen of this size. People leave their windows in all sizes
 * and places, so each profile has its own, drawn from its seed and the same at every start: one size
 * for all profiles would show pages that they come from one program. The width is 58% to 75% of the
 * screen, so several profiles fit side by side, and at least 1024: below about 960 CSS px of page,
 * fingerprint checks such as iphey.com read a Chrome window that narrow as a different Chromium
 * browser (Naver Whale) and report the profile as inconsistent. The window stays above the taskbar
 * and off the bars at the top and left (DESKTOP_BARS), and is never larger than the screen, which
 * Chromium 155 refuses; a scaled display can make the screen smaller than the floors. On a smaller
 * display, `display` (its available area), it is made to fit.
 */
export function launchWindow(
  profile: Pick<Profile, "fingerprintSeed" | "screenWidth" | "screenHeight">,
  os: string,
  display?: { width: number; height: number } | null,
): WindowPlace {
  const { screenWidth, screenHeight } = profile;
  const draw = (name: string, from: number, to: number) =>
    Math.round(from + Math.max(0, to - from) * seedFraction(deterministicSeed(`${profile.fingerprintSeed}:window:${name}`)));
  const bars = DESKTOP_BARS[os] ?? { left: 0, top: 0 };
  const areaWidth = Math.min(screenWidth, display?.width ?? screenWidth);
  const areaHeight = Math.min(screenHeight - 48, display?.height ?? screenHeight) - bars.top;
  const width = Math.min(areaWidth, draw("width", Math.max(1024, screenWidth * 0.58), Math.max(1200, screenWidth * 0.75)));
  const height = Math.min(areaHeight, draw("height", Math.max(480, screenHeight * 0.82), screenHeight * 0.92));
  return {
    left: Math.min(bars.left + draw("left", 0, Math.min(areaWidth - width, screenWidth * 0.12)), areaWidth - width),
    top: bars.top + draw("top", 0, areaHeight - height),
    width,
    height,
  };
}

/** Parse AdsPower "1680*1050" (or "1680x1050") → width/height; default 1920x1080. */
export function parseResolution(res: string): { width: number; height: number } {
  const m = (res ?? "").trim().match(/^(\d{3,5})\s*[*x×]\s*(\d{3,5})$/i);
  if (!m) return { width: 1920, height: 1080 };
  return { width: Number(m[1]), height: Number(m[2]) };
}

/** Mobile UAs cannot be represented coherently by AliasMode's desktop browser. */
export function isMobileUserAgent(ua: string): boolean {
  return /\b(?:android|iphone|ipad|ipod|windows phone|mobile)\b/i.test(ua ?? "");
}

/** Infer a recognized desktop platform; blank/mobile/unknown UAs have no imported persona. */
export function platformFromUA(ua: string): "windows" | "macos" | "linux" | null {
  const s = (ua ?? "").toLowerCase();
  if (s.includes("mac os") || s.includes("macintosh")) return "macos";
  if (s.includes("linux") && !s.includes("android")) return "linux";
  if (s.includes("windows")) return "windows";
  return null;
}

/** The platform this host would present, recorded once at profile creation. */
export function hostPlatformOs(): "windows" | "macos" | "linux" {
  if (process.platform === "win32") return "windows";
  if (process.platform === "darwin") return "macos";
  return "linux";
}

/** Infer only architecture tokens that a desktop UA states explicitly. */
export function architectureFromUA(ua: string): "x64" | "arm64" | null {
  const s = (ua ?? "").toLowerCase();
  if (/\b(?:arm64|aarch64)\b/.test(s)) return "arm64";
  if (/\b(?:x86_64|x64|amd64|win64|wow64)\b/.test(s)) return "x64";
  return null;
}

/** Pull the Chrome major version (e.g. "143") out of a UA, or null. */
export function chromeMajorFromUA(ua: string): string | null {
  const m = (ua ?? "").match(/Chrome\/(\d+)/);
  return m ? m[1]! : null;
}

export type DesktopPersonaPlatform = "windows" | "macos";

export interface MobilePersonaConversion {
  profile: Profile;
  platform: DesktopPersonaPlatform;
  screenChanged: boolean;
}

const DESKTOP_SCREENS: ReadonlyArray<readonly [number, number]> = [
  [1920, 1080],
  [1536, 864],
  [1366, 768],
  [1440, 900],
  [1600, 900],
  [2560, 1440],
];

function mobilePersonaDesktopPlatform(ua: string): DesktopPersonaPlatform {
  // This deliberately follows the effective pre-hardening behavior. The old
  // platform classifier mapped Apple mobile UAs to macOS and defaulted Android
  // and Windows Phone to Windows. Keeping that family minimizes account-visible
  // discontinuity while replacing the impossible mobile claim.
  return /\b(?:iphone|ipad|ipod)\b|mac os/i.test(ua) ? "macos" : "windows";
}

function sourceChromiumMajor(ua: string): string {
  // Preserve the imported major when one exists. Current AliasMode does not
  // force it at launch; this only keeps the persisted/exported desktop UA
  // meaningful and remains compatible with older managers.
  return ua.match(/\b(?:Chrome|CriOS)\/(\d+)/i)?.[1] ?? "146";
}

function desktopUserAgent(platform: DesktopPersonaPlatform, sourceUa: string): string {
  const major = sourceChromiumMajor(sourceUa);
  if (platform === "macos") {
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
  }
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

/**
 * Convert an imported mobile persona into the closest coherent desktop one.
 *
 * This is intentionally a narrow, explicit migration: account credentials,
 * cookies, proxy, timezone, fingerprint seed, extensions and tags remain
 * untouched. A plausible landscape desktop screen is preserved; a phone/tablet
 * screen is replaced deterministically from the existing seed so retries are
 * idempotent and the result does not rotate between operators.
 */
export function convertMobilePersonaToDesktop(profile: Profile): MobilePersonaConversion {
  if (!isMobileUserAgent(profile.ua)) {
    throw new Error("profile does not have a mobile persona");
  }
  const platform = mobilePersonaDesktopPlatform(profile.ua);
  const plausibleDesktopScreen = profile.screenWidth >= 1024
    && profile.screenHeight >= 600
    && profile.screenWidth >= profile.screenHeight;
  const screen = plausibleDesktopScreen
    ? [profile.screenWidth, profile.screenHeight] as const
    : DESKTOP_SCREENS[profile.fingerprintSeed % DESKTOP_SCREENS.length]!;
  return {
    platform,
    screenChanged: !plausibleDesktopScreen,
    profile: {
      ...profile,
      ua: desktopUserAgent(platform, profile.ua),
      screenWidth: screen[0],
      screenHeight: screen[1],
    },
  };
}

/**
 * Build the deterministic CloakBrowser identity flags for a profile.
 *
 * Note: we deliberately do NOT force `--user-agent`. CloakBrowser regenerates
 * a UA from the fingerprint plus the native kernel version so that the UA and
 * UA Client Hints stay internally consistent; a flag-forced UA would desync
 * the two, which is itself a detection signal. We steer only the imported
 * desktop platform; an imported Chrome version must never override the real
 * kernel version because its APIs, renderer, codecs and network behavior do
 * not change with that cosmetic flag.
 */
export function deriveFingerprintFlags(
  profile: Profile, hostCores = availableParallelism(), softwareHost = false, noise = "2", hostOs: string = hostPlatformOs(),
): string[] {
  const flags = [
    `--fingerprint=${profile.fingerprintSeed}`,
    `--fingerprint-screen-width=${profile.screenWidth}`,
    `--fingerprint-screen-height=${profile.screenHeight}`,
  ];
  // An explicit stored platform beats inferring one from the UA. This matters
  // because create.ts stores a BLANK ua on purpose (CloakBrowser derives a
  // coherent one from the seed), which previously meant no platform flag at
  // all — and a browser with no platform flag silently inherits the HOST os.
  // Move that profile to a differently-OS'd box and navigator.platform, the
  // UA-CH brand list and the font set all shift with nothing to explain it.
  const platform = profile.platformOs || platformFromUA(profile.ua);
  if (platform) flags.push(`--fingerprint-platform=${platform}`);
  // An imported account observing a normal browser upgrade is coherent. A
  // forced old version beside a newer kernel is not.
  // Match the browser clock to the proxy's geolocation (resolved at import).
  if (profile.timezone) flags.push(`--fingerprint-timezone=${profile.timezone}`);
  if (profile.locale) flags.push(`--fingerprint-locale=${profile.locale}`);
  // Without it all profiles show the error of this computer's clock. An engine without the switch ignores it.
  if (profile.chromiumRuntime) flags.push(`--fingerprint-clock-offset=${profileClockOffset(profile.fingerprintSeed, platform || hostOs)}`);
  // CloakBrowser's default ~500 MB storage quota is the classic incognito
  // signal, so Google treats the profile as private. Report a real-disk size.
  // The Chromium 155 runtime derives a real-disk quota from its own profile.
  if (!profile.chromiumRuntime) flags.push(`--fingerprint-storage-quota=${100_000 + (profile.fingerprintSeed % 400_000)}`);
  // Without this flag CloakBrowser reports 8 cores for every profile. Chromium 155 draws its own
  // count from the seed and refuses to start with more than this computer has, so a count set on a
  // bigger computer is capped here.
  if (profile.hardware) {
    const cores = profile.chromiumRuntime ? Math.min(profile.hardware.cores, hostCores) : profile.hardware.cores;
    flags.push(`--fingerprint-hardware-concurrency=${cores}`);
  }
  // A computer that draws in software (software-host.ts) shows its true software renderer, as stock
  // Chrome there does, and draws without noise: every stock browser there draws the same canvas, so
  // noise reads as a changed browser. Its profiles differ by text bucket instead (real-variation.ts).
  if (softwareHost && profile.chromiumRuntime) {
    flags.push(CHROMIUM_HOST_GPU_ARG);
    return flags;
  }
  // Without this flag every AliasMode Chromium profile on one computer draws the same canvas
  // and WebGL image, so a site can link them. The noise comes from the profile seed,
  // so each profile keeps its own image on every launch. Version 2 (engine 160) keeps grey
  // pixels grey. `noise` is the build's value (chromiumNoise).
  if (profile.chromiumRuntime) flags.push(`--fingerprint-noise=${noise}`);
  flags.push(...chromiumGpuArgs(profile, process.env, hostOs));
  return flags;
}

/** Render a ProxySpec as a CloakBrowser `--proxy-server` value with inline creds. */
export function proxyServerFlag(profile: Profile): string | null {
  const p = profile.proxy;
  if (!p) return null;
  return `--proxy-server=${proxyUrl(p)}`;
}
