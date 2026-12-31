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
import { defaultChromiumRuntime, hostDisplayScale, hostDisplaySize, pixelRatioOf } from "./aliasmode-chromium.ts";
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

const displaysOf = (os: string) => DISPLAYS[os as keyof typeof DISPLAYS] ?? DISPLAYS.windows;

/** The displays listed for a system at the listed scale that is nearest to `scale`. */
function displaysAt(os: string, scale: number): Array<[width: number, height: number, share: number]> {
  const byScale = displaysOf(os);
  const nearest = Object.keys(byScale).map(Number).reduce((best, it) => Math.abs(it - scale) < Math.abs(best - scale) ? it : best);
  return byScale[nearest]!;
}

/**
 * A display that people of this system use at `scale`, in its own pixels, not smaller than `floor`; for another
 * system from 90% of it. On a much smaller screen a maximized window would have to shrink to fit it, and a
 * MacBook would leave a Windows profile 1920x1080 only. When none is as large: `floor` itself
 * for a profile of this computer's `own` system, else one of the highest, for no Windows computer has the
 * screen of a MacBook. A more usual display comes more often, by the square root of its share, so the
 * profiles of one computer still differ.
 */
export function defaultScreen(os: string, scale: number, floor: Size | null, own: boolean, random = Math.random): Size {
  const all = displaysAt(os, scale).map(([width, height, share]) => ({ size: { width, height }, weight: Math.sqrt(share) }));
  const least = own ? 1 : 0.9;
  const fits = all.filter(({ size }) => !floor || (size.width >= floor.width * least && size.height >= floor.height * least));
  if (!fits.length && own) return floor!;
  const highest = Math.max(...all.map(({ size }) => size.height));
  const usual = fits.length ? fits : all.filter(({ size }) => size.height === highest);
  let left = random() * usual.reduce((sum, { weight }) => sum + weight, 0);
  return (usual.find(({ weight }) => (left -= weight) < 0) ?? usual[0]!).size;
}

/**
 * The screen that a new profile stores. A real Firefox reports the display it runs on, so a Firefox profile
 * of this computer's own system does too; every other profile gets a usual display of its system.
 * AliasMode Chromium on Windows stores the display's own pixels, and its first open there keeps the scale;
 * every other profile stores what its pages measure.
 */
export function newProfileScreen(
  os: string,
  engine: ProfileEngine,
  chromiumRuntime: string | undefined,
  host: string = hostPlatformOs(),
  display = hostDisplaySize(),
  hostScale = hostDisplayScale(),
  random = Math.random,
): Size {
  const own = os === host;
  const { drawn, scale, stored } = screenScales(os, chromiumRuntime, host, display, hostScale);
  const floor = display && { width: display.width / drawn * scale, height: display.height / drawn * scale };
  const { width, height } = own && engine === "firefox" && floor ? floor : defaultScreen(os, scale, floor, own, random);
  return { width: stored(width), height: stored(height) };
}

/** The scales of a new profile's screen on this computer, and how one side of a display is stored. */
function screenScales(os: string, chromiumRuntime: string | undefined, host: string, display: Size | null | undefined, hostScale: number) {
  // This many pixels of the display make one pixel of a page.
  const drawn = host === "windows" ? pixelRatioOf(os, hostScale, display?.height ?? 0) : hostScale;
  // On a Mac or Linux computer the engine gives a Chromium profile of another system a pixel ratio of its own.
  const scale = chromiumRuntime && os !== host && host !== "windows" ? 1 : drawn;
  const stored = (pixels: number) => Math.round(chromiumRuntime && host === "windows" ? pixels : pixels / scale);
  return { drawn, scale, stored };
}

