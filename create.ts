/**
 * Build a brand-new profile from scratch (the "New Profile" flow).
 *
 * Unlike AdsPower's multi-tab fingerprint form, the operator does NOT configure
 * the fingerprint by hand: a fresh unique id yields a unique deterministic seed,
 * and CloakBrowser derives a coherent, unique fingerprint + UA from that seed at
 * launch (forcing a separate UA would risk UA/UA-CH desync). The operator only
 * supplies name / folder / proxy / (optional) screen; the initial host timezone
 * is saved without a network lookup. Chromium receives a deterministic launch seed;
 * Firefox receives a complete persisted Camoufox config.
 */

import type { Profile, ProfileEngine, ProxySpec } from "./types.ts";
import { completeProfileFingerprint, createFirefoxProfileConfig, firefoxPersonaOs, normalizeChromiumRuntime, syncFirefoxTimezone } from "./firefox-config.ts";
import { chromiumDeviceScale, defaultChromiumRuntime, hostDisplayScale, hostDisplaySize } from "./aliasmode-chromium.ts";
import { deterministicSeed, FONT_PACK_RELEASE, generateProfileHardware, hostOsRelease, hostPlatformOs, newChromiumIdentity, newProfileGpuIdentity, platformFromUA, switchOff } from "./fingerprint.ts";
import { hostGpu } from "./host-gpu.ts";
import { normalizeProxySpec } from "./proxy.ts";
import { isFirefoxAddonId } from "./extensions.ts";
import { parseStrictCustomNo, parseStrictResolution, parsePlatformOs } from "./parse.ts";

export interface NewProfileInput {
  /** Browser identity engine. Omitted means this computer's default engine. */
  engine?: ProfileEngine;
  /** "aliasmode" (Chromium 160) or "cloakbrowser". Omitted means Chromium 160 where this computer can run it. */
  chromiumRuntime?: string;
  name?: string;
  group?: string;
  /** Account platform: "x.com", "telegram.org", or "" (none). */
  platform?: string;
  username?: string;
  password?: string;
  email?: string;
  emailPassword?: string;
  twofa?: string;
  proxy?: { type?: string; host?: string; port?: string; user?: string; pass?: string } | null;
  /**
   * "1920x1080" / "1920*1080"; empty → this computer's display for Firefox, else a random realistic
   * resolution no smaller than that display.
   */
  screen?: string;
  /** Fingerprint OS override: "windows" | "macos" | "linux". Empty/omitted → host OS. */
  platformOs?: string;
  /** Operator-chosen serial shown in the roster and the browser window title. */
  customNo?: string;
  /** IANA timezone that stays when the proxy changes. Empty/omitted → the proxy's or this computer's. */
  timezone?: string;
  /** BCP-47 language that stays when the proxy changes. Empty/omitted → automatic. */
  locale?: string;
  /** Processor count, e.g. "8". Empty/omitted → automatic. */
  cores?: string;
  /** Save proxy traffic: no images, no autoplay. */
  blockMedia?: boolean;
  notes?: string;
}

type Size = { width: number; height: number };

/**
 * The displays of real computers by system and display scale, in their own pixels, with their share in
 * percent (public browser data of December 2026). The screens of MacBooks are left out: a page can tell
 * that the profile's chip was not sold in that MacBook, but every Mac works with an external display.
 */
const DISPLAYS: Record<"windows" | "macos" | "linux", Record<number, Array<[width: number, height: number, share: number]>>> = {
  windows: {
    1: [[1920, 1080, 27.2], [1366, 768, 8.8], [2560, 1440, 4.2], [1600, 900, 1.4], [1920, 1200, 1], [3440, 1440, 1], [2560, 1080, 0.5], [1440, 900, 0.5]],
    1.25: [[1920, 1080, 20.8], [1920, 1200, 3.2], [2560, 1440, 0.9], [3440, 1440, 0.2]],
    1.5: [[1920, 1080, 9.8], [1920, 1200, 2.8], [2560, 1600, 1.8], [3840, 2160, 1.3], [2560, 1440, 0.3]],
    1.75: [[3840, 2160, 0.2], [2560, 1600, 0.1], [2880, 1800, 0.1]],
    2: [[2880, 1800, 1.2], [2560, 1600, 0.3], [2880, 1920, 0.3], [3840, 2160, 0.2]],
    2.5: [[3840, 2160, 0.3], [3840, 2400, 0.2]],
  },
  macos: {
    1: [[1920, 1080, 7.5], [3440, 1440, 3.1], [2560, 1440, 2.7]],
    2: [[3840, 2160, 3.2], [5120, 2880, 3]],
  },
  linux: {
    1: [[1920, 1080, 28.6], [1366, 768, 3], [1920, 1200, 2.7], [2560, 1440, 1.8], [1600, 900, 1.7], [3840, 2160, 0.9], [3440, 1440, 0.8]],
    1.25: [[1920, 1080, 1.1], [1920, 1200, 0.5], [2560, 1600, 0.5]],
    2: [[2560, 1600, 0.8], [3840, 2160, 0.3]],
  },
};

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join(""); // 8 base36 chars, AdsPower-ish
}

/**
 * This computer's display as a new profile's pages would measure it, or null when unknown.
 * Chromium 155 on Windows reports the stored screen divided by the display scale, as Chrome
 * does there; every other engine reports the stored screen.
 */
export function hostScreenFloor(
  engine: ProfileEngine,
  chromiumRuntime: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): { width: number; height: number } | null {
  const display = hostDisplaySize(env);
  if (!display) return null;
  const hostScale = hostDisplayScale(env);
  const scale = hostScale / (engine === "chromium" ? chromiumDeviceScale(platform, chromiumRuntime, hostScale) : 1);
  return { width: Math.round(display.width / scale), height: Math.round(display.height / scale) };
}

/**
 * A screen for a new profile: a display that people of its system use at this computer's display scale,
 * not smaller than `floor` (this computer's display), or `floor` itself when none is as large. On a
 * smaller screen a maximized window would have to shrink to fit it. A more usual display comes more
 * often, by the square root of its share, so the profiles of one computer still differ.
 * `inPixels`: the profile stores the display's own pixels; otherwise what a page measures.
 */
export function defaultScreen(os: string, floor: Size | null, scale = 1, inPixels = true, random = Math.random): Size {
  const byScale = DISPLAYS[os as keyof typeof DISPLAYS] ?? DISPLAYS.windows;
  const nearest = Object.keys(byScale).map(Number).reduce((best, it) => Math.abs(it - scale) < Math.abs(best - scale) ? it : best);
  const fits = byScale[nearest]!
    .map(([width, height, share]) => ({ width: inPixels ? width : Math.round(width / nearest), height: inPixels ? height : Math.round(height / nearest), weight: Math.sqrt(share) }))
    .filter(({ width, height }) => !floor || (width >= floor.width && height >= floor.height));
  if (!fits.length) return floor!;
  let left = random() * fits.reduce((sum, { weight }) => sum + weight, 0);
  const { width, height } = fits.find(({ weight }) => (left -= weight) < 0) ?? fits[0]!;
  return { width, height };
}

/**
 * The engine of a new profile that names none: AliasMode Chromium on Windows and AliasMode
 * Firefox on macOS and Linux. CloakBrowser profiles on one computer can be linked to each other.
 */
export function defaultProfileEngine(platform: NodeJS.Platform = process.platform): ProfileEngine {
  return platform === "darwin" || platform === "linux" ? "firefox" : "chromium";
}

/** A unique profile id, collision-checked against `exists`. */
export function generateId(exists: (id: string) => boolean): string {
  for (let i = 0; i < 100; i++) {
    const id = randomId();
    if (!exists(id)) return id;
  }
  throw new Error("could not generate a unique profile id");
}

/** This computer's GPU vendor for a new profile, unless the gpu-family switch is off. */
function newProfileGpuVendor(): string | undefined {
  return switchOff("gpu-family") ? undefined : hostGpu()?.vendor;
}

/**
 * The release of this system for a profile made on this computer. On another system a Windows or
 * Mac profile has the fonts and the emoji of the font pack.
 */
function osReleaseHere(platformOs: string): number | undefined {
  return platformOs === hostPlatformOs() ? hostOsRelease() : FONT_PACK_RELEASE[platformOs];
}

/** The identity of an AliasMode Chromium profile with this system, made on this computer. */
function chromiumIdentityHere(platformOs: string, gpuVendor: string | undefined) {
  return newChromiumIdentity(newProfileGpuIdentity(platformOs, hostPlatformOs(), gpuVendor), osReleaseHere(platformOs));
}