/** The share of the listed display that a profile's stored screen is; 1 for a screen that is not listed. */
export function screenShare(
  profile: Pick<Profile, "platformOs" | "chromiumRuntime" | "screenWidth" | "screenHeight">,
  host: string = hostPlatformOs(),
  display = hostDisplaySize(),
  hostScale = hostDisplayScale(),
): number {
  const os = profile.platformOs || host;
  const { scale, stored } = screenScales(os, profile.chromiumRuntime, host, display, hostScale);
  return displaysAt(os, scale).find(([width, height]) => stored(width) === profile.screenWidth && stored(height) === profile.screenHeight)?.[2] ?? 1;
}

/**
 * The scale that a stored screen keeps from its first open on a Windows computer, whose display has this
 * scale and number of lines. People use 1366x768 at 100% only. A size that is not listed is this computer's
 * own display or, when smaller, one that another tool exported, and pages measured that at 100%.
 */
export function usualScale(os: string, { width, height }: Size, scale: number, lines: number): number {
  const used = Object.entries(displaysOf(os)).filter(([, sizes]) => sizes.some(([w, h]) => w === width && h === height)).map(([it]) => Number(it));
  return used.length ? Math.min(scale, Math.max(...used)) : height < lines ? 1 : scale;
}

/**
 * A screen as pages measured it, as another tool exports it and a CloakBrowser profile stores it: 1536x864
 * is a 1920x1080 display at 125%. AliasMode Chromium stores that display, so its pages measure 1536x864 again.
 */
function displayBehind(os: string, screenWidth: number, screenHeight: number): Pick<Profile, "screenWidth" | "screenHeight" | "displayScale"> {
  const all = Object.entries(displaysOf(os)).flatMap(([scale, sizes]) => sizes.map(([width, height, share]) => ({ scale: Number(scale), width, height, share })));
  const behind = all.filter(({ scale, width, height }) => Math.abs(screenWidth * scale - width) < scale && Math.abs(screenHeight * scale - height) < scale)
    .sort((a, b) => b.share - a.share)[0];
  if (!behind || all.some(({ width, height }) => width === screenWidth && height === screenHeight)) return { screenWidth, screenHeight };
  return { screenWidth: behind.width, screenHeight: behind.height, displayScale: behind.scale };
}

/**
 * The engine of a new profile that names none: AliasMode Chromium on Windows and AliasMode
 * Firefox on macOS and Linux. CloakBrowser profiles on one computer can be linked to each other.
 * A Linux profile is Firefox everywhere: in Chromium it draws the emoji of the computer's own system.
 */
export function defaultProfileEngine(platform: NodeJS.Platform = process.platform, platformOs?: string | null): ProfileEngine {
  return platform === "darwin" || platform === "linux" || platformOs === "linux" ? "firefox" : "chromium";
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
  const platformOs = parsePlatformOs(input.platformOs) ?? hostPlatformOs();
  const engine = input.engine ?? (input.chromiumRuntime ? "chromium" : defaultProfileEngine(undefined, platformOs));
  if (engine !== "chromium" && engine !== "firefox") throw new Error("unsupported profile engine");
  const chromiumRuntime = input.chromiumRuntime
    ? normalizeChromiumRuntime(input.chromiumRuntime, engine)
    : engine === "chromium" ? defaultChromiumRuntime() : undefined;
  const screen = (input.screen || "").trim();
  const selected = screen ? parseStrictResolution(screen) : newProfileScreen(platformOs, engine, chromiumRuntime);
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
  const engine = profile.engine ?? (profile.extensions?.some((id) => !isFirefoxAddonId(id)) ? "chromium" : defaultProfileEngine(undefined, parsePlatformOs(profile.platformOs) ?? platformFromUA(profile.ua)));
  if (engine === "chromium") {
    const chromiumRuntime = defaultChromiumRuntime();
    if (!chromiumRuntime) return { ...profile, engine };
    const platformOs = parsePlatformOs(profile.platformOs) ?? platformFromUA(profile.ua) ?? hostPlatformOs();
    const identity = chromiumIdentityHere(platformOs, gpuVendor);
    return { ...profile, ...displayBehind(platformOs, profile.screenWidth, profile.screenHeight), engine, chromiumRuntime, ...(identity ? { identity } : {}) };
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