/** Changes the system of a Chromium profile. The stored release is one of the old system, so the new one gets its own. */
export function changeSystem(profile: Profile, platformOs: string): void {
  if (profile.identity?.gpuCatalogue === 2 && platformOs !== profile.platformOs) {
    const { osRelease: _old, ...identity } = profile.identity;
    const osRelease = osReleaseHere(platformOs || platformFromUA(profile.ua) || hostPlatformOs());
    profile.identity = { ...identity, ...(osRelease ? { osRelease } : {}) };
  }
  profile.platformOs = platformOs;
}

/** `gpuVendor` is this computer's GPU vendor: a new profile claims a GPU of that vendor where it can. */
export function buildNewProfile(
  input: NewProfileInput,
  exists: (id: string) => boolean,
  seedFor: (id: string) => number = deterministicSeed,
  gpuVendor = newProfileGpuVendor(),
): Profile {
  const id = generateId(exists);
  const seed = seedFor(id);

  const proxy: ProxySpec | null = normalizeProxySpec(input.proxy);

  // A named Chromium runtime implies Chromium. A CloakBrowser profile stores no runtime.
  const engine = input.engine ?? (input.chromiumRuntime ? "chromium" : defaultProfileEngine());
  if (engine !== "chromium" && engine !== "firefox") throw new Error("unsupported profile engine");
  const chromiumRuntime = input.chromiumRuntime
    ? normalizeChromiumRuntime(input.chromiumRuntime, engine)
    : engine === "chromium" ? defaultChromiumRuntime() : undefined;
  const screen = (input.screen || "").trim();
  // A real Firefox reports the display it runs on, and its window then fits that display.
  const display = hostScreenFloor(engine, chromiumRuntime);
  const platformOs = parsePlatformOs(input.platformOs) ?? hostPlatformOs();
  const scale = hostDisplayScale();
  const selected = screen ? parseStrictResolution(screen) : engine === "firefox" && display ? display
    : defaultScreen(platformOs, display, scale, engine === "chromium" && chromiumDeviceScale(process.platform, chromiumRuntime, scale) === scale);
  const firefox = engine === "firefox"
    ? createFirefoxProfileConfig(selected.width, selected.height, platformOs, seed, gpuVendor, hostGpu()?.name)
    : undefined;
  const identity = chromiumRuntime ? chromiumIdentityHere(platformOs, gpuVendor) : undefined;
  const firefoxUa = firefox?.config["navigator.userAgent"];
  const firefoxScreenWidth = firefox?.config["screen.width"];
  const firefoxScreenHeight = firefox?.config["screen.height"];
  const firefoxTimezone = firefox?.config.timezone;

  return completeProfileFingerprint({
    id,
    engine,
    ...(chromiumRuntime ? { chromiumRuntime } : {}),
    ...(identity ? { identity } : {}),
    ...(engine === "chromium" && !chromiumRuntime ? { hardware: generateProfileHardware(seed) } : {}),
    ...(firefox ? { firefox } : {}),
    accId: "",
    name: (input.name || "").trim() || id, // AdsPower auto-names blank profiles after the id
    group: (input.group || "").trim(),
    platform: (input.platform || "").trim(),
    username: (input.username || "").trim(),
    password: input.password || "",
    email: (input.email || "").trim(),
    emailPassword: input.emailPassword || "",
    twofa: (input.twofa || "").trim(),
    ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
    proxy,
    customNo: parseStrictCustomNo(input.customNo),
    ua: typeof firefoxUa === "string" ? firefoxUa : "", // Firefox's UA is generated with its persisted Camoufox config
    // ...but the platform must be pinned, or a blank UA means no
    // --fingerprint-platform flag and the browser inherits whatever host it
    // happens to run on — a silent identity change on a move between boxes.
    // An explicit operator choice wins; otherwise fall back to the host OS.
    platformOs,
    timezone: typeof firefoxTimezone === "string" ? firefoxTimezone : Intl.DateTimeFormat().resolvedOptions().timeZone,
    screenWidth: typeof firefoxScreenWidth === "number" ? firefoxScreenWidth : selected.width,
    screenHeight: typeof firefoxScreenHeight === "number" ? firefoxScreenHeight : selected.height,
    fingerprintSeed: seed,
    cookies: [],
    seeded: false,
  });
}

/**
 * "New identity": the profile with the fingerprint a new profile on the same system, engine and
 * runtime gets: a random seed that `taken` does not use, a new screen and new hardware. Its
 * cookies, display scale, stored identity and measured or imported fingerprints go; the GPU decision
 * is made again on this computer. Name, folder, proxy, login
 * details, notes, tags and extensions stay.
 */
export function freshIdentity(
  profile: Profile,
  taken: (seed: number) => boolean = () => false,
  gpuVendor = newProfileGpuVendor(),
): Profile {
  let seed: number;
  do seed = crypto.getRandomValues(new Uint32Array(1))[0]!;
  while (seed === 0 || seed === profile.fingerprintSeed || taken(seed));
  const engine = profile.engine ?? "chromium";
  const fresh = buildNewProfile({
    engine,
    ...(engine === "chromium" ? { chromiumRuntime: profile.chromiumRuntime ?? "cloakbrowser" } : {}),
    platformOs: engine === "firefox" ? firefoxPersonaOs(profile) : profile.platformOs,
  }, () => false, () => seed, gpuVendor);
  // The stored identity goes too: the new one takes this computer's GPU decision, as a new profile does.
  const { displayScale: _scale, fpObserved: _observed, fpExpected: _expected, fpVerdict: _verdict, hardware, identity: _identity, ...kept } = profile;
  const next: Profile = {
    ...kept,
    // The old identity's language, never this computer's.
    locale: completeProfileFingerprint(profile).locale,
    ...(fresh.firefox ? { firefox: fresh.firefox, ua: fresh.ua, platformOs: fresh.platformOs } : {}),
    // Without stored hardware, the engine draws it from the seed.
    ...(hardware && fresh.hardware ? { hardware: fresh.hardware } : {}),
    ...(fresh.identity ? { identity: fresh.identity } : {}),
    screenWidth: fresh.screenWidth,
    screenHeight: fresh.screenHeight,
    fingerprintSeed: seed,
    cookies: [],
    seeded: false,
  };
  if (next.firefox) {
    // The fresh config carries this computer's timezone; keep the old identity's.
    const { timezone: _host, ...config } = next.firefox.config;
    const oldTimezone = profile.firefox?.config.timezone;
    const timezone = profile.timezone || (typeof oldTimezone === "string" ? oldTimezone : "");
    next.firefox = { ...next.firefox, config: { ...config, ...(timezone ? { timezone } : {}) } };
  }
  return completeProfileFingerprint(next);
}

/**
 * A new imported profile that names no browser, as AdsPower and other tools export it, gets the
 * browser of every other new profile on this computer. It keeps its screen, system, seed and
 * timezone. Chrome extensions need Chromium.
 */
export function withDefaultBrowser(profile: Profile, gpuVendor = newProfileGpuVendor()): Profile {
  const engine = profile.engine ?? (profile.extensions?.some((id) => !isFirefoxAddonId(id)) ? "chromium" : defaultProfileEngine());
  if (engine === "chromium") {
    const chromiumRuntime = defaultChromiumRuntime();
    const identity = chromiumRuntime
      ? chromiumIdentityHere(parsePlatformOs(profile.platformOs) ?? platformFromUA(profile.ua) ?? hostPlatformOs(), gpuVendor)
      : undefined;
    return { ...profile, engine, ...(chromiumRuntime ? { chromiumRuntime } : {}), ...(identity ? { identity } : {}) };
  }
  const platformOs = parsePlatformOs(profile.platformOs) ?? hostPlatformOs();
  const firefox = createFirefoxProfileConfig(profile.screenWidth, profile.screenHeight, platformOs, profile.fingerprintSeed, gpuVendor, hostGpu()?.name);
  const { "navigator.userAgent": ua, "screen.width": width, "screen.height": height, timezone } = firefox.config;
  const imported: Profile = {
    ...profile,
    engine,
    firefox,
    platformOs,
    ua: typeof ua === "string" ? ua : "",
    screenWidth: typeof width === "number" ? width : profile.screenWidth,
    screenHeight: typeof height === "number" ? height : profile.screenHeight,
    timezone: profile.timezone || (typeof timezone === "string" ? timezone : Intl.DateTimeFormat().resolvedOptions().timeZone),
  };
  syncFirefoxTimezone(imported);
  return completeProfileFingerprint(imported);
}
