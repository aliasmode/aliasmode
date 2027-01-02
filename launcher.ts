/**
 * CloakBrowser process launcher.
 *
 * One browser process per profile, each with its own persistent user-data
 * dir and remote-debugging port — the same one-process-per-profile model
 * AdsPower uses, which keeps automation debug-port-based teardown working.
 *
 * Launch is read-only with respect to identity: proxy, fingerprint seed, UA,
 * and screen come straight from the store. Imported cookies fill gaps in the
 * persistent browser state without replacing cookies changed by the browser.
 */

import { execFileSync } from "node:child_process";
import { basename, dirname, join, resolve, sep } from "node:path";
import {
  closeSync,
  copyFileSync,
  fsyncSync,
  mkdirSync,
  openSync,
  rmSync,
  existsSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  statSync,
  statfsSync,
} from "node:fs";
import { lstat, readdir, rm } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { dlopen, ptr } from "bun:ffi";
import type { CookieRecord, LaunchInfo, LaunchPersona, Profile, ProxySpec } from "./types.ts";
import type { ProfileStore } from "./store.ts";
import { clockError } from "./clock.ts";
import { lookupProxyExitLocation, profileGeolocation, type ExitLocation, type ProfileGeolocation } from "./geoip.ts";
import { proxyId } from "./proxy-pool.ts";
import { canonicalTimezone, localeAfterProxyExit } from "./profile-locale.ts";
import type { AutofillBridge } from "./autofill-bridge.ts";
import { usualScale } from "./create.ts";
import { AUTOFILL_EXTENSION_REVISION, autofillExtensionDir } from "./autofill-extension.ts";
import { extensionNeedsDeveloperMode, isFirefoxAddonId } from "./extensions.ts";
import { allocatePort, closedLoopbackPorts } from "./ports.ts";
import {
  CHROMIUM_HOST_GPU_ARG, chromiumGpuCatalogueArgs, chromiumMediaArgs, chromiumOsReleaseArgs, deriveFingerprintFlags, FONT_PACK_RELEASE, isMobileUserAgent, launchWindow,
  platformFromUA, proxyServerFlag,
} from "./fingerprint.ts";
export { isMobileUserAgent } from "./fingerprint.ts";
import { startProxyRelay, type ProxyRelay } from "./proxy-relay.ts";
import type { SearchProviderBootstrapOptions, SearchProviderSetupResult } from "./search-provider.ts";
import { assertSafeProfileId } from "./profile-id.ts";
import { dpapiKeysReadable, localStateDpapiKey } from "./dpapi.ts";
import { captureFingerprint, recordCapture } from "./fingerprint-capture.ts";
import { openChromiumPages } from "./cdp.ts";
import type { FingerprintSample } from "./diagnose.ts";
import { claimedScreenArea, watchWindowFit } from "./window-fit.ts";
import { applySessionToEndpoint, bundleTabUrls, canonicalUserPageUrl, parseCapturedSessionBundle, readSessionInSubprocess, sessionCaptureSeed, SessionRestoreError, telegramHomeClient } from "./session.ts";
import { resolvePlaywrightRuntime, runPlaywrightWorker } from "./playwright-runtime.ts";
import { callFirefoxOwner, closeFirefoxOwner, firefoxEndpoint, FirefoxOwnerError, forgetFirefoxOwner, reserveFirefoxOwner, startFirefoxOwner, firefoxOwnerExitLine, type FirefoxOwner } from "./firefox-runtime.ts";
import { matchFirefoxProcesses } from "./firefox-lifecycle.ts";
import { isDeepStrictEqual } from "node:util";
import {
  completeProfileFingerprint, FIREFOX_RUNTIME_VERSION, firefoxLaunchConfig, firefoxPersonaOs, hostPersonaOs, firefoxStartupPrefs, intelMacGraphicsVendor,
  type MacGraphicsVendor, syncFirefoxTimezone, SITE_CACHE_CAP_BYTES,
} from "./firefox-config.ts";
import {
  chromiumFontconfigFile, ensureFirefoxFontPack, firefoxFontPackFor, firefoxFontPackPrefs, pruneFirefoxFontPacks,
  type FirefoxFontPack,
} from "./firefox-fonts.ts";
import { realProgramPath, renameWhenUnlocked, sha256FileCached, windowsSystemTool } from "./browser-install.ts";
import { chromiumTextBucketArgs, chromiumTextCurveArgs, firefoxTextBucketPrefs, personaText, textBucket, writeTextBucketFontconfig, type TextBucket } from "./real-variation.ts";
import { HEADLESS_DRAWING_ENV, headlessDrawingArgs, type EngineKind } from "./software-host.ts";
import { WINDOWS_AUTOFILL_CHECKS } from "./chromium-features.ts";
import {
  ALIASMODE_CHROMIUM_EXECUTABLE_SHA256,
  ALIASMODE_CHROMIUM_WEBRTC_IP,
  ALIASMODE_CHROMIUM_KEEP_ALIVE,
  ALIASMODE_CHROMIUM_WINDOW_LABEL,
  chromiumComponentsDir,
  chromiumNoise,
  cloakBrowserExecutableSha256,
  ensureAliasmodeChromium,
  ensureCloakBrowser,
  hostDisplayAvail,
  hostDisplayScale,
  hostDisplaySize,
  pixelRatioOf,
  pruneBrowserRuntimes,
  pruneSharedDownloads,
  shareChromiumComponents,
  sharedDownloadsDir,
  supportsChromium155Host,
} from "./aliasmode-chromium.ts";

// Chromium ignores inline user:pass@ on --proxy-server. Rather than an MV3 extension answering
// onAuthRequired (whose service worker can't answer reliably during a page-load burst), the browser
// uses a loopback HTTP relay for every HTTP and SOCKS5 proxy. The relay injects HTTP auth or performs
// SOCKS5 itself, so behavior does not depend on the packaged kernel's native SOCKS patch level and
// proxy credentials never appear in the browser command line. It also reaches the proxy through this
// computer's proxy software when a direct connection fails, as the proxy check does.
/** Proxied profiles keep WebRTC on the proxy; direct ones stay on the default route (a system VPN). */
function webRtcPolicy(profile: Profile): string {
  return profile.proxy ? "disable_non_proxied_udp" : "default_public_interface_only";
}

function needsProxyRelay(profile: Profile): boolean {
  return profile.proxy?.type === "socks5" || profile.proxy?.type === "http";
}

const SEARCH_PROVIDER_BOOTSTRAP_REVISION = 2;
const SEARCH_PROVIDER_BOOTSTRAP_MARKER = `.aliasmode-search-bootstrap-v${SEARCH_PROVIDER_BOOTSTRAP_REVISION}`;
const CLOUD_SESSION_AUTHORITY_MARKER = ".aliasmode-cloud-session-authority-v1";
/** Holds the token of the last New identity this computer applied to the profile's data folder. */
const NEW_IDENTITY_MARKER = ".aliasmode-new-identity";
/** App folders that can sit in the profile data root (see profileDataPaths). No profile may use their name. */
const RESERVED_DATA_DIRS = new Set(["cloud-cache"]);
const UNGOOGLED_FIRST_RUN_URL = "chrome://ungoogled-first-run/";
const NATIVE_SESSION_ARTIFACTS = [
  "Default/Sessions",
  "Default/Current Session",
  "Default/Current Tabs",
  "Default/Last Session",
  "Default/Last Tabs",
];

function writeFirefoxStartupPage(userDataDir: string, restoreLastSession: boolean): void {
  const path = join(userDataDir, "user.js");
  const existing = existsSync(path) ? readFileSync(path, "utf8") : "";
  const preserved = existing
    .replace(/^user_pref\("browser\.(?:startup\.page|sessionstore\.privacy_level)",\s*\d+\);\s*$/gm, "")
    .trimEnd();
  // The engine default (2) never saves session cookies, so a restored session came back
  // without them. Stock Firefox (0) keeps them, as Chromium does with --restore-last-session.
  writeFileSync(
    path,
    `${preserved}${preserved ? "\n" : ""}user_pref("browser.sessionstore.privacy_level", 0);\n` +
      `user_pref("browser.startup.page", ${restoreLastSession ? 3 : 0});\n`,
  );
}

/** Firefox's mozLz4 file: "mozLz40\0", the decoded size, then one LZ4 block. */
export function decodeMozLz4(file: Buffer): Buffer {
  if (file.length < 12 || file.toString("latin1", 0, 8) !== "mozLz40\0") throw new Error("not a mozLz4 file");
  const out = Buffer.alloc(file.readUInt32LE(8));
  let input = 12;
  let output = 0;
  const length = (value: number) => {
    if (value < 15) return value;
    let byte: number;
    do { byte = file[input++]!; value += byte; } while (byte === 255);
    return value;
  };
  while (input < file.length) {
    const token = file[input++]!;
    const literals = length(token >> 4);
    if (input + literals > file.length || output + literals > out.length) throw new Error("corrupt mozLz4 block");
    file.copy(out, output, input, input + literals);
    input += literals;
    output += literals;
    if (input >= file.length) break;
    const offset = file.readUInt16LE(input);
    input += 2;
    const match = length(token & 15) + 4;
    if (offset === 0 || offset > output || output + match > out.length) throw new Error("corrupt mozLz4 block");
    for (const end = output + match; output < end; output++) out[output] = out[output - offset]!;
  }
  return out.subarray(0, output);
}

const FIREFOX_SESSION_FILES = [
  "sessionstore.jsonlz4",
  "sessionstore-backups/recovery.jsonlz4",
  "sessionstore-backups/recovery.baklz4",
  "sessionstore-backups/previous.jsonlz4",
];

/**
 * Whether Firefox's native restore would reopen a web page, read from the first session file in
 * Firefox's own order; null when none is readable. A window that ended because its last tab closed
 * (a script closing every page does this) comes back only as an empty new-tab page. The Playwright
 * launch never sees that page, so every later open waited for the owner until it timed out.
 */
function firefoxSessionRestoresPage(userDataDir: string): boolean | null {
  for (const file of FIREFOX_SESSION_FILES) {
    let session: any;
    try { session = JSON.parse(decodeMozLz4(readFileSync(join(userDataDir, file))).toString("utf8")); } catch { continue; }
    const windows: any[] = Array.isArray(session?.windows) ? session.windows : [];
    return windows.some((window) => !window?._maybeDontRestoreTabs && Array.isArray(window.tabs) && window.tabs.some((tab: any) => {
      const entries: any[] = Array.isArray(tab?.entries) ? tab.entries : [];
      return !!canonicalUserPageUrl(entries[(Number(tab.index) || entries.length) - 1]?.url);
    }));
  }
  return null;
}

/**
 * Session cookies (no expiry) from the newest session file. Firefox keeps them only there and
 * restores them only with startup page 3, so a launch with page 0 opened logged out of every
 * site that uses them. Container, private and partitioned cookies are left out.
 */
function firefoxSessionCookies(userDataDir: string): CookieRecord[] {
  const files = FIREFOX_SESSION_FILES
    .flatMap((file) => { try { return [{ path: join(userDataDir, file), mtime: statSync(join(userDataDir, file)).mtimeMs }]; } catch { return []; } })
    .sort((a, b) => b.mtime - a.mtime);
  for (const { path } of files) {
    let session: any;
    try { session = JSON.parse(decodeMozLz4(readFileSync(path)).toString("utf8")); } catch { continue; }
    const cookies: any[] = Array.isArray(session?.cookies) ? session.cookies : [];
    return cookies.flatMap((cookie): CookieRecord[] => {
      const origin = cookie?.originAttributes ?? {};
      if (typeof cookie?.name !== "string" || !cookie.name || typeof cookie.value !== "string" || typeof cookie.host !== "string"
        || origin.userContextId || origin.privateBrowsingId || origin.partitionKey || origin.firstPartyDomain) return [];
      return [{
        name: cookie.name, value: cookie.value, domain: cookie.host,
        path: typeof cookie.path === "string" && cookie.path ? cookie.path : "/",
        ...(cookie.secure ? { secure: true } : {}),
        ...(cookie.httponly ? { httpOnly: true } : {}),
        ...(cookie.sameSite === 1 ? { sameSite: "Lax" as const } : cookie.sameSite === 2 ? { sameSite: "Strict" as const } : {}),
      }];
    });
  }
  return [];
}

function supportsFirefoxHost(platform: NodeJS.Platform, arch: string): boolean {
  return (platform === "darwin" && (arch === "arm64" || arch === "x64"))
    || (platform === "linux" && arch === "x64")
    || (platform === "win32" && arch === "x64");
}

async function readMacGraphicsVendor(): Promise<MacGraphicsVendor | undefined> {
  try {
    const child = Bun.spawn(["/usr/sbin/system_profiler", "SPDisplaysDataType", "-json"], { stdout: "pipe", stderr: "ignore", timeout: 15_000 });
    return intelMacGraphicsVendor(await new Response(child.stdout).text());
  } catch {
    return undefined;
  }
}

function firefoxHelperBinaryPaths(binaryPath: string): string[] {
  if (process.platform !== "darwin") return [];
  const helper = (app: string, executable: string) => join(dirname(binaryPath), app, "Contents", "MacOS", executable);
  return [
    helper("plugin-container.app", "plugin-container"),
    // Headed windows start a GPU process; media playback starts the media plugin helper.
    helper("gpu-helper.app", "AliasMode GPU Helper"),
    helper("media-plugin-helper.app", "AliasMode Media Plugin Helper"),
  ];
}

/** Which pinned executable a profile launches. */
type BinaryKind = "chromium" | "firefox" | "aliasmode";

function binaryKind(profile: Profile): BinaryKind {
  return profile.engine === "firefox" ? "firefox" : profile.chromiumRuntime ?? "chromium";
}

export type BrowserLaunchFailure =
  | "preflight"
  | "mode_conflict"
  | "binary_verification"
  | "profile_directory"
  | "relay_setup"
  | "process_spawn"
  | "cdp_readiness";

const PROXY_TIMEZONE_WARNING = "This profile shows your computer's timezone because the proxy location lookup failed. Set a timezone in the profile settings.";

const PREFLIGHT_GUIDANCE = {
  chromium_setup: "Chrome runtime approval is missing or invalid. Run bun cli.ts setup, then restart AliasMode.",
  firefox_setup: "Firefox runtime approval is missing or invalid. Run bun cli.ts setup, then restart AliasMode.",
  proxy_invalid: "Saved proxy settings are invalid. Edit or clear this profile's proxy.",
  proxy_https_auth: "Authenticated HTTPS proxies are unsupported. Use HTTP or SOCKS5.",
  persona_mobile: "This profile has a mobile user agent. Use a desktop browser profile.",
  persona_unsupported: "This profile's user agent has no recognized desktop platform. Check its saved browser identity.",
  firefox_configuration: "The saved Firefox configuration is missing or incompatible with this runtime. Use a matching AliasMode runtime and profile export.",
  firefox_host: "Firefox requires macOS, Linux x64, or Windows x64.",
  firefox_arguments: "Firefox profiles cannot use Chromium launch arguments.",
  firefox_fonts_download: "The fonts for this profile's operating system could not be downloaded. Check your internet connection, then open the profile again.",
  cloakbrowser_download: "CloakBrowser could not be downloaded. Check your internet connection, then open the profile again.",
  chromium155_host: "AliasMode Chromium requires Windows x64, macOS, or Linux x64.",
  chromium_sandbox: "This Linux computer blocks the Chrome sandbox. Run the AliasMode install command again. It asks for your password once to allow Chrome.",
  chromium155_download: "AliasMode Chromium could not be downloaded. Check your internet connection, then open the profile again.",
  stored_identity: "The saved browser launch does not match this profile's current identity. Close the existing browser, then reopen the profile.",
  profile_missing: "This profile is not on this computer. Refresh the profile list, then open it again.",
  profile_changed: "This profile's settings changed while it was opening. Open it again.",
  browser_unresponsive: "This profile's browser is still running but does not answer. Close the profile in AliasMode, then open it again.",
  firefox_unresponsive: "The Firefox browser stopped answering while the profile was opening. Open the profile again.",
  browser_ended: "The browser closed right after it started. Antivirus or other security software may have stopped it. Allow AliasMode there, then open the profile again.",
  unexpected: "AliasMode could not open this profile because of an unexpected error. The app log names it in the line \"rejected before launch\".",
  cookie_key_unreadable: "AliasMode did not open this profile. This Windows account cannot read its saved cookies " +
    "(they were saved on another computer or Windows account, or before a Windows password reset), and opening it would delete them. " +
    "A copy is in the cookie-backups folder inside the profile's folder. Open the profile on the computer and Windows account that saved it, " +
    "or delete the Local State file in the profile's folder to open it here and log in again.",
} as const;

const CANCELLED_START_GRACE_MS = 10_000;
/** How long a start still waits for an answer after the browser's first process ended. */
const EXITED_START_GRACE_MS = 15_000;
/** The same after a clean exit: Chrome on Windows, run as administrator, goes on in a second process. */
const HANDED_OVER_START_GRACE_MS = 60_000;

type PreflightReason = keyof typeof PREFLIGHT_GUIDANCE;

/** A refusal inside start() whose reason the user sees; start() turns it into a BrowserLaunchError. */
class LaunchRefusal extends Error {
  constructor(readonly reason: PreflightReason, message: string) {
    super(message);
  }
}

/** Closed, public-safe browser launch failure. Never attach a raw cause. */
export class BrowserLaunchError extends Error {
  override readonly name = "BrowserLaunchError";

  constructor(readonly failure: BrowserLaunchFailure, readonly preflightReason?: PreflightReason) {
    super(`browser_launch/${failure} (failed)`);
  }

  get guidance(): string | undefined {
    return this.preflightReason ? PREFLIGHT_GUIDANCE[this.preflightReason] : undefined;
  }
}

/** The profile was closed before its browser finished opening. */
export class LaunchCancelled extends Error {
  override readonly name = "LaunchCancelled";
  constructor() { super("The browser was closed while it was opening."); }
}

/** Lets a close end an open in progress instead of waiting for it. */
export class OpenCancel {
  readonly startedAt = Date.now();
  cancelledAt = 0;
  private reject!: (error: LaunchCancelled) => void;
  private readonly signal = new Promise<never>((_, reject) => { this.reject = reject; });
  /** Aborts when a cancelled browser had its time to start and close cleanly, and must be ended instead. */
  readonly overdue = new AbortController();
  constructor() { this.signal.catch(() => {}); }
  get cancelled(): boolean { return this.cancelledAt > 0; }
  cancel(): void {
    if (this.cancelled) return;
    this.cancelledAt = Date.now();
    this.reject(new LaunchCancelled());
    setTimeout(() => this.overdue.abort(), CANCELLED_START_GRACE_MS).unref?.();
  }
  check(): void { if (this.cancelled) throw new LaunchCancelled(); }
  /** `work` runs on after a cancel; its late result is ignored. */
  race<T>(work: Promise<T>): Promise<T> {
    work.catch(() => {});
    return Promise.race([this.signal, work]);
  }
}

export interface SpawnedProcess {
  pid: number;
  kill(): void;
  /** Linux-only dedicated process-group ownership captured at spawn. */
  processGroupId?: number;
  rootStartTime?: string;
  /**
   * Resolves with a human-readable reason once the spawner can PROVE the browser
   * never started (e.g. the Windows session helper exited nonzero because nobody is
   * logged in), or null when the spawn looks healthy / cannot be judged.
   *
   * Load-bearing for diagnosis: without it every spawn-side outage — no interactive
   * session, an unregistrable scheduled task, a missing helper — surfaces only as an
   * indistinguishable "CDP endpoint not ready within 60000ms" a full minute later,
   * which is how a fleet-wide launch failure can look identical to a slow browser.
   * Never rejects.
   */
  spawnFailed?: Promise<string | null>;
  /** The exit code of a browser that ended, once it had time to answer from another process. */
  ended?: Promise<number>;
}

export type SpawnFn = (binary: string, args: string[], env?: Record<string, string>) => SpawnedProcess;

/**
 * AliasMode Chromium is built without Google API keys, so its first tab showed a "Google API keys
 * are missing" bar that stock Chrome never shows (the page 56 px shorter). With these values, as
 * Chromium's API key documentation gives, the bar stays away. CloakBrowser shows no such bar.
 */
export const ALIASMODE_CHROMIUM_ENV: Readonly<Record<string, string>> = {
  GOOGLE_API_KEY: "no", GOOGLE_DEFAULT_CLIENT_ID: "no", GOOGLE_DEFAULT_CLIENT_SECRET: "no",
};
/**
 * The TZ of a profile's browser on Linux and macOS: the profile's zone. The engines give page scripts
 * that zone, but the times the browser makes with the C library follow TZ (document.lastModified, say).
 * Windows has no such variable. Undefined for a zone this computer has no file of: the C library would
 * then use UTC.
 */
export function browserTimezone(timezone: string | undefined, platform: NodeJS.Platform, exists: (path: string) => boolean = existsSync): string | undefined {
  const zone = canonicalTimezone(timezone);
  return platform !== "win32" && zone && exists(`/usr/share/zoneinfo/${zone}`) ? zone : undefined;
}
export type FetchFn = (url: string) => Promise<{ ok: boolean; json(): Promise<any> }>;
export type LaunchNavigator = (ws: string, urls: string[], replacePages?: boolean) => Promise<void>;
export interface BrowserProcessIdentity {
  profileId: string;
  debugPort: number;
  userDataDir: string;
  binaryPath: string;
}
/** Exact process scan: null means the OS scan itself was inconclusive. */
export type OwnedBrowserProcessFinder = (identity: BrowserProcessIdentity) => Promise<number[] | null>;
/** Best-effort omnibox-provider setup in the running managed browser. */
export type SearchProviderEnsurer = (
  options: SearchProviderBootstrapOptions,
) => Promise<SearchProviderSetupResult>;
/** Add missing imported cookies without replacing values already in the browser. */
export type CookieEnsurer = (ws: string, cookies: CookieRecord[]) => Promise<{ injected: boolean }>;

/** Set cookies, replacing any with the same name, domain and path. */
export type CookieSetter = (ws: string, cookies: CookieRecord[]) => Promise<void>;

/**
 * Profile fields a browser takes at launch. Edits to them while it runs are saved and apply at
 * the next start; the running browser and its identity checks keep the launched values.
 */
export const LAUNCH_PERSONA_KEYS = [
  "engine", "chromiumRuntime", "firefox", "hardware", "ua", "platformOs", "platform", "proxy", "proxyError",
  "timezone", "locale", "screenWidth", "screenHeight", "displayScale", "fingerprintSeed", "extensions", "blockMedia",
] as const satisfies readonly (keyof LaunchPersona)[];

export function launchPersona(profile: Profile): LaunchPersona {
  const persona: Record<string, unknown> = {};
  for (const key of LAUNCH_PERSONA_KEYS) {
    if (profile[key] !== undefined) persona[key] = structuredClone(profile[key]);
  }
  return persona as LaunchPersona;
}

/** The profile as its running browser was launched: stored values with the launch-time identity. */
export function launchedProfile(profile: Profile, launch: Pick<LaunchInfo, "persona"> | null | undefined): Profile {
  if (!launch?.persona) return profile;
  const launched: Record<string, unknown> = { ...profile };
  for (const key of LAUNCH_PERSONA_KEYS) {
    if (launch.persona[key] === undefined) delete launched[key];
    else launched[key] = structuredClone(launch.persona[key]);
  }
  return launched as unknown as Profile;
}

/**
 * Saved edits the running browser does not have yet. The account platform only picks the first
 * page at launch, so it never needs a restart.
 */
export function launchIdentityChanged(profile: Profile, launch: Pick<LaunchInfo, "persona"> | null | undefined): boolean {
  if (!launch?.persona) return false;
  const value = (v: unknown) => JSON.stringify(v === undefined || v === "" || (Array.isArray(v) && !v.length) ? null : v);
  return LAUNCH_PERSONA_KEYS.some((key) => key !== "platform" && value(profile[key]) !== value(launch.persona![key]));
}

function cookieIsCurrent(c: CookieRecord): boolean {
  const nowSec = (Date.now() - clockError()) / 1000;
  const expires = Number(c.expires);
  return c.expires === undefined || expires < 0 || expires > nowSec;
}

export function splitLaunchUrls(launchArgs: string[]): { chromeArgs: string[]; startupUrls: string[] } {
  const chromeArgs: string[] = [];
  const startupUrls: string[] = [];
  for (const arg of launchArgs) {
    if (isHttpUrl(arg)) startupUrls.push(arg);
    else chromeArgs.push(arg);
  }
  return { chromeArgs, startupUrls };
}

const AUTOMATION_RUNTIME_LAUNCH_ARGS = new Set([
  "--disable-background-networking",
  "--disable-default-apps",
  "--disable-sync",
  "--disable-translate",
  "--metrics-recording-only",
  "--no-first-run",
  "--disable-features=BackForwardCache",
  "--disk-cache-size=1",
  "--media-cache-size=1",
  "--v8-cache-options=none",
  "--disable-gpu-shader-disk-cache",
  "--js-flags=--max-old-space-size=512",
  "--memory-pressure-off",
  // The automation CDP client connects to the debug port over a WebSocket;
  // Chromium >=111 rejects that connection unless the origin is permitted, so the
  // caller passes --remote-allow-origins=* (also a zendriver built-in default). It
  // only governs the DevTools endpoint's Origin check — not identity/proxy/storage.
  "--remote-allow-origins=*",
  // Suppresses the WebAuthn/passkey prompt that otherwise interrupts the automated
  // X login. JS-visible but a deliberate, long-standing Automation trade-off.
  "--disable-webauthn",
]);

/**
 * Only non-identity arguments required by the AdsPower-compatible caller may
 * cross the API. Chromium has too many aliases for a safe denylist: arbitrary
 * switches can replace proxy, profile dir, fingerprint, extensions, locale,
 * WebRTC policy, headless mode, or security settings.
 */
export function validateForwardedLaunchArgs(args: string[]): string[] {
  const accepted: string[] = [];
  const rejected: string[] = [];
  for (const arg of args) {
    // Any `--<client>-launcher-pid=<pid>` is an inert ownership marker the
    // calling automation reads back from the chrome command line.
    if (AUTOMATION_RUNTIME_LAUNCH_ARGS.has(arg) || /^--[a-z0-9-]+-launcher-pid=[1-9]\d*$/.test(arg)) accepted.push(arg);
    else rejected.push(arg);
  }
  if (rejected.length) {
    throw new Error(
      `unsafe launch_args rejected: ${rejected.join(", ")}. ` +
      "Only http(s) startup URLs, approved Automation runtime flags, and --<client>-launcher-pid=<pid> are accepted.",
    );
  }
  return accepted;
}

function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

const TELEGRAM_PLATFORM_ALIASES = new Set(["telegram.org", "telegram", "web.telegram.org"]);

/** Shared platform classification for routing and Telegram's no-concurrent-use safety guard. */
export function isTelegramPlatform(platform: string | undefined): boolean {
  return TELEGRAM_PLATFORM_ALIASES.has((platform || "").trim().toLowerCase());
}

/**
 * Home page to open as the browser's first tab for an account's platform, so a
 * launched profile lands straight on its app. Returns null for unknown/blank
 * platforms — those keep the browser's default new-tab page.
 */
export function platformHomeUrl(platform: string | undefined, telegramClient: "a" | "k" = "k"): string | null {
  const p = (platform || "").trim().toLowerCase();
  if (p === "x.com" || p === "x" || p === "twitter" || p === "twitter.com") return "https://x.com/home";
  if (p === "instagram" || p === "instagram.com" || p === "www.instagram.com") return "https://www.instagram.com/";
  if (p === "facebook" || p === "facebook.com" || p === "www.facebook.com") return "https://www.facebook.com/";
  if (p === "tiktok" || p === "tiktok.com" || p === "www.tiktok.com") return "https://www.tiktok.com/";
  if (p === "reddit" || p === "reddit.com" || p === "www.reddit.com") return "https://www.reddit.com/";
  if (isTelegramPlatform(p)) return `https://web.telegram.org/${telegramClient}/`;
  if (p === "linkedin.com" || p === "linkedin") return "https://www.linkedin.com/feed/";
  if (p === "youtube.com" || p === "youtube") return "https://www.youtube.com/";
  if (p === "threads.com" || p === "threads.net" || p === "threads") return "https://www.threads.com/";
  if (p === "pinterest.com" || p === "pinterest") return "https://www.pinterest.com/";
  if (p === "snapchat.com" || p === "snapchat") return "https://www.snapchat.com/web";
  if (p === "discord.com" || p === "discord") return "https://discord.com/app";
  if (p === "twitch.tv" || p === "twitch") return "https://www.twitch.tv/";
  if (p === "gmail.com" || p === "gmail") return "https://mail.google.com/";
  if (p === "amazon.com" || p === "amazon") return "https://www.amazon.com/";
  if (p === "ebay.com" || p === "ebay") return "https://www.ebay.com/";
  if (p === "etsy.com" || p === "etsy") return "https://www.etsy.com/";
  return null;
}

export interface LauncherOptions {
  store: ProfileStore;
  autofill?: AutofillBridge;
  /** Path to the CloakBrowser binary. Defaults to $CLOAKBROWSER_BINARY_PATH. */
  binaryPath?: string;
  /**
   * Deployment-pinned SHA-256 of the approved CloakBrowser kernel. Defaults to
   * $CLOAKBROWSER_BINARY_SHA256 and is required before a production spawn.
   */
  expectedBinarySha256?: string;
  firefoxBinaryPath?: string;
  expectedFirefoxBinarySha256?: string;
  /** Install root for the downloaded Chromium 155 beta. Defaults beside dataRoot. */
  chromiumRuntimeRoot?: string;
  /** Injectable Chromium 155 installer for tests. Returns chrome.exe. */
  ensureAliasmodeChromium?: (root: string) => Promise<string>;
  /** Installs the pinned CloakBrowser build, which the desktop apps download on first use. */
  ensureDownloadedCloakBrowser?: (root: string) => Promise<string>;
  /** True when Linux blocks the user namespace of Chrome's sandbox (see linuxChromiumSandboxBlocked). */
  chromiumSandboxBlocked?: () => boolean;
  /** Whether the engine draws in software on this computer (software-host.ts softwareRendering). Unknown by default. */
  softwareRendering?: (kind: EngineKind, executable: string, hostOs: string) => Promise<boolean | undefined>;
  /** The GPU vendor of this Intel Mac. Read once from system_profiler by default. */
  macGraphicsVendor?: () => Promise<MacGraphicsVendor | undefined>;
  /** Installs a Firefox font pack under the runtimes root. Returns the folder of its fonts. */
  ensureFirefoxFontPack?: (root: string, pack: FirefoxFontPack) => Promise<string>;
  /** Injectable owner transport for deterministic Firefox lifecycle tests. */
  firefoxRuntime?: {
    reserve: typeof reserveFirefoxOwner;
    start: typeof startFirefoxOwner;
    call: typeof callFirefoxOwner;
    close: typeof closeFirefoxOwner;
  };
  /** Root for persistent per-profile user-data dirs. */
  dataRoot?: string;
  headless?: boolean;
  portRange?: { start: number; end: number };
  /** Injectable port-bind probe for tests. Defaults to the real bind probe. */
  portProbe?: (port: number) => boolean;
  /** Ephemeral chrome flags forwarded onto every launch (e.g. ownership marker). */
  baseArgs?: string[];
  spawn?: SpawnFn;
  fetch?: FetchFn;
  ensureCookies?: CookieEnsurer;
  /** Sets the cookies added while the profile was closed. Defaults to Playwright's addCookies. */
  setCookies?: CookieSetter;
  /**
   * Adds the session cookies of Firefox's own last session. Cloud mode turns ensureCookies off;
   * this stays on, because this device's session is kept only when its cookies came back.
   */
  addNativeSessionCookies?: CookieEnsurer;
  /** Repair Chromium's missing/No Search default. Omitted in low-level tests. */
  ensureSearchProvider?: SearchProviderEnsurer;
  /** Navigate initial platform URLs after session seeding, never as argv URLs. */
  navigate?: LaunchNavigator;
  /**
   * Explicit test-only escape hatch for fake binaries, hosts and network
   * probes. Supplying a custom spawn function never disables gates by itself.
   */
  unsafeDisableIdentityGates?: boolean;
  /** Enforce a native host architecture/platform for the stored persona. */
  enforceHostCompatibility?: boolean;
  /** Injectable host tuple for compatibility-policy tests. */
  hostPlatform?: NodeJS.Platform;
  /** One of the three folders that macOS keeps for the user's programs, beside the other two. Defaults to asking getconf. */
  macUserDir?: () => string;
  /** Injectable Windows DPAPI check for cookie-key tests. Defaults to PowerShell. */
  dpapiKeysReadable?: (keys: string[]) => Promise<boolean[] | null>;
  hostArch?: string;
  /** This computer's timezone, which a proxied profile is not opened with unless the user typed it. Defaults to the system timezone. */
  hostTimezone?: string;
  /** Scale of the host's primary display, such as 1.25 at 125%. Defaults to hostDisplayScale(). */
  hostScale?: number;
  /** Height of the host's primary display in its own pixels. Defaults to hostDisplaySize(). */
  hostLines?: number;
  /** Available area of the host's primary display as Firefox pages measure it. Defaults to hostDisplayAvail(). */
  hostAvail?: { width: number; height: number };
  /** Keep a Chromium 155 window no larger than the profile's screen. Injectable for tests. */
  watchWindowFit?: typeof watchWindowFit;
  /** Cross-platform kill-by-pid for the no-handle (post-restart) path. Injectable for tests. */
  killPid?: (pid: number) => Promise<void>;
  /** Linux-only dedicated process-group signal. Injectable for tests. */
  killProcessGroup?: (processGroupId: number) => Promise<void>;
  /** Fresh host process snapshot used for Linux tree ownership. Injectable for tests. */
  readProcessSnapshot?: () => Promise<HostProcessSnapshot | null>;
  /** Poll interval after graceful/forced teardown. */
  teardownPollMs?: number;
  /** Maximum wait for exact CDP and process-tree disappearance. */
  teardownTimeoutMs?: number;
  /** Signal-0 process liveness check used to avoid forgetting a live-but-slow browser. Injectable for tests. */
  isPidAlive?: (pid: number) => boolean;
  /**
   * How long a current-process Windows session launch may remain on PID 0 while
   * the helper recovers Chromium's real PID. After this grace, an unreachable
   * PID-less launch is stale rather than permanently alive. Injectable for
   * deterministic tests.
   */
  pidRecoveryGraceMs?: number;
  /**
   * Find processes whose executable + exact debug-port + exact user-data-dir
   * argv identify this launch. null means the OS scan was unavailable/failed;
   * an empty array is an authoritative "none". Injectable for tests.
   */
  findOwnedBrowserPids?: OwnedBrowserProcessFinder;
  /**
   * Find every process holding a profile's persistent user-data dir, on ANY debug
   * port. null means the OS scan was unavailable; an empty array is an authoritative
   * "none". Injectable for tests. See reapForeignProfileDirHolders for why the
   * port-pinned findOwnedBrowserPids scan cannot answer this question.
   */
  findProfileDirHolderPids?: (userDataDir: string) => Promise<number[] | null>;
  /**
   * Graceful pre-stop: ask the browser to close over CDP so Chromium flushes its
   * cookie/session store to disk, then wait until the browser has actually exited.
   * Returns true once the CDP listener is confirmed gone. stop() separately
   * exact-scans the OS process identity before considering teardown complete.
   * Injectable for tests.
   */
  browserClose?: (ws: string, timeoutMs: number) => Promise<boolean>;
  /**
   * Read the live fingerprint from a launched browser. Injectable for tests;
   * defaults to the real CDP probe. Never allowed to fail a launch.
   */
  captureFingerprint?: (ws: string) => Promise<FingerprintSample | null>;
  /**
   * Where a profile's proxy exits. Its timezone becomes the profile's at each launch, and AliasMode
   * Firefox and Chromium 155 on Windows show its IP as WebRTC's public address. null keeps the saved
   * timezone and WebRTC as they were. Defaults to a short lookup through the proxy; tests inject it.
   */
  lookupExitLocation?: (proxy: ProxySpec) => Promise<ExitLocation | null>;
  readSession?: typeof readSessionInSubprocess;
  applySession?: typeof applySessionToEndpoint;
  /** Budget for the graceful close above before falling through to the force-kill. */
  gracefulStopMs?: number;
  /**
   * When true, reset the volatile per-profile stores (Local Storage / IndexedDB / …) after detecting
   * an UNCLEAN exit, so a store a crash left corrupt can't wedge the next launch with Chromium's
   * "Something went wrong opening your profile" dialog. Safe ONLY when the login is re-injected from
   * elsewhere (remote/hub mode) — off by default so standalone mode never discards local session state.
   */
  resetStorageOnUncleanExit?: boolean;
  /** Poll budget for the CDP /json/version endpoint after spawn. */
  cdpReadyTimeoutMs?: number;
  /** How often a Local browser on macOS is checked for a closed last window. */
  windowCheckMs?: number;
  log?: (msg: string) => void;
}

export interface BrowserOpenOptions {
  headless?: boolean;
}

export interface LaunchStartOptions extends BrowserOpenOptions {
  autoNavigate?: boolean;
  /** Cloud/remote coordinators own their session restore instead. */
  restoreLocalSession?: boolean;
  /** Use Chromium's on-disk last session. Defaults on for Local launches. */
  restoreLastSession?: boolean;
  resetStorage?: boolean;
  /** Override the launcher's default mode for this launch generation. */
  headless?: boolean;
  /** Hub session version the browser is being opened from; persisted for safe survivor reattach. */
  sessionBaseVersion?: number;
  /** Keep the browser running after its last window closes, so the Cloud coordinator can save and stop it. */
  keepAliveWithoutWindows?: boolean;
}

export interface LaunchStartResult {
  ws: string;
  port: number;
  /** True only when this fresh launch restored at least one native user page. */
  nativeSessionRestored?: boolean;
  /** True when this fresh Chromium launch opened its own last on-disk session, cookies included. */
  nativeSessionLoaded?: boolean;
  /** Set when AliasMode opened the saved tabs of a stored session. */
  restoredTabs?: boolean;
  /** True when the browser was already running and this call only attached to it. */
  reattached?: boolean;
  /** Set when the browser opened anyway, but the user should know something. */
  warning?: string;
}

export type LaunchGeneration = Pick<LaunchInfo, "debugPort" | "startedAt">;

const DEFAULT_DATA_ROOT = "profiles";
const DEFAULT_CDP_READY_TIMEOUT_MS = 180_000;
/** A Local macOS browser is checked this often for a closed last window. */
const WINDOW_CHECK_MS = 2_000;
/** Checks in a row without a page before the last window counts as closed (about 6 s). */
const WINDOW_CLOSED_CHECKS = 3;
const DEFAULT_PID_RECOVERY_GRACE_MS = 30_000;
const SESSION_PID_RECOVERY_TIMEOUT_MS = 30_000;
const WINDOWS_PROCESS_SCAN_TIMEOUT_MS = 60_000;
const WINDOWS_TASKLIST_TIMEOUT_MS = 10_000;
const DARWIN_PROCESS_SCAN_TIMEOUT_MS = 10_000;
const FAILED_PROCESS_SCAN_BACKOFF_MS = 60_000;
const EXTERNAL_OWNERSHIP_PROOF_TTL_MS = 5 * 60_000;
/** Extra liveness probes of a browser whose process is still running; see probeLiveLaunchCdp. */
const ACTIVE_PROBE_RETRIES = 3;
const ACTIVE_PROBE_RETRY_MS = 250;

type ProcessLiveness = "alive" | "dead" | "recovering" | "unknown";

interface LaunchLiveness {
  cdpAlive: boolean;
  cdpWs: string | null;
  pid: number;
  ownedPids: number[];
  process: ProcessLiveness;
}

interface VerifiedExternalLaunch {
  pid: number;
  debugPort: number;
  ws: string;
  verifiedAt: number;
}

export interface HostProcessRecord {
  pid: number;
  processName?: string;
  executablePath: string | null;
  /** Linux and Darwin-Firefox process ownership fields. */
  parentPid?: number;
  processGroupId?: number;
  startTime?: string;
  /** False only when executablePath was heuristically split from flattened argv. */
  executablePathExact?: boolean;
  commandLine?: string;
  argv?: string[];
}

export interface HostProcessSnapshot {
  records: HostProcessRecord[];
  incomplete: boolean;
}

type LinuxTerminationProof =
  | { kind: "group"; rootPid: number; rootStartTime: string }
  | { kind: "tree"; rootPid: number; rootStartTime: string; members: Array<{ pid: number; startTime: string; depth: number }> };

/** Parse image names from tasklist /FO CSV /NH output. Localized status text
 * has no quoted CSV first field and is ignored. */
export function parseTasklistImageNames(raw: string): Set<string> {
  const names = new Set<string>();
  for (const line of raw.split(/\r?\n/)) {
    const name = line.trim().match(/^"([^"]+)"/)?.[1];
    if (name) names.add(name.toLowerCase());
  }
  return names;
}

/** Share only a currently-running snapshot read; settled results are never cached. */
export function createInFlightSnapshotReader<T>(read: () => Promise<T>): () => Promise<T> {
  let inFlight: Promise<T> | null = null;
  return () => {
    if (inFlight) return inFlight;
    const current = Promise.resolve().then(read);
    inFlight = current;
    const clear = () => { if (inFlight === current) inFlight = null; };
    current.then(clear, clear);
    return current;
  };
}

/** Share live reads and briefly reuse only failed results so a sick process
 * service cannot be hammered by every dashboard poll. Successful snapshots
 * are never cached because a browser may start immediately afterward. */
export function createFailureBackoffReader<T>(
  read: () => Promise<T>,
  failed: (value: T) => boolean,
  backoffMs: number,
  nowMs: () => number = Date.now,
): () => Promise<T> {
  let lastFailure: { value: T; retryAt: number } | null = null;
  const sharedRead = createInFlightSnapshotReader(async () => {
    const value = await read();
    lastFailure = failed(value)
      ? { value, retryAt: nowMs() + Math.max(1, backoffMs) }
      : null;
    return value;
  });
  return () => {
    if (lastFailure && nowMs() < lastFailure.retryAt) {
      return Promise.resolve(lastFailure.value);
    }
    return sharedRead();
  };
}

/** Read a spawned snapshot helper with a hard timeout that kills the helper. */
export function readSnapshotChildBounded(
  child: { stdout: ReadableStream<Uint8Array>; exited: Promise<number>; kill(): unknown },
  timeoutMs: number,
): Promise<{ raw: string; exitCode: number } | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: { raw: string; exitCode: number } | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(null);
    }, Math.max(1, timeoutMs));
    void Promise.all([
      new Response(child.stdout).text(),
      child.exited,
    ]).then(
      ([raw, exitCode]) => finish({ raw, exitCode }),
      () => finish(null),
    );
  });
}

/**
 * Rebuildable caches safe to remove automatically after a browser has fully
 * stopped. Service workers stay, as in a normal browser; see trimSiteCaches for
 * their caches.
 */
const POST_STOP_CACHE_DIRS = [
  "Default/GPUCache",
  "Default/DawnCache",
  "Default/DawnGraphiteCache",
  "Default/DawnWebGPUCache",
  "GrShaderCache",
  "ShaderCache",
  "GraphiteDawnCache",
  // Chromium 155's copies of downloaded component packages. Without them, nothing downloads again.
  "component_crx_cache",
];

/**
 * Cache subdirectories safe to delete on the explicit delete-cache endpoint.
 * Deliberately excludes everything that holds session/login state (Cookies,
 * Local Storage, Network, Preferences) — deleting those would log the account
 * out and defeat the persistent-session design the whole migration relies on.
 */
// Site caches stay across closes up to SITE_CACHE_CAP_BYTES per profile; over it, they go after
// the stop: the Cache Storage of single sites first, then the compiled-script cache.

/** Bytes of the files under a directory; 0 when it is missing. */
async function directoryBytes(dir: string): Promise<number> {
  let entries;
  try {
    entries = await readdir(dir, { recursive: true, withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    try { total += (await lstat(join(entry.parentPath, entry.name))).size; } catch {}
  }
  return total;
}
/**
 * The compiled shaders of the graphics driver. By default all programs of the user share one folder, and a page
 * can time whether a shader is ready: one profile could leave a mark that another reads. On Linux this folder in
 * the user-data dir takes them. It stays across closes like a site cache, since a start without it takes about a
 * second longer.
 */
const DRIVER_CACHE_DIR = "driver-shader-cache";
function driverCacheEnv(userDataDir: string): Record<string, string> {
  const dir = join(userDataDir, DRIVER_CACHE_DIR);
  mkdirSync(dir, { recursive: true });
  return { MESA_SHADER_CACHE_DIR: dir, __GL_SHADER_DISK_CACHE_PATH: dir };
}
/** A Mac takes a name only, of a folder in each of the three that macOS keeps for the user's programs. AliasMode Chromium makes them itself. */
const macShaderCacheName = (profileId: string) => `aliasmode-${profileId}`;
const SITE_CACHE_DIRS = ["Default/Code Cache", "Default/Cache", DRIVER_CACHE_DIR];
// One folder for each site's Cache Storage. Chromium sets no limit on it: one site kept about 75 MB.
const SITE_STORAGE_CACHE_DIR = "Default/Service Worker/CacheStorage";
const CACHE_DIRS = [...SITE_CACHE_DIRS, "Default/Service Worker", ...POST_STOP_CACHE_DIRS];
const FIREFOX_SITE_CACHE_DIRS = ["cache2", DRIVER_CACHE_DIR];
const FIREFOX_CACHE_DIRS = [...FIREFOX_SITE_CACHE_DIRS, "startupCache", "shader-cache"];
/** Firefox rebuilds its own startupCache (browser code, never site data) at every start without it. */
const FIREFOX_POST_STOP_CACHE_DIRS = ["shader-cache"];

/**
 * Volatile per-profile stores that commonly get left half-written by an UNCLEAN kill (all leveldb-
 * backed), after which Chromium pops "Something went wrong opening your profile. Some features may be
 * unavailable." on the next launch. In remote/hub mode the session is re-injected over CDP on open, so
 * these are disposable — clearStaleProfileState resets them after an unclean exit so Chromium
 * regenerates them clean and writeSession repopulates the login. Local Storage is included because it
 * holds Telegram's login, which writeSession re-injects from the hub bundle right after launch. Never
 * includes Local State (the cookie-encryption key), Preferences, or fingerprint state.
 */
const RESETTABLE_SESSION_STORES = [
  "Default/Local Storage",
  "Default/Session Storage",
  "Default/IndexedDB",
  "Default/Service Worker",
  "Default/Sessions",
  "Default/Current Session",
  "Default/Current Tabs",
  "Default/Last Session",
  "Default/Last Tabs",
];

export class Launcher {
  private store: ProfileStore;
  private autofill?: AutofillBridge;
  private dpapiKeysReadable: (keys: string[]) => Promise<boolean[] | null>;
  /** DPAPI answers per encrypted cookie key, so reopening a profile does not respawn PowerShell. */
  private readonly cookieKeyReadable = new Map<string, boolean>();
  private binaryPath: string;
  private expectedBinarySha256: string;
  private firefoxBinaryPath: string;
  private expectedFirefoxBinarySha256: string;
  private chromiumRuntimeRoot: string;
  private ensureAliasmodeChromiumFn: (root: string) => Promise<string>;
  private ensureDownloadedCloakBrowserFn: (root: string) => Promise<string>;
  /** Runtimes whose background download started in this run. */
  private runtimePrefetches = new Set<string>();
  private runtimesPruned = false;
  private chromiumSandboxBlockedFn: () => boolean;
  private softwareRenderingFn: (kind: EngineKind, executable: string, hostOs: string) => Promise<boolean | undefined>;
  private macGraphicsVendorFn: () => Promise<MacGraphicsVendor | undefined>;
  private ensureFirefoxFontPackFn: (root: string, pack: FirefoxFontPack) => Promise<string>;
  /** Packs whose background download failed in this run; a launch still retries them. */
  private fontPackPrefetchFailed = new Set<string>();
  private fontPacksPruned = false;
  private firefoxRuntime: NonNullable<LauncherOptions["firefoxRuntime"]>;
  private unsafeDisableIdentityGates: boolean;
  private verifiedBinaryCache?: { key: string; path: string; sha256: string };
  private binaryVerificationInFlight?: {
    key: string;
    promise: Promise<{ path: string; sha256: string }>;
  };
  private dataRoot: string;
  private headless: boolean;
  private portRange: { start: number; end: number };
  private portProbeFn?: (port: number) => boolean;
  private baseArgs: string[];
  private spawnFn: SpawnFn;
  private fetchFn: FetchFn;
  private ensureCookiesFn: CookieEnsurer;
  private addNativeSessionCookiesFn: CookieEnsurer;
  private setCookiesFn: CookieSetter;
  private ensureSearchProviderFn?: SearchProviderEnsurer;
  private captureFingerprintFn: (ws: string) => Promise<FingerprintSample | null>;
  private lookupExitLocationFn?: (proxy: ProxySpec) => Promise<ExitLocation | null>;
  private readSessionFn: typeof readSessionInSubprocess;
  private applySessionFn: typeof applySessionToEndpoint;
  private navigateFn: LaunchNavigator;
  private enforceHostCompatibility: boolean;
  private hostPlatform: NodeJS.Platform;
  private macUserDir: () => string;
  private hostArch: string;
  private hostTimezone: string;
  private hostScale: number;
  private hostLines: number;
  private hostAvail: { width: number; height: number } | null;
  private watchWindowFitFn?: typeof watchWindowFit;
  private windowFits = new Map<string, { stop(): void }>();
  private killPidFn: (pid: number) => Promise<void>;
  private killProcessGroupFn: (processGroupId: number) => Promise<void>;
  private readProcessSnapshotFn?: () => Promise<HostProcessSnapshot | null>;
  private teardownPollMs: number;
  private teardownTimeoutMs: number;
  private isPidAliveFn: (pid: number) => boolean;
  private pidRecoveryGraceMs: number;
  private findOwnedBrowserPidsFn: OwnedBrowserProcessFinder;
  private skipDefaultOwnedBrowserScan: boolean;
  private findProfileDirHolderPidsFn: (userDataDir: string) => Promise<number[] | null>;
  private skipDefaultProfileDirHolderScan: boolean;
  private browserCloseFn: (ws: string, timeoutMs: number) => Promise<boolean>;
  private gracefulStopMs: number;
  private cdpReadyTimeoutMs: number;
  private windowCheckMs: number;
  /** Local macOS launches watched for their last window closing; see watchLastWindow. */
  private lastWindowWatches = new Map<string, { timer: ReturnType<typeof setInterval>; generation: LaunchGeneration; misses: number; checking: boolean }>();
  private resetStorageOnUncleanExit: boolean;
  private log: (msg: string) => void;

  /** Live process handles keyed by profileId, for authoritative in-process kills. */
  private procs = new Map<string, SpawnedProcess>();
  /**
   * Exact-verified survivors from an earlier manager process. This turns their
   * steady-state active() probe back into cheap CDP + signal-0 checks; without
   * it Telegram's 3s checkpoint would launch a PowerShell CIM scan every tick.
   */
  private verifiedExternal = new Map<string, VerifiedExternalLaunch>();
  private relays = new Map<string, ProxyRelay>(); // auth-injecting proxy relay per running authed-proxy profile
  /** Post-stop cache deletes still running, so a relaunch never races its own cache dirs. */
  private cacheClears = new Map<string, Promise<void>>();
  /** Proxied browser websocket generations verified by this manager process. */
  /** Full profile + launch generations certified by this manager process. */
  private certifiedLaunches = new Map<string, string>();
  /** Launch generation (port:startedAt) whose identity this process proved; see certifiedActive. */
  private provenGenerations = new Map<string, { generation: string; staleLogged: boolean }>();
  private certificationsInFlight = new Map<string, Promise<boolean>>();
  /** Ports currently handed out, so the allocator never reuses a live one. */
  private liveReserved = new Set<number>();
  /**
   * In-flight start() per profile. Two concurrent browser/start calls for the
   * same profile must not both spawn — a second process on the same persistent
   * user-data dir corrupts profile state. The launch row isn't written until
   * after CDP/cookie seeding, so this promise is the only thing that catches an
   * overlap during that window.
   */
  private startsInFlight = new Map<string, Promise<LaunchStartResult>>();
  /** Warnings of the start in flight, added to its result. */
  private startWarnings = new Map<string, string>();
  private startModesInFlight = new Map<string, boolean>();
  private startCancels = new Map<string, OpenCancel>();
  /** Launch generations retained after a rejected start, keyed to that rejection. */
  private failedStartGenerations = new WeakMap<object, LaunchGeneration>();
  /**
   * In-flight stop() per profile. start() waits for this promise before it
   * inspects or creates a launch, and overlapping stops share it. Together with
   * startsInFlight this serializes every destructive lifecycle transition for
   * one persistent user-data dir: an older stop can never finish by clearing a
   * replacement launch that started while its process scan was still pending.
   */
  private stopsInFlight = new Map<string, Promise<boolean>>();
  /** Stop barrier, if any, that the current queued start belongs after. */
  private startAfterStop = new Map<string, Promise<boolean>>();

  constructor(opts: LauncherOptions) {
    this.store = opts.store;
    this.dpapiKeysReadable = opts.dpapiKeysReadable ?? ((keys) => dpapiKeysReadable(keys, 15_000));
    this.autofill = opts.autofill;
    this.binaryPath = opts.binaryPath ?? defaultBinaryPath();
    this.unsafeDisableIdentityGates = opts.unsafeDisableIdentityGates ?? false;
    this.expectedBinarySha256 = (
      opts.expectedBinarySha256
      ?? process.env.CLOAKBROWSER_BINARY_SHA256
      ?? ""
    ).trim().toLowerCase();
    this.firefoxBinaryPath = opts.firefoxBinaryPath ?? process.env.ALIASMODE_FIREFOX_BINARY_PATH ?? "";
    this.expectedFirefoxBinarySha256 = (opts.expectedFirefoxBinarySha256 ?? process.env.ALIASMODE_FIREFOX_BINARY_SHA256 ?? "").trim().toLowerCase();
    this.firefoxRuntime = opts.firefoxRuntime ?? {
      reserve: reserveFirefoxOwner, start: startFirefoxOwner, call: callFirefoxOwner, close: closeFirefoxOwner,
    };
    for (const launch of this.store.listLaunches()) {
      if (launch.engine === "firefox" && launch.firefoxOwner) firefoxEndpoint(launch.firefoxOwner);
    }
    this.dataRoot = opts.dataRoot ?? DEFAULT_DATA_ROOT;
    this.chromiumRuntimeRoot = opts.chromiumRuntimeRoot ?? join(dirname(resolve(this.dataRoot)), "runtimes");
    this.ensureAliasmodeChromiumFn = opts.ensureAliasmodeChromium ?? ((root) => ensureAliasmodeChromium(root));
    this.ensureDownloadedCloakBrowserFn = opts.ensureDownloadedCloakBrowser
      ?? ((root) => ensureCloakBrowser(root, this.hostPlatform, this.hostArch));
    this.chromiumSandboxBlockedFn = opts.chromiumSandboxBlocked ?? (() => false);
    this.softwareRenderingFn = opts.softwareRendering ?? (async () => undefined);
    let macGraphicsVendor: Promise<MacGraphicsVendor | undefined> | undefined;
    this.macGraphicsVendorFn = opts.macGraphicsVendor ?? (() => macGraphicsVendor ??= readMacGraphicsVendor());
    this.ensureFirefoxFontPackFn = opts.ensureFirefoxFontPack ?? ((root, pack) => ensureFirefoxFontPack(root, pack));
    this.headless = opts.headless ?? false;
    this.portRange = opts.portRange ?? { start: 9333, end: 9999 };
    this.portProbeFn = opts.portProbe;
    this.baseArgs = opts.baseArgs ?? [];
    // Wrapped in an arrow so the helper's diagnostics reach THIS launcher's log
    // (this.log is assigned below; the call happens long after construction).
    this.spawnFn = opts.spawn
      ?? (SESSION_LAUNCH ? (binary, args) => sessionLaunchSpawn(binary, args, (m) => this.log(m)) : defaultSpawn);
    // Bound the real CDP probe: this fetch backs active() and waitForCdp(), both hitting the
    // local 127.0.0.1 debug port. A wedged/half-open port would otherwise let a bare fetch() hang
    // on the OS connect timeout (tens of seconds), stalling stop() — which the Python side waits on
    // (up to 120s) — and eating a concurrent-reconnect slot. 800ms is generous for a local endpoint;
    // both callers treat a rejection as "not ready" (active→false, waitForCdp→keep polling).
    this.fetchFn = opts.fetch ?? ((url) => fetch(url, { signal: AbortSignal.timeout(800) }) as any);
    this.ensureCookiesFn = opts.ensureCookies ?? defaultEnsureCookies;
    this.addNativeSessionCookiesFn = opts.addNativeSessionCookies ?? defaultEnsureCookies;
    this.setCookiesFn = opts.setCookies ?? defaultSetCookies;
    this.ensureSearchProviderFn = opts.ensureSearchProvider;
    this.captureFingerprintFn = opts.captureFingerprint ?? ((ws) => captureFingerprint(ws));
    this.lookupExitLocationFn = opts.lookupExitLocation ?? (this.unsafeDisableIdentityGates ? undefined : (proxy) => lookupProxyExitLocation(proxy));
    this.readSessionFn = opts.readSession ?? readSessionInSubprocess;
    this.applySessionFn = opts.applySession ?? applySessionToEndpoint;
    this.navigateFn = opts.navigate ?? defaultNavigate;
    // Test spawners do not implicitly weaken production policy. Every disabled
    // identity gate must be requested through the conspicuous unsafe option.
    this.enforceHostCompatibility = opts.enforceHostCompatibility ?? !this.unsafeDisableIdentityGates;
    this.hostPlatform = opts.hostPlatform ?? process.platform;
    this.macUserDir = opts.macUserDir ?? (() => execFileSync("/usr/bin/getconf", ["DARWIN_USER_DIR"], { encoding: "utf8" }).trim());
    this.hostArch = opts.hostArch ?? process.arch;
    this.hostTimezone = opts.hostTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    this.hostScale = opts.hostScale ?? hostDisplayScale();
    this.hostLines = opts.hostLines ?? hostDisplaySize()?.height ?? 0;
    this.hostAvail = opts.hostAvail ?? hostDisplayAvail();
    this.watchWindowFitFn = opts.watchWindowFit ?? (this.unsafeDisableIdentityGates ? undefined : watchWindowFit);
    this.killPidFn = opts.killPid ?? killByPid;
    this.killProcessGroupFn = opts.killProcessGroup ?? killProcessGroup;
    this.readProcessSnapshotFn = opts.readProcessSnapshot
      ?? (opts.findOwnedBrowserPids ? undefined : readHostProcessSnapshot);
    this.teardownPollMs = Math.max(1, opts.teardownPollMs ?? 100);
    this.teardownTimeoutMs = Math.max(0, opts.teardownTimeoutMs ?? 4000);
    this.isPidAliveFn = opts.isPidAlive ?? isPidAlive;
    this.pidRecoveryGraceMs = Math.max(0, opts.pidRecoveryGraceMs ?? DEFAULT_PID_RECOVERY_GRACE_MS);
    this.findOwnedBrowserPidsFn = opts.findOwnedBrowserPids ?? findOwnedBrowserPids;
    this.skipDefaultOwnedBrowserScan = this.unsafeDisableIdentityGates
      && opts.findOwnedBrowserPids === undefined;
    this.findProfileDirHolderPidsFn = opts.findProfileDirHolderPids ?? findProfileDirHolderPids;
    this.skipDefaultProfileDirHolderScan = this.unsafeDisableIdentityGates
      && opts.findProfileDirHolderPids === undefined;
    this.browserCloseFn = opts.browserClose ?? defaultBrowserClose;
    this.gracefulStopMs = opts.gracefulStopMs ?? 4000;
    this.cdpReadyTimeoutMs = opts.cdpReadyTimeoutMs ?? DEFAULT_CDP_READY_TIMEOUT_MS;
    this.windowCheckMs = opts.windowCheckMs ?? WINDOW_CHECK_MS;
    this.resetStorageOnUncleanExit = opts.resetStorageOnUncleanExit ?? false;
    this.log = opts.log ?? ((m) => console.log(`[aliasmode] ${m}`));
  }

  /**
   * ABSOLUTE persistent user-data dir for a profile. Must be absolute: it's passed verbatim as Chromium's
   * `--user-data-dir`, and a relative path there is resolved against the BROWSER process's working
   * directory — which, under the Windows session launcher, is the CloakBrowser binary folder, not
   * aliasmode's. A relative dataRoot ("profiles") therefore made every profile write a second copy of its
   * data into `.cloakbrowser\chromium-*\profiles\<id>` (ballooning that folder to 100s of GB) while
   * aliasmode's own repair/cache-clear operated on the empty `aliasmode\profiles\<id>`. Resolving here
   * pins both sides to the same real directory.
   */
  userDataDir(profileId: string): string {
    assertSafeProfileId(profileId);
    const root = resolve(this.dataRoot);
    const dir = resolve(join(root, profileId));
    const prefix = root.endsWith(sep) ? root : root + sep;
    if (dir === root || !dir.startsWith(prefix)) {
      throw new Error(`profile user-data directory escapes configured root for id ${JSON.stringify(profileId)}`);
    }
    return dir;
  }

  /** Free bytes on the drive that holds profile data; null when it cannot be read. */
  dataDriveFreeBytes(): number | null {
    try {
      const stats = statfsSync(resolve(this.dataRoot));
      return stats.bavail * stats.bsize;
    } catch {
      return null;
    }
  }

  /**
   * The font pack this profile needs on this computer, if any. AliasMode Chromium uses the packs of
   * Firefox for a Windows or Mac profile on a computer of another system.
   */
  private fontPack(profile: Profile): FirefoxFontPack | undefined {
    if (profile.engine === "firefox") {
      return profile.firefox ? firefoxFontPackFor(firefoxPersonaOs(profile), this.hostPlatform) : undefined;
    }
    if (!profile.chromiumRuntime || !supportsChromium155Host(this.hostPlatform, this.hostArch)) return undefined;
    const persona = profile.platformOs || platformFromUA(profile.ua);
    return persona === "windows" || persona === "macos" ? firefoxFontPackFor(persona, this.hostPlatform) : undefined;
  }

  /**
   * Whether this launch runs on a computer that draws in software, for a persona of this computer's
   * Windows or Linux: it then shows the true software renderer and the profile's text bucket, with no
   * noise (software-host.ts, real-variation.ts). Another OS's persona keeps its identity.
   */
  private async softwareHost(profile: Profile, kind: EngineKind, executable: string): Promise<boolean> {
    const hostOs = hostPersonaOs(this.hostPlatform);
    if (hostOs === "macos") return false;
    const persona = kind === "firefox" ? firefoxPersonaOs(profile) : profile.chromiumRuntime && (profile.platformOs || platformFromUA(profile.ua));
    if (persona !== hostOs) return false;
    return await this.softwareRenderingFn(kind, executable, hostOs) === true;
  }

  /** The FONTCONFIG_FILE with these text settings, on Linux. */
  private textFontconfig(settings: TextBucket | undefined): string | undefined {
    if (this.hostPlatform !== "linux") return undefined;
    return writeTextBucketFontconfig(join(this.chromiumRuntimeRoot, "text-buckets"), settings, process.env.FONTCONFIG_FILE || undefined);
  }

  /** Install the profile's font pack, waiting for the download when no prefetch did it. */
  private async installFontPack(pack: FirefoxFontPack): Promise<string> {
    try {
      const fontsDir = await this.ensureFirefoxFontPackFn(this.chromiumRuntimeRoot, pack);
      this.fontPackPrefetchFailed.delete(pack.sha256);
      return fontsDir;
    } catch (error) {
      this.log(`${pack.os} font pack install failed: ${error instanceof Error ? error.message : String(error)}`);
      throw new BrowserLaunchError("preflight", "firefox_fonts_download");
    }
  }

  /**
   * Download in the background the font packs these profiles need, so their first open
   * does not wait. The first call also removes packs that are no longer pinned.
   */
  prefetchFirefoxFontPacks(profiles: readonly Profile[]): void {
    if (!this.fontPacksPruned) {
      this.fontPacksPruned = true;
      pruneFirefoxFontPacks(this.chromiumRuntimeRoot);
    }
    const packs = new Set(profiles.flatMap((profile) => this.fontPack(profile) ?? []));
    for (const pack of packs) {
      if (this.fontPackPrefetchFailed.has(pack.sha256)) continue;
      this.ensureFirefoxFontPackFn(this.chromiumRuntimeRoot, pack).catch((error) => {
        this.fontPackPrefetchFailed.add(pack.sha256);
        this.log(`Firefox ${pack.os} font pack download failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
  }

  /**
   * Download in the background the browser runtimes and Firefox font packs these profiles
   * need, so their first open does not wait. The first call also removes runtimes and packs
   * that are no longer pinned. A download that failed here is not started again in this run;
   * opening a profile still tries it.
   */
  prefetchBrowserRuntimes(profiles: readonly Profile[]): void {
    this.prefetchFirefoxFontPacks(profiles);
    if (!this.runtimesPruned) {
      this.runtimesPruned = true;
      const inUse = this.store.listLaunches().flatMap((launch) => launch.binaryPath ? [launch.binaryPath] : []);
      pruneBrowserRuntimes(this.chromiumRuntimeRoot, inUse, this.hostPlatform, this.hostArch);
      pruneSharedDownloads(this.chromiumRuntimeRoot);
    }
    const chromium = profiles.filter((profile) => (profile.engine ?? "chromium") === "chromium");
    if (chromium.some((profile) => !profile.chromiumRuntime) && this.downloadsCloakBrowser()) {
      this.prefetchRuntime("CloakBrowser", this.ensureDownloadedCloakBrowserFn);
    }
    if (chromium.some((profile) => profile.chromiumRuntime) && supportsChromium155Host(this.hostPlatform, this.hostArch)) {
      this.prefetchRuntime("AliasMode Chromium", this.ensureAliasmodeChromiumFn, (executable) => this.shareStoppedProfilesComponents(executable));
    }
  }

  private prefetchRuntime(label: string, ensure: (root: string) => Promise<string>, ready?: (executable: string) => Promise<void>): void {
    if (this.runtimePrefetches.has(label)) return;
    this.runtimePrefetches.add(label);
    ensure(this.chromiumRuntimeRoot).then((executable) => ready?.(executable)).catch((error) => {
      this.log(`${label} download failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  /**
   * Once per run, when the Chromium 155 runtime is ready, also share the components of the 155
   * profiles that are stopped now. A profile that is not opened again then gives back its copies too.
   */
  private async shareStoppedProfilesComponents(executable: string): Promise<void> {
    const componentsDir = chromiumComponentsDir(executable, this.hostPlatform);
    if (!componentsDir) return;
    const startedAt = Date.now();
    let checked = 0;
    for (const { id, chromiumRuntime } of this.store.listProfiles()) {
      if (!chromiumRuntime || this.startsInFlight.has(id) || this.stopsInFlight.has(id) || this.cacheClears.has(id) || this.store.getLaunch(id)) continue;
      // A start that begins now waits for this, as it does for the cleanup after a stop.
      const sharing: Promise<void> = this.clearCacheDirs(id, ["component_crx_cache"], "Chromium component cleanup")
        .then(() => this.shareComponents(id, componentsDir))
        .finally(() => {
          if (this.cacheClears.get(id) === sharing) this.cacheClears.delete(id);
        });
      this.cacheClears.set(id, sharing);
      await sharing;
      checked++;
    }
    this.log(`Chromium 155 components shared: ${checked} stopped profiles checked (${Date.now() - startedAt}ms)`);
  }

  /** The desktop apps ship no CloakBrowser; they download the pinned build on first use. */
  private downloadsCloakBrowser(): boolean {
    return !!cloakBrowserExecutableSha256(this.hostPlatform, this.hostArch) && !this.binaryPath;
  }

  /** Validate the deployment pin without reading the configured binary. */
  private approvedBinarySha256(engine: BinaryKind = "chromium"): string {
    if (engine === "aliasmode") return ALIASMODE_CHROMIUM_EXECUTABLE_SHA256;
    if (engine === "chromium" && this.downloadsCloakBrowser()) {
      return cloakBrowserExecutableSha256(this.hostPlatform, this.hostArch)!;
    }
    const expected = engine === "firefox" ? this.expectedFirefoxBinarySha256 : this.expectedBinarySha256;
    if (this.unsafeDisableIdentityGates) {
      return /^[a-f0-9]{64}$/.test(expected) ? expected : "0".repeat(64);
    }
    if (!/^[a-f0-9]{64}$/.test(expected)) {
      throw new BrowserLaunchError("preflight", engine === "firefox" ? "firefox_setup" : "chromium_setup");
    }
    return expected;
  }

  /** Hash and canonicalize the exact executable before every fresh generation. */
  private async verifyConfiguredBinary(
    forceHash = false,
    engine: BinaryKind = "chromium",
    readAgain = true,
  ): Promise<{ path: string; sha256: string }> {
    const expected = this.approvedBinarySha256(engine);
    let binaryPath = engine === "firefox" ? this.firefoxBinaryPath : this.binaryPath;
    if (engine === "aliasmode") {
      try {
        binaryPath = await this.ensureAliasmodeChromiumFn(this.chromiumRuntimeRoot);
      } catch (error) {
        this.log(`AliasMode Chromium install failed: ${error instanceof Error ? error.message : String(error)}`);
        throw new BrowserLaunchError("preflight", "chromium155_download");
      }
    } else if (engine === "chromium" && this.downloadsCloakBrowser()) {
      try {
        binaryPath = await this.ensureDownloadedCloakBrowserFn(this.chromiumRuntimeRoot);
      } catch (error) {
        this.log(`CloakBrowser install failed: ${error instanceof Error ? error.message : String(error)}`);
        throw new BrowserLaunchError("preflight", "cloakbrowser_download");
      }
    }
    if (this.unsafeDisableIdentityGates) return { path: binaryPath, sha256: expected };
    if (!binaryPath) throw new Error(`${engine} binary path is not configured`);

    let path: string;
    let stat: ReturnType<typeof statSync>;
    try {
      path = realProgramPath(binaryPath);
      stat = statSync(path);
    } catch {
      throw new Error(`approved ${engine} binary cannot be read`);
    }
    if (!stat.isFile()) throw new Error(`${engine} binary is not a regular file`);

    const key = [expected, path, stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":");
    if (!forceHash && this.verifiedBinaryCache?.key === key) return this.verifiedBinaryCache;
    if (!forceHash && this.binaryVerificationInFlight?.key === key) return this.binaryVerificationInFlight.promise;

    let promise!: Promise<{ path: string; sha256: string }>;
    promise = sha256FileCached(path)
      .then((actual) => {
        // Detect an updater replacing the executable while it is being read.
        // The forced pre-spawn pass below also closes the longer preflight
        // window between the initial approval check and process creation.
        // It reads the file again only when its identity (inode, size, mtime, ctime) changed.
        let finalPath: string;
        let finalStat: ReturnType<typeof statSync>;
        try {
          finalPath = realProgramPath(binaryPath);
          finalStat = statSync(path);
        } catch (error) {
          throw new Error(
            `approved CloakBrowser binary changed while it was being verified: ` +
            (error instanceof Error ? error.message : String(error)),
          );
        }
        const finalKey = [expected, finalPath, finalStat.dev, finalStat.ino, finalStat.size, finalStat.mtimeMs, finalStat.ctimeMs].join(":");
        if (finalPath !== path || finalKey !== key || !finalStat.isFile()) {
          // macOS updates the ctime of a new app's unchanged executable shortly after its first starts.
          if (readAgain) return this.verifyConfiguredBinary(true, engine, false);
          throw new Error("approved CloakBrowser binary changed while it was being verified; refusing to launch");
        }
        if (actual !== expected) {
          throw new Error(
            `CloakBrowser kernel hash mismatch for ${path}: expected ${expected}, measured ${actual}; refusing to launch`,
          );
        }
        const verified = { key, path, sha256: actual };
        this.verifiedBinaryCache = verified;
        return verified;
      })
      .finally(() => {
        if (this.binaryVerificationInFlight?.promise === promise) this.binaryVerificationInFlight = undefined;
      });
    if (!forceHash) this.binaryVerificationInFlight = { key, promise };
    return promise;
  }

  /**
   * Durable, secret-safe revision of every input that determines the browser
   * persona. Proxy credentials are covered by the hash but never persisted.
   */
  private launchPersonaDigest(profile: Profile, binarySha256: string, headless: boolean, autofill = !!this.autofill): string {
    const extensions = (profile.extensions ?? []).map((id) => ({
      id,
      loadDir: this.store.getExtension(id)?.loadDir ?? null,
    }));
    const serialized = JSON.stringify({
      schema: 2,
      ...(profile.engine === "firefox" ? { engine: "firefox", firefox: profile.firefox } : {}),
      binarySha256,
      host: [this.hostPlatform, this.hostArch],
      headless,
      // Fixed, so a browser that an earlier version of the app started is still recognised.
      windowScale: [0.65, 0.9],
      ua: profile.ua,
      platform: profile.platform,
      proxy: profile.proxy,
      ...(profile.proxy ? { proxyWebRtcPolicy: webRtcPolicy(profile) } : { webRtcPolicy: webRtcPolicy(profile) }),
      timezone: profile.timezone,
      ...(profile.locale ? { locale: profile.locale } : {}),
      screen: [profile.screenWidth, profile.screenHeight],
      // Only when not 1, so the digest of every other launch does not change.
      ...((this.pixelRatio(profile) ?? 1) !== 1 ? { deviceScale: this.pixelRatio(profile) } : {}),
      fingerprintSeed: profile.fingerprintSeed,
      // Only when present, so the digest of a profile without stored hardware does not change.
      ...(profile.hardware ? { hardware: profile.hardware } : {}),
      extensions,
      ...(autofill ? { autofill: AUTOFILL_EXTENSION_REVISION } : {}),
    });
    return createHash("sha256").update(serialized).digest("hex");
  }

  /** A survivor is reusable only with its exact launch-time kernel and persona. */
  private assertStoredLaunchPersona(stored: Profile, launch: LaunchInfo, approvedSha256: string): void {
    // Edits saved while the browser runs apply at its next start; it keeps its launch identity.
    const profile = launchedProfile(stored, launch);
    if ((profile.engine ?? "chromium") !== (launch.engine ?? "chromium")) {
      throw new Error("live browser engine differs from the stored profile");
    }
    if (!launch.binaryPath || !launch.userDataDir) {
      throw new Error("legacy launch is missing its executable or user-data identity");
    }
    if (!launch.binarySha256 || launch.binarySha256 !== approvedSha256) {
      throw new Error(
        `live browser kernel revision ${launch.binarySha256 || "<unrecorded>"} ` +
        `does not match approved revision ${approvedSha256}`,
      );
    }
    if (launch.headless === undefined) {
      throw new Error("legacy launch is missing its headless mode");
    }
    const expectedPersona = this.launchPersonaDigest(profile, approvedSha256, launch.headless);
    // Pre-autofill browsers keep their exact persona and gain the helper only after a fresh launch.
    const preAutofillPersona = this.launchPersonaDigest(profile, approvedSha256, launch.headless, false);
    if (!launch.personaDigest || (launch.personaDigest !== expectedPersona && launch.personaDigest !== preAutofillPersona)) {
      throw new Error("live browser persona or launch mode differs from the current approved profile revision");
    }
  }

  /**
   * Firefox enables a signed `<id>.xpi` in the profile's extensions folder at its next start
   * (the engine sets autoDisableScopes 0). A list file records which files AliasMode placed,
   * so unassigning removes only those and never an add-on the user installed in the browser.
   */
  private syncFirefoxAddons(profile: Profile, userDataDir: string): void {
    const dir = join(userDataDir, "extensions");
    const listPath = join(userDataDir, "aliasmode-addons.json");
    let placed: string[] = [];
    try { placed = JSON.parse(readFileSync(listPath, "utf8")); } catch {}
    const assigned: string[] = [];
    const missing: string[] = [];
    for (const id of profile.extensions ?? []) {
      if (!isFirefoxAddonId(id)) continue;
      const addon = this.store.getExtension(id);
      if (!addon || !existsSync(addon.loadDir)) { missing.push(id); continue; }
      mkdirSync(dir, { recursive: true });
      const target = join(dir, `${id}.xpi`);
      // Copy only on change: a new file time makes Firefox reinstall the add-on.
      if (!existsSync(target) || !readFileSync(target).equals(readFileSync(addon.loadDir))) copyFileSync(addon.loadDir, target);
      assigned.push(id);
    }
    for (const id of Array.isArray(placed) ? placed : []) {
      if (typeof id === "string" && isFirefoxAddonId(id) && !assigned.includes(id)) rmSync(join(dir, `${id}.xpi`), { force: true });
    }
    if (assigned.length || placed.length) writeFileSync(listPath, JSON.stringify(assigned));
    if (missing.length) {
      this.log(`profile ${profile.id}: assigned add-on${missing.length > 1 ? "s" : ""} ${missing.join(", ")} not installed on this device; skipped`);
    }
  }

  private assertHostCompatibility(profile: Profile): void {
    if (profile.engine === "firefox") {
      if (!profile.firefox || profile.firefox.version !== 1 || profile.firefox.runtimeVersion !== FIREFOX_RUNTIME_VERSION) {
        throw new BrowserLaunchError("preflight", "firefox_configuration");
      }
      if (this.enforceHostCompatibility && !supportsFirefoxHost(this.hostPlatform, this.hostArch)) {
        throw new BrowserLaunchError("preflight", "firefox_host");
      }
      return;
    }
    // Checked before the runtime download: Chrome would stop at once with "No usable sandbox".
    if (this.chromiumSandboxBlockedFn()) throw new BrowserLaunchError("preflight", "chromium_sandbox");
    if (!this.enforceHostCompatibility) return;
    if (profile.chromiumRuntime && !supportsChromium155Host(this.hostPlatform, this.hostArch)) {
      throw new BrowserLaunchError("preflight", "chromium155_host");
    }
    if (isMobileUserAgent(profile.ua)) {
      throw new BrowserLaunchError("preflight", "persona_mobile");
    }
    // Cross-OS desktop spoofing is supported: CloakBrowser applies the persona's
    // platform/brand via --fingerprint-* flags regardless of the host OS (the
    // same way AdsPower/Multilogin run a Windows persona on a Mac), so the host
    // OS/arch is no longer pinned to the persona. We still require a recognized
    // DESKTOP persona — a desktop browser cannot coherently emulate a mobile one.
    if (profile.ua.trim() && !platformFromUA(profile.ua)) {
      throw new BrowserLaunchError("preflight", "persona_unsupported");
    }
  }

  /**
   * The proxy exit IP that AliasMode Firefox and Chromium 155 on Windows show as WebRTC's public
   * address. Without an answer WebRTC stays as before: on the proxy, with no public address.
   */
  private webRtcExitIp(profile: Profile, exit: ExitLocation | null): string | undefined {
    if (!profile.proxy || !this.lookupExitLocationFn) return undefined;
    const ip = exit?.ip;
    this.log(ip ? `${profile.id}: proxy exit IP found for WebRTC` : `${profile.id}: proxy exit IP not found; WebRTC keeps no public address`);
    return ip;
  }

  /** The loopback ports this launch's pages must find closed (ports.ts closedLoopbackPorts). */
  private closedLoopbackPorts(relayPort?: number): string {
    return closedLoopbackPorts({ apiPort: ALIASMODE_PORT, debugPorts: this.portRange, relayPort, autofillPort: this.autofill?.port });
  }

  /** Where the profile's pages are, from the same proxy exit lookup as its timezone. Nothing without a proxy. */
  private exitGeolocation(profile: Profile, exit: ExitLocation | null): ProfileGeolocation | undefined {
    return profile.proxy ? profileGeolocation(exit, profile.timezone, profile.fingerprintSeed) ?? undefined : undefined;
  }

  /**
   * Build the full CloakBrowser argv for a launch. Identity flags come from
   * the stored profile; `port`/`userDataDir` are per-launch session detail;
   * `launchArgs` are the ephemeral chrome flags automation passes through.
   */
  buildArgs(
    profile: Profile,
    port: number,
    userDataDir: string,
    launchArgs: string[],
    relayPort?: number,
    headless = this.headless,
    restoreLastSession = false,
    webRtcIp?: string,
    keepAlive = false,
    geolocation?: ProfileGeolocation,
    softwareHost = false,
    fonts?: { os: FirefoxFontPack["os"]; dir: string },
  ): string[] {
    const { chromeArgs } = splitLaunchUrls(launchArgs);
    const forwardedArgs = validateForwardedLaunchArgs(chromeArgs);
    // Each profile opens in its own window size and place (launchWindow); the screen its pages read
    // comes from --fingerprint-screen-*. Both are in the pixels that pages measure; see pageScreen.
    const screen = this.pageScreen(profile);
    const timezone = canonicalTimezone(profile.timezone);
    const fingerprintProfile = timezone !== screen.timezone ? { ...screen, timezone } : screen;
    const system = profile.platformOs || platformFromUA(profile.ua) || hostPersonaOs(this.hostPlatform);
    const window = launchWindow(screen, system, this.displayAvail(this.pixelRatio(profile) ?? 1));
    const args = [
      `--remote-debugging-port=${port}`,
      `--remote-debugging-address=127.0.0.1`,
      `--user-data-dir=${userDataDir}`,
      `--window-size=${window.width},${window.height}`,
      `--window-position=${window.left},${window.top}`,
      `--no-first-run`,
      `--no-default-browser-check`,
      // The session launcher opens the window MINIMIZED (/MIN) so it doesn't steal focus, and
      // Chromium treats a minimized window as backgrounded. This keeps its renderer at normal process
      // priority for the CDP-driven login; a page cannot read that priority. Timer throttling and
      // window occlusion stay as in Chrome: turning them off let a hidden tab run 10 ms timers ~98
      // times a second instead of once, and kept a covered window "visible", which pages can measure.
      // CDP commands, network loads and the fingerprint probe do not wait on page timers.
      // --disable-background-mode lets Chromium exit when its last window closes.
      `--disable-background-mode`,
      `--disable-renderer-backgrounding`,
      // Cap the per-profile HTTP disk cache. Chromium otherwise sizes it from free disk,
      // and across thousands of Cloud profiles that reached 166 GB on one operator's
      // machine. Cookies/site data are separate stores; this only trims asset caching.
      `--disk-cache-size=${20 * 1024 * 1024}`,
      ...deriveFingerprintFlags(fingerprintProfile, undefined, softwareHost, chromiumNoise(this.hostPlatform), hostPersonaOs(this.hostPlatform)),
      // How this profile draws text on Windows; on a computer that draws in software, its text bucket (real-variation.ts).
      ...(this.hostPlatform !== "win32" || !profile.chromiumRuntime ? []
        : softwareHost ? chromiumTextBucketArgs(textBucket(profile.fingerprintSeed, "windows")) : chromiumTextCurveArgs(profile.fingerprintSeed)),
      // Only profiles made with the engine's second media device table; the rest keep their devices.
      ...chromiumMediaArgs(profile),
      ...chromiumGpuCatalogueArgs(profile),
      // A Windows or Mac profile on another system: the font files of its system, which the engine shows as that system does.
      // An older Mac profile keeps the release that its seed drew: no Mac goes back from 26 to 15.
      ...chromiumOsReleaseArgs(profile, fonts?.os === "windows" ? FONT_PACK_RELEASE.windows : undefined),
      ...(fonts ? [`--aliasmode-${fonts.os === "macos" ? "mac" : "windows"}-fonts=${fonts.dir}`] : []),
    ];
    // Chromium builds with different signatures share one "Chromium Safe Storage" Keychain item,
    // and macOS stops the second build with a password prompt. The runtimes that the app
    // downloads on macOS keep their cookie key out of the Keychain instead.
    if (this.hostPlatform === "darwin" && (profile.chromiumRuntime || this.downloadsCloakBrowser())) {
      args.push("--use-mock-keychain");
    }
    // On Linux they would share the desktop keyring item the same way, and a locked or missing
    // keyring stops the browser with a password dialog.
    if (this.hostPlatform === "linux" && (profile.chromiumRuntime || this.downloadsCloakBrowser())) {
      args.push("--password-store=basic");
    }
    // Chrome blocks WebGL on a Windows computer with no graphics card, and in most remote desktop
    // sessions. Chromium 155 then shows no card at all. With the blocklist ignored, it shows the
    // card that the profile seed selects, with WebGL 2 and WebGPU to match.
    // A profile that shows this computer's software drawing keeps the blocklist, as stock Chrome does:
    // no WebGPU adapter, no WebGL timer, no context for a page that refuses slow drawing.
    if (this.hostPlatform === "win32" && profile.chromiumRuntime && !softwareHost) args.push("--ignore-gpu-blocklist");
    // Chromium 155 draws pages at this scale. Without it, Windows stretches pages drawn at 100%
    // on a 125% or 150% display and they look blurry. Elsewhere the window has the computer's own scale, and
    // a profile of another system keeps the pixel ratio of its Windows computer.
    const ratio = this.pixelRatio(profile);
    if (this.hostPlatform === "win32" && ratio) args.push(`--force-device-scale-factor=${ratio}`);
    else if (ratio && system !== hostPersonaOs(this.hostPlatform)) args.push(`--fingerprint-pixel-ratio=${ratio}`);
    // The engine shows the label in the native window title and leaves page titles alone.
    if (this.nativeWindowLabel(profile)) {
      const displayNo = profileDisplayNo(profile.customNo, this.store.getSerial(profile.id));
      // Windows drops trailing spaces from switch values, so the engine adds the space itself.
      args.push(`--aliasmode-window-label=${buildWindowLabel(profile.name, displayNo).trimEnd()}`);
      // The engine draws the badge on the browser's taskbar, Dock and window icons; an engine
      // without the switch ignores it.
      const badge = profileBadge(profile.name, displayNo);
      if (badge) args.push(`--aliasmode-window-badge=${badge}`);
    }
    args.push(`--force-webrtc-ip-handling-policy=${webRtcPolicy(profile)}`);
    // The engine sends no WebRTC packet behind the proxy, and shows a page the proxy's exit IP as
    // its public address, as a browser at that exit would, in place of no candidate at all.
    if (webRtcIp && this.chromiumWebRtcIp(profile)) args.push(`--fingerprint-webrtc-ip=${webRtcIp}`);
    // navigator.geolocation answers with a place near the proxy exit (profileGeolocation), never this computer's.
    if (geolocation && profile.chromiumRuntime) {
      args.push(`--fingerprint-geolocation=${geolocation.latitude},${geolocation.longitude},${geolocation.accuracy}`);
    }
    // Pages find the app's own local services and remote-desktop servers on this computer closed.
    if (profile.chromiumRuntime) args.push(`--aliasmode-closed-loopback-ports=${this.closedLoopbackPorts(relayPort)}`);
    if (profile.chromiumRuntime && this.hostPlatform === "darwin") args.push(`--aliasmode-shader-cache=${macShaderCacheName(profile.id)}`);
    if (profile.chromiumRuntime) args.push(`--aliasmode-shared-downloads=${sharedDownloadsDir(this.chromiumRuntimeRoot)}`);
    // We launch the raw stealth chromium binary, which behaves like stock
    // Chromium: the PRESENCE of --headless (any value, even "false") turns
    // headless ON. So headful = omit the flag entirely; headless = pass it.
    // Headful matches AdsPower (real windows) and avoids the headless signal.
    if (headless) args.push("--headless=new");
    // Without it a headless display has 800x600, and pop-ups and fullscreen pages get no larger.
    if (headless && profile.chromiumRuntime) {
      const { screenWidth, screenHeight } = this.hostPlatform === "win32" ? profile : screen;
      args.push(`--screen-info={${screenWidth}x${screenHeight}}`);
    }
    // The same drawing with and without a window: strong checkers know SwiftShader's pictures.
    if (headless && profile.chromiumRuntime) args.push(...headlessDrawingArgs(hostPersonaOs(this.hostPlatform)));
    if (restoreLastSession) args.push("--restore-last-session");
    // Only AliasMode's own builds keep running after the last window closes with a usable browser
    // context. On macOS the process stays without it, but reading cookies then fails.
    if (keepAlive && profile.chromiumRuntime && ALIASMODE_CHROMIUM_KEEP_ALIVE) {
      args.push("--aliasmode-keep-alive");
    }
    // Relayed proxies use a loopback HTTP endpoint. Everything else uses the
    // upstream proxy flag directly.
    if (relayPort) args.push(`--proxy-server=http://127.0.0.1:${relayPort}`);
    else {
      const proxy = proxyServerFlag(profile);
      if (proxy) args.push(proxy);
    }
    // Load any assigned (unpacked) extensions. Resolve ids → install dirs and
    // skip any that are not installed on this device. --disable-extensions-except
    // keeps the set to the built-in helper and assigned extensions. (Proxy auth uses the relay.)
    const extDirs: string[] = [];
    const missingExtensionIds: string[] = [];
    for (const id of profile.extensions ?? []) {
      if (isFirefoxAddonId(id)) continue;
      const extension = this.store.getExtension(id);
      if (extension) extDirs.push(extension.loadDir);
      else missingExtensionIds.push(id);
    }
    if (missingExtensionIds.length) {
      const plural = missingExtensionIds.length > 1;
      this.log(
        `profile ${profile.id}: assigned extension${plural ? "s" : ""} ${missingExtensionIds.join(", ")} ` +
        `${plural ? "are" : "is"} not installed on this device; skipped`,
      );
    }
    const hasAssignedExtensions = extDirs.length > 0;
    if (this.autofill) extDirs.unshift(autofillExtensionDir(userDataDir));
    if (extDirs.length) {
      args.push(`--load-extension=${extDirs.join(",")}`);
      if (hasAssignedExtensions) args.push(`--disable-extensions-except=${extDirs.join(",")}`);
    }
    // OWNERSHIP MARKERS ARE LOAD-BEARING: AliasMode contributes its distinct
    // --aliasmode-launcher-pid through baseArgs, while an automation client may
    // contribute --automation-launcher-pid through chromeArgs. Never collapse the
    // two namespaces: Automation must be able to reap its abandoned browser after
    // it crashes even when this long-running manager remains alive. Keep base
    // args before caller-supplied ephemeral args as the general override order.
    // Chromium 155 binds a Google login to the computer's TPM chip (Device Bound Session Credentials).
    // Its cookies then cannot renew on another device or after the Cloud copy replaces them, and Google
    // signs the account out. CloakBrowser 146 ships with this binding off. Chromium reads only the last
    // --disable-features, so a forwarded one joins this list.
    const disableFeatures = "--disable-features=";
    if (profile.chromiumRuntime) {
      // Chrome refuses a certificate that is in no public log. Chromium's source turns that check on only in
      // Google's own build, so a page could tell the two apart by one server with such a certificate.
      // Built-in AI answers as Chrome does on a computer that cannot run its model, so a click on a page never
      // downloads gigabytes through the profile's proxy. All three AI parts belong together: without the class
      // "none" or with the processor path on, Chrome downloads the model.
      args.push("--enable-features=CertificateTransparencyAskBeforeEnabling,OnDeviceAiDefaultEnabled,"
        + "OnDeviceModelPerformanceParams:compatible_on_device_performance_classes/none");
      // A site can ask whether its own Windows app is installed, and every profile of the computer gave the same answer.
      // OpenXR is a VR headset of the computer: a page asks for one without a permission, and no Mac or Linux has it.
      // Google's server for forms refuses the key of this build, so every page with a form sent a request that no Chrome sends.
      const features = ["DeviceBoundSessions", "EnableBoundSessionCredentials", "OnDeviceModelCpuBackend", "FilterInstalledAppsWinMatching", "OpenXR", "AutofillServerCommunication"];
      if (this.hostPlatform === "win32") features.push(...WINDOWS_AUTOFILL_CHECKS);
      // Stock Chrome without a working card no longer falls back to SwiftShader for pages: it has no WebGL
      // on Linux and in a Mac's virtual machine, and Microsoft's Basic Render Driver on Windows. The engine
      // keeps that fallback for a claimed card, so a profile that shows the computer's own card turns it off.
      if (args.includes(CHROMIUM_HOST_GPU_ARG)) features.push("AllowSwiftShaderFallback");
      // A Mac's scroll bars lie over the page and take no room; those of Windows and Linux are 15 px wide.
      if (this.hostPlatform === "darwin" && system !== "macos") features.push("OverlayScrollbar");
      for (const arg of forwardedArgs) if (arg.startsWith(disableFeatures)) features.push(arg.slice(disableFeatures.length));
      args.push(`${disableFeatures}${features.join(",")}`);
      // A Google web login also signs Chromium 155 itself in (Dice). The build has no OAuth client,
      // so Chromium keeps that account without a token, and on the next open its account reconciler
      // calls accounts.google.com/Logout?source=ChromiumAccountReconcilorDice: Google ends the web
      // session and every Google cookie is gone. Keep browser sign-in off so web logins stay web-only.
      args.push("--allow-browser-signin=false");
      // A Windows server has its animations off, so every profile there told pages that it wants less motion.
      args.push("--force-prefers-no-reduced-motion");
    }
    args.push(...this.baseArgs, ...forwardedArgs.filter((arg) => !profile.chromiumRuntime || !arg.startsWith(disableFeatures)));
    return args;
  }

  async navigate(ws: string, urls: string[], replacePages = false): Promise<void> {
    if (urls.length === 0 && !replacePages) return;
    await this.navigateFn(ws, urls, replacePages);
  }

  private identityCertificationKey(profileId: string): string | null {
    const launch = this.store.getLaunch(profileId);
    const stored = this.store.getProfile(profileId);
    if (!stored || !launch) return null;
    const profile = launchedProfile(stored, launch);
    return JSON.stringify([
      profile.engine,
      profile.firefox,
      launch.firefoxOwner?.generation,
      profile.ua,
      profile.proxy,
      profile.proxyError ?? null,
      profile.timezone,
      profile.locale,
      profile.platform,
      profile.extensions,
      profile.screenWidth,
      profile.screenHeight,
      profile.fingerprintSeed,
      launch.debugPort,
      launch.ws,
      launch.startedAt,
      launch.binaryPath,
      launch.userDataDir,
      launch.binarySha256,
      launch.personaDigest,
    ]);
  }

  /**
   * The pixel ratio that pages of an AliasMode Chromium profile read on every computer: the display scale
   * of its first open on Windows, or 1 or 2 for a Mac. Undefined before that open on a Mac or Linux
   * computer, where the engine picks one.
   */
  private pixelRatio(profile: Profile): number | undefined {
    const scale = profile.displayScale ?? (this.hostPlatform === "win32" ? this.hostScale : undefined);
    if (!profile.chromiumRuntime || !scale) return undefined;
    return pixelRatioOf(profile.platformOs || platformFromUA(profile.ua) || "", scale, profile.screenHeight);
  }

  /**
   * The profile with its screen in the pixels that pages measure. At a pixel ratio of 1.25, Chrome reports
   * a 1920x1080 screen as 1536x864, and the window and window-fit use the same size.
   */
  private pageScreen(profile: Profile): Profile {
    const scale = this.pixelRatio(profile) ?? 1;
    if (scale === 1) return profile;
    // Chrome rounds a scaled screen up, in 32-bit floats: 1920x1080 at 1.75 is 1098x618. A profile made
    // before Chromium 160 keeps the size it always showed.
    const css = profile.identity?.gpuCatalogue
      ? (pixels: number) => Math.ceil(Math.fround(pixels * Math.fround(1 / scale)))
      : (pixels: number) => Math.round(pixels / scale);
    return { ...profile, screenWidth: css(profile.screenWidth), screenHeight: css(profile.screenHeight) };
  }

  /** The display's available area in the pixels of pages that Windows draws at `ratio`; hostAvail has the computer's scale. */
  private displayAvail(ratio: number): { width: number; height: number } | null {
    if (!this.hostAvail || this.hostPlatform !== "win32") return this.hostAvail;
    const scale = this.hostScale / ratio;
    return { width: Math.floor(this.hostAvail.width * scale), height: Math.floor(this.hostAvail.height * scale) };
  }

  /**
   * AliasMode's own Chromium 155 builds show --fingerprint-webrtc-ip behind the HTTP proxy they always get.
   */
  private chromiumWebRtcIp(profile: Profile): boolean {
    return !!profile.proxy && !!profile.chromiumRuntime && ALIASMODE_CHROMIUM_WEBRTC_IP;
  }

  /** AliasMode's own Chromium 155 builds take the window label as a launch switch. Pages can read a title script, so CloakBrowser gets no label. */
  private nativeWindowLabel(profile: Profile): boolean {
    return !!profile.chromiumRuntime && ALIASMODE_CHROMIUM_WINDOW_LABEL;
  }

  private startWindowFit(profile: Profile, ws: string, sample: FingerprintSample | null): void {
    const profileId = profile.id;
    this.windowFits.get(profileId)?.stop();
    const claimed = this.pageScreen(profile);
    const fit = this.watchWindowFitFn!(ws, claimedScreenArea(claimed, sample), {
      scale: this.hostPlatform === "win32" ? this.pixelRatio(profile) : 1,
      screen: { width: claimed.screenWidth, height: claimed.screenHeight },
      log: (msg) => this.log(`${profileId}: ${msg}`),
      onClose: () => { if (this.windowFits.get(profileId) === fit) this.windowFits.delete(profileId); },
    });
    this.windowFits.set(profileId, fit);
  }

  /** A browser adopted from before an app restart gets the same window watch as a fresh launch. */
  private async watchSurvivorWindow(profileId: string): Promise<void> {
    if (!this.watchWindowFitFn || this.windowFits.has(profileId)) return;
    const profile = this.store.getProfile(profileId);
    const launch = this.store.getLaunch(profileId);
    if (!profile?.chromiumRuntime || !launch || launch.headless || launch.engine === "firefox") return;
    const ws = await this.probeLaunchCdp(launch);
    if (ws && !this.windowFits.has(profileId)) this.startWindowFit(launchedProfile(profile, launch), ws, null);
  }

  private markIdentityCertified(profileId: string): void {
    const key = this.identityCertificationKey(profileId);
    if (key) this.certifiedLaunches.set(profileId, key);
    const launch = this.store.getLaunch(profileId);
    const generation = launch ? `${launch.debugPort}:${launch.startedAt}` : "";
    if (generation && this.provenGenerations.get(profileId)?.generation !== generation) {
      this.provenGenerations.set(profileId, { generation, staleLogged: false });
    }
  }

  private isIdentityCertified(profileId: string): boolean {
    const key = this.identityCertificationKey(profileId);
    return !!key && this.certifiedLaunches.get(profileId) === key;
  }

  private clearIdentityCertification(profileId: string, keepProvenGeneration = false): void {
    this.certifiedLaunches.delete(profileId);
    if (!keepProvenGeneration) this.provenGenerations.delete(profileId);
  }

  /** Set the cookies added while the profile was closed, then forget them. A failure keeps them for the next start. */
  private async applyPendingCookies(profileId: string, ws: string): Promise<void> {
    const pending = this.store.getPendingCookies(profileId);
    if (!pending.length) return;
    const current = pending.filter(cookieIsCurrent);
    try {
      if (current.length) await this.setCookiesFn(ws, current);
      this.store.clearPendingCookies(profileId, pending);
      this.log(`${profileId}: set ${current.length} cookie(s) added while it was closed`);
    } catch (err) {
      this.log(`${profileId}: cookies added while it was closed could not be set; kept for the next start (${err instanceof Error ? err.message : err})`);
    }
  }

  private requireUnchangedProfile(profileId: string, snapshot: string, stage: string): Profile {
    const current = this.store.getProfile(profileId);
    if (!current) throw new LaunchRefusal("profile_missing", `profile ${profileId} was deleted during ${stage}; launch aborted`);
    if (JSON.stringify(current) !== snapshot) {
      throw new LaunchRefusal("profile_changed", `profile ${profileId} changed during ${stage}; launch aborted—retry with the current identity`);
    }
    return current;
  }

  /**
   * Kill any process still holding this profile's persistent user-data dir before a
   * FRESH spawn. Reaching the fresh-launch path means aliasmode already established that
   * no launch it tracks owns this profile, so such a process is a leak from an earlier
   * run (a crashed manager, a force-killed reconnect, an automation run that died mid-login).
   *
   * Leaving it is FATAL and silent on Windows: Chromium's process singleton there is a
   * message window keyed on the user-data dir — not the POSIX SingletonLock file
   * clearStaleProfileState deletes — so a second launch on the same dir hands its command
   * line to the LIVE instance and exits immediately. Nothing ever listens on the new debug
   * port, and the launch dies as an unexplained "CDP endpoint not ready within 60000ms".
   *
   * findOwnedBrowserPids cannot catch these: it matches the RECORDED debug port as well as
   * the dir, so a leaked browser from an earlier port never matches it.
   */
  private async reapForeignProfileDirHolders(profileId: string, userDataDir: string): Promise<void> {
    if (this.skipDefaultProfileDirHolderScan) return;
    const scan = async (): Promise<number[]> => {
      let holders: number[] | null;
      try {
        holders = await this.findProfileDirHolderPidsFn(userDataDir);
      } catch {
        throw new BrowserLaunchError("profile_directory");
      }
      if (holders === null) {
        throw new BrowserLaunchError("profile_directory");
      }
      return holders;
    };

    const holders = await scan();
    if (holders.length === 0) return;
    this.log(
      `profile ${profileId}: ${holders.length} leaked process(es) still hold ${userDataDir} ` +
      `(pids ${holders.join(", ")}); reaping before launch so the new browser cannot hand off to them`,
    );
    for (const pid of holders) {
      try {
        await this.killPidFn(pid);
      } catch (err) {
        this.log(`profile ${profileId}: could not reap leaked pid ${pid} (${err instanceof Error ? err.message : err})`);
      }
    }

    const deadline = Date.now() + this.teardownTimeoutMs;
    while (true) {
      const remaining = await scan();
      if (remaining.length === 0) return;
      if (Date.now() >= deadline) {
        throw new BrowserLaunchError("profile_directory");
      }
      await Bun.sleep(this.teardownPollMs);
    }
  }

  private rememberFailedStartGeneration<T>(error: T, launch: LaunchGeneration): T {
    if (typeof error === "object" && error !== null) {
      this.failedStartGenerations.set(error, {
        debugPort: launch.debugPort,
        startedAt: launch.startedAt,
      });
    }
    return error;
  }

  private async rejectUnsafeExistingLaunch(profileId: string, stage: string, error: unknown): Promise<never> {
    const detail = error instanceof Error ? error.message : String(error);
    const existing = this.store.getLaunch(profileId);
    if (!existing && !this.procs.has(profileId)) throw error;
    this.clearIdentityCertification(profileId);
    const stopped = await this.doStop(profileId, existing ?? undefined);
    let failure: unknown;
    if (error instanceof BrowserLaunchError || error instanceof SessionRestoreError) {
      failure = error;
    } else {
      const message = stopped
        ? `${detail}; unsafe existing browser was stopped during ${stage} and process/CDP death was confirmed`
        : `${detail}; unsafe existing browser could not be confirmed stopped during ${stage}; launch ownership was retained`;
      failure = error instanceof LaunchRefusal ? new LaunchRefusal(error.reason, message) : new Error(message);
    }
    if (!stopped && existing) this.rememberFailedStartGeneration(failure, existing);
    throw failure;
  }

  failedStartGeneration(error: unknown): LaunchGeneration | undefined {
    return typeof error === "object" && error !== null
      ? this.failedStartGenerations.get(error)
      : undefined;
  }

  /**
   * Start (or return the already-running) browser for `profileId`.
   * Returns the CDP ws endpoint and debug port, AdsPower-style.
   *
   * Concurrent calls for the same profile coalesce onto one launch — see
   * `startsInFlight` — so an overlap can never spawn two browsers on the same
   * persistent user-data dir.
   */
  async start(
    profileId: string,
    launchArgs: string[] = [],
    opts: LaunchStartOptions = {},
  ): Promise<LaunchStartResult> {
    const stopping = this.stopsInFlight.get(profileId);
    const inFlight = this.startsInFlight.get(profileId);
    const requestedHeadless = opts.headless ?? this.headless;
    // Coalesce only starts in the same lifecycle generation. If the existing
    // start predates a stop, this call is the replacement queued after it.
    if (inFlight && (!stopping || this.startAfterStop.get(profileId) === stopping)) {
      if (this.startModesInFlight.get(profileId) !== requestedHeadless) {
        throw new BrowserLaunchError("mode_conflict");
      }
      return inFlight;
    }
    // Capture the predecessor before installing this start. The body is deferred
    // until after the map entry exists so even a synchronously-reentrant injected
    // fetch/spawn cannot start a duplicate. Capturing also avoids a wait cycle:
    // only the later transition waits for the one that was already registered.
    const cancel = new OpenCancel();
    let promise!: Promise<LaunchStartResult>;
    promise = Promise.resolve()
      .then(async () => {
        if (stopping) {
          this.log(`start ${profileId}: waiting for in-flight stop to settle`);
          await stopping;
        }
        this.startWarnings.delete(profileId);
        cancel.check();
        const result = await this.doStart(profileId, launchArgs, opts, cancel);
        this.watchLastWindow(profileId, opts, requestedHeadless);
        const warning = this.startWarnings.get(profileId);
        this.startWarnings.delete(profileId);
        return warning ? { ...result, warning } : result;
      })
      .catch((error) => {
        if (error instanceof LaunchCancelled) this.log(`start ${profileId}: closed while opening`);
        if (error instanceof BrowserLaunchError || error instanceof SessionRestoreError || error instanceof LaunchCancelled) {
          if (error instanceof BrowserLaunchError) this.log(`start ${profileId} rejected: ${error.guidance ?? error.failure}`);
          throw error;
        }
        this.log(`start ${profileId} rejected before launch: ${error instanceof Error ? error.message : String(error)}`);
        // The message stays in the log; the user sees which kind of refusal it was.
        const normalized = new BrowserLaunchError("preflight", error instanceof LaunchRefusal
          ? error.reason
          : error instanceof FirefoxOwnerError ? "firefox_unresponsive" : "unexpected");
        const retained = this.failedStartGeneration(error);
        if (retained) this.rememberFailedStartGeneration(normalized, retained);
        throw normalized;
      })
      .finally(() => {
        if (this.startsInFlight.get(profileId) === promise) {
          this.startsInFlight.delete(profileId);
          this.startModesInFlight.delete(profileId);
          this.startCancels.delete(profileId);
        }
        if (this.startAfterStop.get(profileId) === stopping) this.startAfterStop.delete(profileId);
      });
    this.startsInFlight.set(profileId, promise);
    this.startModesInFlight.set(profileId, requestedHeadless);
    this.startCancels.set(profileId, cancel);
    if (stopping) this.startAfterStop.set(profileId, stopping);
    else this.startAfterStop.delete(profileId);
    return promise;
  }

  /** End every start in progress, for an app that quits. */
  cancelStarts(): void {
    for (const cancel of this.startCancels.values()) cancel.cancel();
  }

  /** End a start in progress; stop() then finds nothing left to wait for. */
  cancelStart(profileId: string): void {
    this.startCancels.get(profileId)?.cancel();
  }

  private async doStart(
    profileId: string,
    launchArgs: string[],
    opts: LaunchStartOptions,
    cancel: OpenCancel,
  ): Promise<LaunchStartResult> {
    const { chromeArgs, startupUrls } = splitLaunchUrls(launchArgs);
    const headless = opts.headless ?? this.headless;
    // Reject unsafe ids and switches before touching the profile directory or
    // opening a proxy connection.
    assertSafeProfileId(profileId);
    validateForwardedLaunchArgs(chromeArgs);
    let profile = this.store.getProfile(profileId);
    if (!profile) throw new LaunchRefusal("profile_missing", `Unknown profile: ${profileId}`);
    if (profile.proxyError) {
      throw new BrowserLaunchError("preflight", "proxy_invalid");
    }
    // Pages measure the screen divided by the scale they draw at. With this computer's scale on every
    // open, one profile would show a different screen on each computer.
    if (profile.displayScale === undefined && this.hostPlatform === "win32" && profile.chromiumRuntime) {
      const size = { width: profile.screenWidth, height: profile.screenHeight };
      this.store.setDisplayScale(profileId, usualScale(profile.platformOs || platformFromUA(profile.ua) || "", size, this.hostScale, this.hostLines));
      profile = this.store.getProfile(profileId)!;
    }
    let profileSnapshot = JSON.stringify(profile);
    let approvedBinarySha256: string;
    try {
      // A running browser is checked with the identity it was launched with; saved edits wait for its next start.
      const checked = launchedProfile(profile, this.store.getLaunch(profileId));
      if (checked.proxy?.type === "https" && checked.proxy.user) {
        throw new BrowserLaunchError("preflight", "proxy_https_auth");
      }
      this.assertHostCompatibility(checked);
      if (profile.engine === "firefox" && chromeArgs.length) throw new BrowserLaunchError("preflight", "firefox_arguments");
      approvedBinarySha256 = this.approvedBinarySha256(binaryKind(profile));
    } catch (error) {
      return await this.rejectUnsafeExistingLaunch(profileId, "host/persona verification", error);
    }

    // Idempotent when CDP is healthy. If Chromium is still alive but CDP is
    // unavailable, fail AdsPower-style instead of returning a websocket we
    // already know cannot be used. Automation' established response to a nonzero
    // start is stop + one retry; stop() can now reap that process by its PID,
    // which recovers this run without ever double-launching the profile.
    const pendingSession = opts.restoreLocalSession === false ? null : this.store.getPendingSessionBundle(profileId);
    let existing = this.store.getLaunch(profileId);
    const hadLaunch = !!existing;
    if (existing && pendingSession) {
      return await this.rejectUnsafeExistingLaunch(profileId, "pending session restore", new SessionRestoreError("origin_storage", "failed"));
    }
    if (existing) {
      if (existing.headless !== undefined && existing.headless !== headless) {
        throw new BrowserLaunchError("mode_conflict");
      }
      try {
        this.assertStoredLaunchPersona(profile, existing, approvedBinarySha256);
      } catch {
        // A launch row with its start identity passes above, and Open returns that browser. One
        // recorded before launch identities were saved, which this process proved before its
        // profile was edited (see certifiedActive), reopens with the edit. Any other mismatch is not trusted.
        if (this.provenGenerations.get(profileId)?.generation !== `${existing.debugPort}:${existing.startedAt}`) {
          return await this.rejectUnsafeExistingLaunch(profileId, "launch-time persona verification", new BrowserLaunchError("preflight", "stored_identity"));
        }
        this.log(`profile ${profileId} changed while open; restarting it with the change`);
        if (!await this.doStop(profileId, existing)) {
          throw this.rememberFailedStartGeneration(
            new LaunchRefusal("browser_unresponsive", `profile ${profileId} could not be safely restarted with its changed settings`),
            existing,
          );
        }
        existing = null;
      }
    }
    if (existing) {
      const trackedProc = this.procs.get(profileId);
      const look = () => this.inspectLaunchLiveness(profileId, existing!, trackedProc, true)
        .catch((error) => { throw this.rememberFailedStartGeneration(error, existing!); });
      let liveness = await look();
      // A Firefox whose window was just closed takes a moment to end, and its processes prove nothing until then.
      const until = Date.now() + this.teardownTimeoutMs;
      while (existing.engine === "firefox" && liveness.process !== "dead"
        && !(liveness.cdpAlive && liveness.process === "alive") && Date.now() < until) {
        await Bun.sleep(this.teardownPollMs);
        cancel.check();
        liveness = await look();
      }
      if (liveness.cdpAlive) {
        // A responding port alone is never ownership proof, including for a
        // retained in-memory handle whose PID may have died and been recycled.
        if (liveness.process === "dead") {
          if (!await this.confirmPersistedLaunchStopped(profileId, existing)) {
            this.liveReserved.add(existing.debugPort);
            throw this.rememberFailedStartGeneration(
              new LaunchRefusal("browser_unresponsive", `profile ${profileId} exact Linux tree disappearance is unproven; stop and retry`),
              existing,
            );
          }
          this.log(`profile ${profileId} CDP port is occupied but no owned browser process matches; launching fresh`);
          if (!this.forgetLaunch(profileId, existing) && this.store.getLaunch(profileId)) {
            throw this.rememberFailedStartGeneration(
              new LaunchRefusal("browser_unresponsive", `profile ${profileId} launch changed while stale ownership was being cleared; retry`),
              existing,
            );
          }
          existing = null;
        } else if (liveness.process !== "alive") {
          this.liveReserved.add(existing.debugPort);
          const message = `profile ${profileId} CDP responds on port ${existing.debugPort} but browser ownership is inconclusive; stop and retry`;
          this.log(`${message} (kept the tracked launch)`);
          throw this.rememberFailedStartGeneration(new LaunchRefusal("browser_unresponsive", message), existing);
        }
        if (!existing) {
          // Exact scan proved the recorded launch is gone; continue to a fresh
          // allocation (the unrelated responding port remains OS-reserved).
        } else if (
          profile.engine !== "firefox"
          && !headless
          && !trackedProc
          && existing.searchBootstrapRevision !== SEARCH_PROVIDER_BOOTSTRAP_REVISION
        ) {
          this.log(`profile ${profileId} predates safe search setup; restarting it once before reattach`);
          if (!await this.doStop(profileId, existing)) {
            throw this.rememberFailedStartGeneration(
              new LaunchRefusal("browser_unresponsive", `profile ${profileId} could not be safely restarted for search setup`),
              existing,
            );
          }
          existing = null;
        } else {
          const currentWs = liveness.cdpWs!;
          profile = this.requireUnchangedProfile(profileId, profileSnapshot, "live-browser CDP reattach");
          if (trackedProc) this.verifiedExternal.delete(profileId);
          else this.verifiedExternal.set(profileId, {
            pid: liveness.pid,
            debugPort: existing.debugPort,
            ws: currentWs,
            verifiedAt: Date.now(),
          });
          if (existing.ws !== currentWs) {
            this.log(`profile ${profileId} CDP websocket changed on port ${existing.debugPort}; refreshing the stored endpoint`);
            existing = { ...existing, ws: currentWs };
            this.store.recordLaunch(existing);
          }
          // Remote restore uses a sentinel base to mark this survivor
          // provisional. Persist it before any later await or successful return
          // so a manager crash cannot leave an old lineage looking current.
          if (
            opts.sessionBaseVersion !== undefined
            && existing.sessionBaseVersion !== opts.sessionBaseVersion
          ) {
            existing = { ...existing, sessionBaseVersion: opts.sessionBaseVersion };
            this.store.recordLaunch(existing);
          }
          // A browser surviving a manager restart lost its in-memory relay;
          // rebind it on the recorded port so the running browser's
          // --proxy-server keeps working. The browser was verified at its
          // original launch; relay restoration is pure loopback setup.
          if (!this.isIdentityCertified(profileId)) {
            try {
              await this.ensureSurvivorRelay(profile, existing);
              this.requireUnchangedProfile(profileId, profileSnapshot, "live-browser relay restoration");
              this.markIdentityCertified(profileId);
            } catch (error) {
              return await this.rejectUnsafeExistingLaunch(profileId, "live-browser relay restoration", error);
            }
          }
          let nativeSessionRestored = false;
          // Tracked pages, not hasPages: a browser whose only tabs crashed still gets its tabs back on Open.
          if (profile.engine === "firefox" && !await this.firefoxStatus(existing).then((status) => status.pageTargets.length > 0, () => true)) {
            const tabs = opts.restoreLastSession === false ? [] : this.closedFirefoxTabs(profileId, existing) ?? [];
            await this.navigate(currentWs, startupUrls.length ? startupUrls : tabs, true).catch((error) => {
              this.log(`${profileId}: not every page loaded (continuing): ${error instanceof Error ? error.message : error}`);
            });
            nativeSessionRestored = !startupUrls.length && tabs.length > 0;
          }
          this.log(
            trackedProc
              ? `profile ${profileId} already running on port ${existing.debugPort}`
              : `profile ${profileId} already running on port ${existing.debugPort} (reattached after restart)`,
          );
          this.liveReserved.add(existing.debugPort);
          void this.watchSurvivorWindow(profileId);
          return {
            ws: currentWs,
            port: existing.debugPort,
            nativeSessionRestored,
            reattached: true,
          };
        }
      }
      if (existing && liveness.process !== "dead") {
        this.liveReserved.add(existing.debugPort);
        const processDetail = liveness.process === "alive"
          ? `owned process ${liveness.pid} is alive`
          : liveness.process === "recovering"
            ? "browser PID is still being recovered"
            : "browser process ownership scan is inconclusive";
        const message = `profile ${profileId} ${processDetail} but CDP is not responding on port ${existing.debugPort}; stop and retry`;
        this.log(`${message} (kept the tracked launch)`);
        throw this.rememberFailedStartGeneration(new LaunchRefusal("browser_unresponsive", message), existing);
      }
      // CDP is unreachable and an exact executable/port/user-data-dir process
      // scan found no owner. Only this authoritative "none" permits reuse.
      if (existing) {
        if (!await this.confirmPersistedLaunchStopped(profileId, existing)) {
          this.liveReserved.add(existing.debugPort);
          throw this.rememberFailedStartGeneration(
            new LaunchRefusal("browser_unresponsive", `profile ${profileId} exact Linux tree disappearance is unproven; stop and retry`),
            existing,
          );
        }
        this.log(`profile ${profileId} has no owned browser process; launching fresh`);
        if (!this.forgetLaunch(profileId, existing) && this.store.getLaunch(profileId)) {
          throw this.rememberFailedStartGeneration(
            new LaunchRefusal("browser_unresponsive", `profile ${profileId} launch changed while stale ownership was being cleared; retry`),
            existing,
          );
        }
        existing = null;
      }
    }

    if (hadLaunch) {
      // Clearing a stopped legacy launch completes its saved locale and fonts.
      const current = this.store.getProfile(profileId);
      if (!isDeepStrictEqual(current, completeProfileFingerprint(profile))) {
        throw new LaunchRefusal("profile_changed", `profile ${profileId} changed during closed-profile migration; launch aborted`);
      }
      profile = current!;
      profileSnapshot = JSON.stringify(profile);
      // The checks above saw the identity of the browser that ran; this launch uses the saved one.
      if (profile.proxy?.type === "https" && profile.proxy.user) {
        throw new BrowserLaunchError("preflight", "proxy_https_auth");
      }
      this.assertHostCompatibility(profile);
    }
    // The proxy exit is looked up once per launch. A missing or stale saved timezone (an import
    // whose lookup failed, a rotating proxy that moved) becomes the exit's before any engine reads
    // the profile, so pages see the timezone of the IP they come from. Without an answer the saved
    // timezone stays, and so does one the user typed. The language follows only while it is still the
    // default of the saved timezone. The exit IP is WebRTC's public address below.
    // Chromium's binary check (a download, or a full hash on the first open) runs during the lookup.
    const earlyBinary = profile.engine === "firefox" ? undefined : this.verifyConfiguredBinary(false, binaryKind(profile));
    earlyBinary?.catch(() => {});
    const proxy = profile.proxy;
    const lookupExit = () => proxy && this.lookupExitLocationFn ? this.lookupExitLocationFn(proxy).catch(() => null) : Promise.resolve(null);
    let exit = await cancel.race(lookupExit());
    const savedTimezone = canonicalTimezone(profile.timezone);
    const needsExitIp = !!proxy && (profile.engine === "firefox" || this.chromiumWebRtcIp(profile));
    const needsExitTimezone = !!proxy && !!this.lookupExitLocationFn && !profile.timezoneManual && (!savedTimezone || savedTimezone === canonicalTimezone(this.hostTimezone));
    // Without the exit IP, WebRTC behind the proxy finds no address at all, which a real browser
    // never shows, and a timezone that is still this computer's would show next to the proxy's IP.
    // A slow lookup gets more time through the proxy; a failed one is asked again after a minute.
    if ((needsExitIp && !exit?.ip) || (needsExitTimezone && !exit?.timezone)) exit = await cancel.race(lookupExit());
    if (proxy && exit?.country) {
      this.store.noteProxyExit(proxyId(proxy), exit);
      this.store.setProxyCheckProfile(profileId, proxyId(proxy));
    }
    const exitTimezone = exit?.timezone ? canonicalTimezone(exit.timezone) : "";
    if (exitTimezone && exitTimezone !== savedTimezone && !profile.timezoneManual) {
      const unchanged = this.requireUnchangedProfile(profileId, profileSnapshot, "proxy exit lookup");
      const updated = { ...unchanged, timezone: exitTimezone, locale: localeAfterProxyExit(unchanged, { ...exit!, timezone: exitTimezone }) };
      syncFirefoxTimezone(updated);
      this.store.upsertProfile(updated);
      profile = this.store.getProfile(profileId)!;
      profileSnapshot = JSON.stringify(profile);
      this.log(`profile ${profileId} timezone set to ${exitTimezone}${profile.locale !== unchanged.locale ? ` and language to ${profile.locale}` : ""} from its proxy exit`);
    }
    // Still no answer: the browser opens, and the user is told.
    if (needsExitTimezone && !exit?.timezone) this.startWarnings.set(profileId, PROXY_TIMEZONE_WARNING);
    if (profile.engine === "firefox") {
      return this.startFreshFirefox(profile, startupUrls, opts, pendingSession, exit, cancel);
    }
    const webRtcIp = this.chromiumWebRtcIp(profile) ? this.webRtcExitIp(profile, exit) : undefined;
    const geolocation = profile.chromiumRuntime ? this.exitGeolocation(profile, exit) : undefined;
    // Without the fonts of its OS, the browser shows this computer's fonts in place of them. The engine reads
    // the folder itself (--aliasmode-windows-fonts, --aliasmode-mac-fonts); on Linux every other lookup goes
    // through fontconfig.
    const fontPack = this.fontPack(profile);
    const fontsDir = fontPack && await cancel.race(this.installFontPack(fontPack));
    let fontconfigFile = fontsDir && this.hostPlatform === "linux" ? chromiumFontconfigFile(fontsDir, process.env.FONTCONFIG_FILE || undefined) : undefined;

    // A fresh generation is never spawned until the configured executable has
    // been canonicalized and matched byte-for-byte against the deployment pin.
    let verifiedBinary: { path: string; sha256: string };
    try {
      verifiedBinary = await cancel.race(earlyBinary ?? this.verifyConfiguredBinary(false, binaryKind(profile)));
    } catch (error) {
      if (error instanceof BrowserLaunchError || error instanceof LaunchCancelled) throw error;
      this.log(`${profileId}: browser file check failed: ${error instanceof Error ? error.message : String(error)}`);
      throw new BrowserLaunchError("binary_verification");
    }
    const launchBinaryPath = verifiedBinary.path;
    const softwareHost = await this.softwareHost(profile, "chromium", launchBinaryPath);
    if (softwareHost && this.hostPlatform === "linux") fontconfigFile = this.textFontconfig(textBucket(profile.fingerprintSeed, "linux"));

    const userDataDir = this.userDataDir(profileId);
    const existingUserDataDir = existsSync(userDataDir);
    let personaDigest = this.launchPersonaDigest(profile, verifiedBinary.sha256, headless);
    let persona = launchPersona(profile);
    mkdirSync(userDataDir, { recursive: true });

    // A directory that did not exist before this launch cannot have a foreign
    // process holding it. Existing profile directories still require the exact
    // scan before any repair or cleanup touches their files.
    if (existingUserDataDir) await this.reapForeignProfileDirHolders(profileId, userDataDir);

    // Windows Chromium deletes every cookie it cannot decrypt and writes a new key. A Local
    // profile has no other copy of them, so keep a copy and stop. Cloud opens and a pending session
    // bundle restore their own copy.
    if (this.hostPlatform === "win32" && opts.restoreLocalSession !== false && !pendingSession
      && existsSync(join(userDataDir, "Default", "Network", "Cookies")) && !await this.nativeSessionReadable(profileId)) {
      const backup = backupUnreadableCookies(userDataDir);
      this.log(`start ${profileId} stopped: this Windows account cannot read its cookie key; copy saved in ${backup}`);
      throw new BrowserLaunchError("preflight", "cookie_key_unreadable");
    }

    const nativeRestoreRequested = !pendingSession && opts.restoreLastSession !== false;
    let searchBootstrapRevision: number | undefined;

    // Repair a corrupt Preferences before launch. A previous unclean exit (force-kill
    // mid-write, or two Chromes racing the same persistent dir when a browser leaked)
    // can leave Default/Preferences unparseable — Chromium then pops a modal "Your
    // preferences can not be read" dialog that BLOCKS the page, so automation login hangs
    // and the rotated session never saves. Resetting only the corrupt prefs lets Chromium
    // regenerate defaults; the login session is untouched (cookies live in
    // Default/Network/Cookies, the cookie-encryption key in the root Local State).
    await this.cacheClears.get(profileId);
    await this.repairCorruptPrefs(profileId);

    // …and clear the OTHER leftovers an unclean exit leaves behind, which repairCorruptPrefs
    // doesn't cover: a stale Singleton lock (the next Chrome stalls trying to hand off to the
    // dead singleton — the same SingletonLock hazard killByPid guards against) and a "Crashed"
    // exit marker (valid JSON, so repairCorruptPrefs keeps it, but it surfaces a session-restore
    // prompt over the automated page). Without this, a profile whose browser was force-killed on
    // a hung reconnect comes up WEDGED every launch, so every reconnect on it hangs — which then
    // force-kills it again: a self-perpetuating loop. Only runs on the fresh-launch path, where
    // aliasmode has already established no live browser holds this profile, so these ARE leftovers.
    // resetStorage gates the crash-corruption storage reset for THIS launch (default true for direct
    // callers; remote mode passes false when the bundle it's about to inject can't restore the login —
    // e.g. a first-migration Telegram open with no hub session — so we never wipe the only local auth).
    await this.clearStaleProfileState(profileId, opts.resetStorage ?? true);

    // Only existence is inspected. Chromium owns the opaque session bytes. Check
    // after stale-state cleanup because remote recovery can delete those files.
    const nativeSessionAvailable = nativeRestoreRequested && this.hasNativeSessionArtifacts(userDataDir);
    const restoreLastSession = nativeSessionAvailable;

    if (profile.proxy) await this.persistWebRtcPolicyPreference(profileId);
    await this.persistSignInSchemes(profile);
    await this.persistImagesPreference(profileId, !!profile.blockMedia);
    await this.persistExtensionsDeveloperModePreference(profileId, this.profileNeedsExtensionsDeveloperMode(profile));

    // Identity bookmark (#2): `<name> · #<serial>` on a visible bookmark bar, pointing at the card.
    if (SESSION_LAUNCH) {
      await writeIdentityBookmark(
        userDataDir,
        `${profile.name || "profile"} · #${profileDisplayNo(profile.customNo, this.store.getSerial(profileId)) ?? "?"}`,
        profileCardUrl(profileId),
      );
    }

    const port = allocatePort({
      ...this.portRange,
      inUse: this.liveReserved,
      ...(this.portProbeFn ? { probe: this.portProbeFn } : {}),
    });
    this.liveReserved.add(port);

    let proc: SpawnedProcess | undefined;
    let spawnAttempted = false;
    let relayPort: number | undefined;
    let launchedWs = "";
    let launchStartedAt = Date.now();
    try {
      cancel.check();
      // Bring up the loopback HTTP/auth-or-SOCKS bridge before launch. Started
      // here (inside the try) so a later failure rolls it back too.
      if (needsProxyRelay(profile)) {
        const p = profile.proxy!;
        let relay: ProxyRelay;
        try {
          relay = await startProxyRelay(
            {
              type: p.type === "socks5" ? "socks5" : "http",
              host: p.host,
              port: Number(p.port),
              user: p.user,
              pass: p.pass,
            },
            {},
          );
        } catch {
          throw new BrowserLaunchError("relay_setup");
        }
        // Defensive cleanup for a stale in-memory relay whose launch row was
        // removed before this fresh start. Never overwrite the only reference to
        // a listening server/socket set.
        this.closeRelay(profileId);
        this.relays.set(profileId, relay);
        relayPort = relay.port;
        this.log(`proxy relay ready for ${profileId}`);
        profile = this.requireUnchangedProfile(profileId, profileSnapshot, "proxy relay startup");
      }
      const args = this.buildArgs(
        profile, port, userDataDir, chromeArgs, relayPort, headless, restoreLastSession, webRtcIp, opts.keepAliveWithoutWindows, geolocation,
        softwareHost, fontPack && fontsDir ? { os: fontPack.os, dir: fontsDir } : undefined,
      );
      this.log(`launching ${profileId} on port ${port} (seed ${profile.fingerprintSeed})`);
      launchStartedAt = Date.now();
      this.verifiedExternal.delete(profileId);
      this.clearIdentityCertification(profileId);
      profile = this.requireUnchangedProfile(profileId, profileSnapshot, "browser spawn");
      // Relay setup is asynchronous. Re-read and re-hash immediately before
      // the durable reservation and synchronous spawn so an atomic package/update
      // replacement cannot inherit the approval measured at launch start.
      let spawnVerifiedBinary: { path: string; sha256: string };
      try {
        spawnVerifiedBinary = await this.verifyConfiguredBinary(true, binaryKind(profile));
      } catch {
        throw new BrowserLaunchError("binary_verification");
      }
      this.log(`${profileId}: launch stage binary verified`);
      profile = this.requireUnchangedProfile(profileId, profileSnapshot, "final browser binary verification");
      if (
        spawnVerifiedBinary.path !== launchBinaryPath
        || spawnVerifiedBinary.sha256 !== verifiedBinary.sha256
      ) {
        throw new Error("approved CloakBrowser binary changed during launch preparation; refusing to spawn");
      }
      // Reserve durable ownership before invoking the spawner. If the manager
      // hard-crashes after process creation but before spawn() returns, startup
      // reconciliation can still exact-scan this port/path tuple and recover
      // the browser instead of launching a duplicate beside it.
      const provisionalLaunch: LaunchInfo = {
        profileId,
        pid: 0,
        debugPort: port,
        ws: "",
        startedAt: launchStartedAt,
        relayPort,
        sessionBaseVersion: opts.sessionBaseVersion,
        binaryPath: spawnVerifiedBinary.path,
        userDataDir,
        binarySha256: spawnVerifiedBinary.sha256,
        personaDigest,
        persona,
        headless,
        searchBootstrapRevision,
      };
      this.store.recordLaunch(provisionalLaunch);
      this.autofill?.install(provisionalLaunch);
      spawnAttempted = true;
      const timezone = browserTimezone(profile.timezone, this.hostPlatform);
      try {
        proc = this.spawnFn(
          spawnVerifiedBinary.path,
          args,
          profile.chromiumRuntime
            ? {
              ...ALIASMODE_CHROMIUM_ENV, ...(timezone ? { TZ: timezone } : {}), ...(fontconfigFile ? { FONTCONFIG_FILE: fontconfigFile } : {}),
              // Fontconfig prefers fonts by the language of the computer, here the profile's (as firefox-worker.mjs does).
              ...(this.hostPlatform === "linux" ? { FC_LANG: profile.locale || "en-US", ...driverCacheEnv(userDataDir) } : {}),
              ...(headless ? HEADLESS_DRAWING_ENV : {}),
            }
            : undefined,
        );
      } catch {
        throw new BrowserLaunchError("process_spawn");
      }
      this.procs.set(profileId, proc);
      this.log(`${profileId}: launch stage browser spawned`);
      this.store.recordLaunch({
        ...provisionalLaunch,
        pid: proc.pid,
        processGroupId: proc.processGroupId,
        rootStartTime: proc.rootStartTime,
      });

      cancel.check();
      const ws = launchedWs = await this.waitForCdp(port, proc, cancel);
      cancel.check();
      this.log(`${profileId}: launch stage CDP ready`);
      profile = this.requireUnchangedProfile(profileId, profileSnapshot, "browser startup");

      // Record what this browser actually reports, and check it against any
      // attestation an import supplied. Best-effort by construction — see
      // fingerprint-capture.ts. Placed here, before the window label, cookie
      // injection and any navigation, so the probe runs on a blank page rather
      // than an account one: reading canvas and WebGL inside a live x.com tab
      // is exactly the behaviour a detection script watches for.
      let sample: FingerprintSample | null = null;
      const capturedFingerprint = await recordCapture({
        profile,
        capture: async () => (sample = await cancel.race(this.captureFingerprintFn(ws))),
        save: (id, observed, verdict) => this.store.saveObservedFingerprint(id, observed, verdict),
        log: (msg) => this.log(msg),
        // Mirrors buildArgs exactly: aliasmode forces the policy whenever the
        // profile has a proxy, so the recorded value must use the same test.
        webrtc: webRtcPolicy(profile),
      });
      if (capturedFingerprint) {
        // Our own bookkeeping write makes the identity snapshot stale, and the
        // next requireUnchangedProfile would read it as a concurrent edit and
        // abort an otherwise healthy launch. Re-baseline on the row we just
        // wrote — exactly what the markSeeded path below does for the same
        // reason. The window is one CDP evaluate wide.
        profile = this.store.getProfile(profileId)!;
        profileSnapshot = JSON.stringify(profile);
      }
      // Chromium 155 draws its processor count from the counts this computer has that fit the
      // graphics card it drew. The count of the first open is kept, so a profile that moves to a
      // bigger computer shows the same count (a smaller one caps it), still matched to its card.
      const drawnCores = (sample as FingerprintSample | null)?.hardwareConcurrency;
      if (profile.chromiumRuntime && !profile.hardware && Number.isInteger(drawnCores) && drawnCores! >= 1 && drawnCores! <= 256) {
        this.store.setHardware(profileId, { cores: drawnCores! });
        profile = this.store.getProfile(profileId)!;
        profileSnapshot = JSON.stringify(profile);
        // The browser already shows these cores, so the launch is recorded with them; otherwise
        // the next identity check (Cloud's session restore, a reattach) reads it as a changed persona.
        persona = launchPersona(profile);
        personaDigest = this.launchPersonaDigest(profile, verifiedBinary.sha256, headless);
      }

      // Only a caller that navigates by itself (Cloud) and the Windows session launch use a late
      // restored page; a Local open reads the targets once instead of waiting up to 3 s for one.
      const startupTargets = restoreLastSession || SESSION_LAUNCH
        ? await cancel.race(this.startupPageTargets(
          port,
          profileId,
          restoreLastSession && startupUrls.length === 0 && (opts.autoNavigate === false || SESSION_LAUNCH),
        ))
        : { userUrls: [], profileCardPresent: false, firstRunPresent: false };
      const nativeSessionRestored = restoreLastSession && !!startupTargets?.userUrls.length;

      if (startupTargets?.firstRunPresent) {
        try {
          await this.navigateFn(ws, [], false);
        } catch (err) {
          this.log(`first-run page cleanup failed for ${profileId} (continuing): ${err instanceof Error ? err.message : err}`);
        }
      }

      if (await this.ensureSearchProvider(profileId, {
        executablePath: launchBinaryPath,
        executableSha256: verifiedBinary.sha256,
        userDataDir,
        endpoint: ws,
      }, headless)) {
        searchBootstrapRevision = SEARCH_PROVIDER_BOOTSTRAP_REVISION;
        const current = this.store.getLaunch(profileId);
        if (current?.debugPort === port && current.startedAt === launchStartedAt) {
          this.store.recordLaunch({
            ...current,
            ws,
            searchBootstrapRevision,
          });
        }
      }
      cancel.check();
      profile = this.requireUnchangedProfile(profileId, profileSnapshot, "search provider setup");

      // Identity card (#3): open the AdsPower-style landing page in its OWN tab (leaves the
      // automation's tab 0 untouched). Native session restore may already contain it.
      if (SESSION_LAUNCH && startupTargets && !startupTargets.profileCardPresent) {
        try {
          await openProfileCardTab(ws, profileCardUrl(profileId));
        } catch (err) {
          this.log(`profile card tab failed for ${profileId} (continuing): ${err instanceof Error ? err.message : err}`);
        }
      }

      // Restore a pending snapshot authoritatively. Otherwise, import unexpired
      // cookies for every site without replacing cookies already in the browser.
      // Cookie-only import remains best-effort; a failure must not fail the launch.
      profile = this.requireUnchangedProfile(profileId, profileSnapshot, "session injection");
      if (pendingSession) {
        const home = platformHomeUrl(profile.platform, telegramHomeClient(pendingSession));
        const urls = (opts.autoNavigate ?? true)
          ? startupUrls.length ? startupUrls : !bundleTabUrls(pendingSession).length && home ? [home] : []
          : [];
        try {
          await cancel.race(this.applySessionFn(ws, pendingSession, urls));
        } catch (error) {
          // Navigation happens after cookies and storage have been restored.
          if (!(error instanceof SessionRestoreError) || error.operation !== "navigation") throw error;
          this.log(`${profileId}: session restored, but startup navigation failed; open the site manually`);
        }
        this.requireUnchangedProfile(profileId, profileSnapshot, "session restore");
      }
      // Before the platform page opens, so it loads with them. Set over the restored session.
      cancel.check();
      await this.applyPendingCookies(profileId, ws);
      if (!pendingSession && profile.cookies.length > 0) {
        const cookies = profile.cookies.filter(cookieIsCurrent);
        if (!cookies.length) {
          this.log(`${profileId}: imported cookies have expired — skipped cookie import`);
        } else {
          try {
            const { injected } = await cancel.race(this.ensureCookiesFn(ws, cookies));
            this.log(
              injected
                ? `imported missing cookies into ${profileId}`
                : `${profileId} already holds its imported cookies — kept existing values`,
            );
            if (injected && !profile.seeded) {
              this.store.markSeeded(profileId);
              profile = this.store.getProfile(profileId)!;
              profileSnapshot = JSON.stringify(profile);
            }
          } catch (err) {
            this.log(`cookie ensure failed for ${profileId} (continuing): ${err instanceof Error ? err.message : err}`);
          }
        }
      }
      // Open explicit caller URLs after any natively restored tabs. The platform
      // home is only a true empty-state fallback. An uncertain target probe must
      // not replace a page that Chromium may still be restoring.
      if (!pendingSession && (opts.autoNavigate ?? true)) {
        profile = this.requireUnchangedProfile(profileId, profileSnapshot, "account navigation");
        // Standalone mode has no roamed bundle carrying the last A/K choice, so platformHomeUrl keeps
        // its historical K fallback. Remote mode passes the captured client explicitly (defaulting A).
        const home = platformHomeUrl(profile.platform);
        // Native artifacts remain authoritative even when the bounded target
        // probe sees no user page. A late restore must not race a platform-home
        // fallback and leave an extra tab beside the restored session.
        const urlsToOpen = startupUrls.length > 0
          ? startupUrls
          : !restoreLastSession && home
            ? [home]
            : [];
        if (urlsToOpen.length > 0) {
          try {
            await cancel.race(this.navigate(ws, urlsToOpen));
          } catch (err) {
            this.log(`startup navigation failed for ${profileId} (continuing): ${err instanceof Error ? err.message : err}`);
          }
        }
      }

      // The Windows session helper fills proc.pid asynchronously. CDP can be
      // ready before its stdout arrives, so make one exact identity scan now,
      // while the process is known-good, rather than unnecessarily persisting
      // PID 0. Concurrent launches share the raw host snapshot below.
      if (proc.pid <= 0) {
        try {
          const recovered = await this.findOwnedBrowserPidsFn({
            profileId,
            debugPort: port,
            userDataDir,
            binaryPath: launchBinaryPath,
          });
          for (const pid of recovered ?? []) {
            try {
              if (pid > 0 && this.isPidAliveFn(pid)) {
                proc.pid = pid;
                this.log(`recovered browser PID ${pid} for ${profileId} before recording launch`);
                break;
              }
            } catch {
              // Unknown remains conservative: record PID 0 and let later exact
              // reconciliation retry rather than trusting an unverifiable PID.
            }
          }
        } catch {
          // The launch itself is healthy over CDP. A failed ownership scan must
          // not fail it; PID 0 keeps later teardown conservative.
        }
      }

      cancel.check();
      this.requireUnchangedProfile(profileId, profileSnapshot, "launch commit");
      const info: LaunchInfo = {
        profileId,
        pid: proc.pid,
        debugPort: port,
        ws,
        startedAt: launchStartedAt,
        relayPort,
        sessionBaseVersion: opts.sessionBaseVersion,
        binaryPath: launchBinaryPath,
        userDataDir,
        binarySha256: verifiedBinary.sha256,
        personaDigest,
        persona,
        headless,
        searchBootstrapRevision,
        processGroupId: proc.processGroupId,
        rootStartTime: proc.rootStartTime,
      };
      this.store.recordLaunch(info);
      this.markIdentityCertified(profileId);
      if (pendingSession) this.store.markSessionRestored(profileId, pendingSession);
      // A page sees the real window against the profile's screen, so a window maximized on a
      // larger display would be bigger than that screen. Keep the window no larger than it.
      if (profile.chromiumRuntime && !headless && this.watchWindowFitFn) {
        this.startWindowFit(profile, ws, sample);
      }
      return {
        ws, port, nativeSessionRestored,
        ...(restoreLastSession ? { nativeSessionLoaded: true } : {}),
        ...(pendingSession && bundleTabUrls(pendingSession).length ? { restoredTabs: true } : {}),
      };
    } catch (err) {
      // Roll back partial state so a failed start can't leak a zombie — including the relay, which
      // is brought up before the browser, so an error after that point would strand a listener.
      // Use the same exact-identity + tree-kill policy as normal stop(). Even
      // this retained SpawnedProcess PID may have died and been recycled while
      // CDP readiness was timing out; proc.kill()/signal-0 alone is unsafe.
      let teardownConfirmed = !spawnAttempted;
      if (spawnAttempted) {
        const pendingLaunch: LaunchInfo = {
          profileId,
          pid: proc?.pid ?? 0,
          debugPort: port,
          ws: "",
          startedAt: launchStartedAt,
          relayPort,
          sessionBaseVersion: opts.sessionBaseVersion,
          binaryPath: launchBinaryPath,
          userDataDir,
          binarySha256: verifiedBinary.sha256,
          personaDigest,
          persona,
          headless,
          searchBootstrapRevision,
          processGroupId: proc?.processGroupId,
          rootStartTime: proc?.rootStartTime,
        };
        try {
          // A cancelled browser closes as Close does, so it saves its cookies and exits cleanly.
          const closedCleanly = err instanceof LaunchCancelled && !!launchedWs
            && await this.browserCloseFn(launchedWs, this.gracefulStopMs)
            && await this.confirmLaunchStopped(profileId, pendingLaunch, this.persistedGroupProof(pendingLaunch) ?? undefined, true);
          const owned = closedCleanly ? [] : await this.exactOwnedPids(profileId, pendingLaunch);
          if (closedCleanly) {
            teardownConfirmed = true;
          } else if (owned === null) {
            this.log(`failed start ${profileId}: ownership scan inconclusive; refusing an unsafe PID-only kill`);
          } else if (!proc && owned.length === 0) {
            // A spawner can create the OS child and then throw before returning
            // its handle; an immediate process snapshot may race that child's
            // argv visibility. Preserve the PID-0 row for a later exact scan.
            this.log(`failed start ${profileId}: spawner returned no handle; retaining provisional ownership for reconciliation`);
          } else {
            let proof: LinuxTerminationProof | null = null;
            if (owned.length > 0) {
              if (this.hostPlatform === "linux" && this.readProcessSnapshotFn) {
                proof = await this.prepareLinuxTermination(profileId, pendingLaunch);
                if (!proof) throw new Error("Linux root/tree ownership could not be proven");
                await this.signalLinuxTermination(profileId, pendingLaunch, proof);
              } else {
                for (const pid of owned) await this.killPidFn(pid);
              }
            }
            if (owned.length === 0 && this.hostPlatform === "linux" && this.readProcessSnapshotFn) {
              proof = this.persistedGroupProof(pendingLaunch);
              if (!proof) throw new Error("pre-patch Linux tree cannot be anchored after its root disappeared");
            }
            teardownConfirmed = await this.confirmLaunchStopped(
              profileId,
              pendingLaunch,
              proof ?? undefined,
              owned.length > 0,
            );
          }
        } catch (error) {
          this.log(`failed start ${profileId}: exact teardown failed (${error}); refusing an unsafe PID-only kill`);
        }

        if (!teardownConfirmed) {
          // Preserve every ownership resource so the caller's stop+retry path
          // can safely re-scan. Forgetting an inconclusive partial launch would
          // permit this port and user-data dir to be reused beside a live Chrome.
          this.store.recordLaunch(pendingLaunch);
          this.rememberFailedStartGeneration(err, pendingLaunch);
          this.liveReserved.add(port);
          this.log(`failed start ${profileId}: teardown unconfirmed; retained launch ownership for retry`);
        }
      }
      if (teardownConfirmed) {
        const retained = this.store.getLaunch(profileId);
        if (retained && retained.debugPort === port && retained.startedAt === launchStartedAt) {
          if (!this.forgetLaunch(profileId, retained)) teardownConfirmed = false;
        } else if (retained) {
          teardownConfirmed = false;
          this.log(`failed start ${profileId}: launch generation changed during rollback; retained replacement ownership`);
        } else {
          this.closeRelay(profileId);
          this.procs.delete(profileId);
          this.liveReserved.delete(port);
          this.clearIdentityCertification(profileId);
        }
      }
      throw err;
    }
  }

  private async startFreshFirefox(
    profile: Profile,
    startupUrls: string[],
    opts: LaunchStartOptions,
    pendingSession: string | null,
    exit: ExitLocation | null,
    cancel: OpenCancel,
  ): Promise<LaunchStartResult> {
    const profileId = profile.id;
    const headless = opts.headless ?? this.headless;
    let snapshot = JSON.stringify(profile);
    const webRtcIp = this.webRtcExitIp(profile, exit);
    let binary: { path: string; sha256: string };
    try { binary = await this.verifyConfiguredBinary(true, "firefox"); }
    catch { throw new BrowserLaunchError("binary_verification"); }
    cancel.check();
    const softwareHost = await this.softwareHost(profile, "firefox", binary.path);
    await this.cacheClears.get(profileId);
    // A profile of another OS never opens without that OS's fonts: it would show this
    // computer's font list. The first open waits for the download when no prefetch did it.
    const fontPack = this.fontPack(profile);
    const fontsDir = fontPack ? await cancel.race(this.installFontPack(fontPack)) : undefined;
    const userDataDir = this.userDataDir(profileId);
    const runtime = resolvePlaywrightRuntime();
    const ownerBinaryPath = this.unsafeDisableIdentityGates
      ? runtime.nodeExecutable
      : realpathSync(Bun.which(runtime.nodeExecutable, { PATH: process.env.PATH }) ?? runtime.nodeExecutable);
    const reservation = await this.firefoxRuntime.reserve();
    const owner: FirefoxOwner = { ...reservation, pid: 0, browserPid: 0 };
    const port = Number(new URL(owner.endpoint).port);
    const launch: LaunchInfo = {
      profileId, engine: "firefox", pid: 0, debugPort: port, ws: firefoxEndpoint(owner),
      startedAt: Date.now(), firefoxOwner: owner, ownerBinaryPath,
      binaryPath: binary.path, binarySha256: binary.sha256, userDataDir, headless,
      personaDigest: this.launchPersonaDigest(profile, binary.sha256, headless),
      persona: launchPersona(profile),
      sessionBaseVersion: opts.sessionBaseVersion,
    };
    if (existsSync(userDataDir)) {
      const processes = await this.firefoxProcesses(launch);
      if (!processes || processes.browsers.length || processes.owners.length) {
        forgetFirefoxOwner(owner);
        throw new BrowserLaunchError("profile_directory");
      }
    }
    mkdirSync(userDataDir, { recursive: true });
    const nativeRestoreRequested = !pendingSession && opts.restoreLastSession !== false;
    const closedTabs = nativeRestoreRequested ? this.closedFirefoxTabs(profileId) : undefined;
    const sessionFileExists = nativeRestoreRequested && [
      "sessionstore.jsonlz4", "sessionstore-backups/recovery.jsonlz4", "sessionstore-backups/previous.jsonlz4",
    ].some((file) => existsSync(join(userDataDir, file)));
    const sessionRestoresPage = sessionFileExists ? firefoxSessionRestoresPage(userDataDir) : null;
    const restoreLastSession = sessionFileExists && !(this.hostPlatform === "darwin" && closedTabs !== undefined) &&
      sessionRestoresPage !== false;
    // Firefox opens its own readable last session (cookies included) whether or not it reopens its pages.
    let nativeSessionLoaded = sessionFileExists && sessionRestoresPage !== null;
    // Read before spawn: Firefox replaces its session files soon after it starts.
    const sessionCookies = nativeSessionLoaded && !restoreLastSession ? firefoxSessionCookies(userDataDir) : [];
    writeFirefoxStartupPage(userDataDir, restoreLastSession);
    // Another copy of the session is then written over this folder. A service worker that a site left
    // here would answer the pages that write it: the site would see them, and the write would fail.
    if (!nativeSessionLoaded) rmSync(join(userDataDir, "serviceworker.txt"), { force: true });
    this.syncFirefoxAddons(profile, userDataDir);
    // A macOS profile on an Intel Mac shows a card of that Mac's GPU vendor (firefoxLaunchConfig).
    const intelMac = this.hostPlatform === "darwin" && this.hostArch === "x64" && firefoxPersonaOs(profile) === "macos"
      ? { vendor: await this.macGraphicsVendorFn() }
      : undefined;
    // Firefox draws at the display's scale. No Mac has 125% or 150%, so a macOS profile on Windows gets 1 or 2.
    const macRatio = this.hostPlatform === "win32" && firefoxPersonaOs(profile) === "macos"
      ? pixelRatioOf("macos", this.hostScale, this.hostLines)
      : undefined;
    // On a display smaller than the profile's screen the window opens inside the display (firefoxLaunchConfig).
    const display = this.displayAvail(macRatio ?? this.hostScale);
    const hostAvail = display && (profile.screenWidth > display.width || profile.screenHeight > display.height) ? display : undefined;
    let reserved = false;
    try {
      if (needsProxyRelay(profile)) {
        const proxy = profile.proxy!;
        const relay = await startProxyRelay({
          type: proxy.type === "socks5" ? "socks5" : "http",
          host: proxy.host, port: Number(proxy.port), user: proxy.user, pass: proxy.pass,
        }, {});
        this.closeRelay(profileId);
        this.relays.set(profileId, relay);
        launch.relayPort = relay.port;
      }
      cancel.check();
      this.requireUnchangedProfile(profileId, snapshot, "Firefox spawn");
      this.store.recordLaunch(launch);
      reserved = true;
      this.liveReserved.add(port);
      const proxy = launch.relayPort
        ? { server: `http://127.0.0.1:${launch.relayPort}` }
        : profile.proxy ? { server: `${profile.proxy.type}://${profile.proxy.host}:${profile.proxy.port}` } : undefined;
      // The engine shows the label in the native window title and adds the " — " separator itself,
      // so no page script edits document.title. It draws the badge on the browser's icon, as
      // AliasMode Chromium does with --aliasmode-window-badge.
      const displayNo = profileDisplayNo(profile.customNo, this.store.getSerial(profileId));
      const windowLabel = { text: buildWindowLabel(profile.name, displayNo).replace(/ \u2014 $/, ""), badge: profileBadge(profile.name, displayNo) };
      for (const folder of this.macShaderFolders(profileId)) mkdirSync(folder, { recursive: true });
      const running = await this.firefoxRuntime.start({
        profileId, executablePath: binary.path, executableSha256: binary.sha256,
        userDataDir, proxy, headless,
        config: firefoxLaunchConfig(profile, windowLabel, fontsDir, webRtcIp, intelMac, hostAvail, undefined, this.exitGeolocation(profile, exit),
          this.closedLoopbackPorts(launch.relayPort), hostPersonaOs(this.hostPlatform), softwareHost),
        // On a computer that draws in software, the profile's text bucket; else text as its system draws it (real-variation.ts).
        fontconfigFile: this.textFontconfig(softwareHost ? textBucket(profile.fingerprintSeed, "linux") : personaText(firefoxPersonaOs(profile))),
        timezone: browserTimezone(profile.timezone, this.hostPlatform),
        shaderCache: this.hostPlatform === "darwin" ? macShaderCacheName(profileId) : undefined,
        prefs: {
          ...firefoxStartupPrefs(profile, this.hostPlatform, this.hostArch),
          ...(fontsDir ? firefoxFontPackPrefs(fontsDir, this.hostPlatform) : {}),
          ...(softwareHost && this.hostPlatform === "win32" ? firefoxTextBucketPrefs(textBucket(profile.fingerprintSeed, "windows")) : {}),
          ...(macRatio ? { "layout.css.devPixelsPerPx": String(macRatio) } : {}),
          // Firefox outlives its last window on macOS anyway; elsewhere the engine keeps running for this pref.
          ...(opts.keepAliveWithoutWindows && this.hostPlatform !== "darwin" ? { "aliasmode.keepAliveWithoutWindows": true } : {}),
        },
        sessionGeneration: `${launch.debugPort}:${launch.startedAt}`,
        timeoutMs: this.cdpReadyTimeoutMs,
      }, {
        reservation,
        signal: cancel.overdue.signal,
        onSpawn: (spawned) => {
          // A worker that was ready before this open has a generation of its own.
          if (spawned.generation !== owner.generation) forgetFirefoxOwner(owner);
          launch.firefoxOwner = { ...owner, ...spawned };
          launch.ws = firefoxEndpoint(launch.firefoxOwner);
          this.store.recordLaunch(launch);
        },
        onExit: (info) => this.log(`${profileId}: ${firefoxOwnerExitLine(info)}`),
        onReady: (ready) => {
          launch.firefoxOwner = ready;
          launch.pid = ready.browserPid;
          launch.ws = firefoxEndpoint(ready);
          this.store.recordLaunch(launch);
        },
      }).catch((error) => {
        cancel.check();
        // Firefox itself did not start or answer: say so, not "preflight".
        this.log(`start ${profileId}: Firefox did not start (${error instanceof Error ? error.message : error})`);
        throw new BrowserLaunchError(error instanceof FirefoxOwnerError && error.code === "timeout" ? "cdp_readiness" : "process_spawn");
      });
      launch.firefoxOwner = running;
      launch.pid = running.browserPid;
      launch.ws = firefoxEndpoint(running);
      this.store.recordLaunch(launch);
      cancel.check();
      profile = this.requireUnchangedProfile(profileId, snapshot, "Firefox startup");
      // A busy computer can keep a browser that just started from answering at once.
      let startupStatus = await cancel.race(this.firefoxStatus(launch, this.cdpReadyTimeoutMs));
      const restoreDeadline = Date.now() + 3_000;
      while (restoreLastSession && !startupStatus.pageTargets.some((target) => canonicalUserPageUrl(target.url))
        && Date.now() < restoreDeadline) {
        await sleep(50);
        startupStatus = await cancel.race(this.firefoxStatus(launch, this.cdpReadyTimeoutMs));
      }
      let nativeSessionRestored = restoreLastSession && startupStatus.pageTargets.some((target) => canonicalUserPageUrl(target.url));
      // The capture comes before the tabs: it can then use the empty first window, and no extra
      // window opens and closes in front of the user.
      const captured = await recordCapture({
        profile, capture: () => cancel.race(this.captureFingerprintFn(launch.ws)),
        save: (id, observed, verdict) => this.store.saveObservedFingerprint(id, observed, verdict),
        log: (msg) => this.log(msg), webrtc: webRtcPolicy(profile),
      });
      if (captured) {
        profile = this.store.getProfile(profileId)!;
        snapshot = JSON.stringify(profile);
      }
      cancel.check();
      // Before any saved page loads, so the pages open logged in.
      if (sessionCookies.length) {
        await this.addNativeSessionCookiesFn(launch.ws, sessionCookies).catch(() => {
          // A Cloud open then writes its copy instead of keeping a session without these cookies.
          nativeSessionLoaded = false;
          this.log(`${profileId}: session cookies from the last Firefox session could not be restored`);
        });
      }
      if (!pendingSession) await this.applyPendingCookies(profileId, launch.ws);
      if (!nativeSessionRestored && closedTabs !== undefined) {
        // A saved tab that loads slowly, fails, or is already in use must not close the browser the user sees.
        await cancel.race(this.navigate(launch.ws, closedTabs, true)).catch((error) => {
          this.log(`${profileId}: not every saved tab loaded (continuing): ${error instanceof Error ? error.message : error}`);
        });
        nativeSessionRestored = closedTabs.length > 0;
      }
      cancel.check();
      let restoredTabs = !!pendingSession && bundleTabUrls(pendingSession).length > 0;
      if (pendingSession) {
        const home = platformHomeUrl(profile.platform, telegramHomeClient(pendingSession));
        const urls = (opts.autoNavigate ?? true)
          ? startupUrls.length ? startupUrls : !bundleTabUrls(pendingSession).length && home ? [home] : []
          : [];
        try { await cancel.race(this.applySessionFn(launch.ws, pendingSession, urls)); }
        catch (error) {
          if (!(error instanceof SessionRestoreError) || error.operation !== "navigation") throw error;
          this.log(`${profileId}: session restored, but startup navigation failed; open the site manually`);
        }
        await this.applyPendingCookies(profileId, launch.ws);
      } else {
        const cookies = profile.cookies.filter(cookieIsCurrent);
        if (cookies.length) await cancel.race(this.ensureCookiesFn(launch.ws, cookies));
        if (opts.autoNavigate ?? true) {
          const savedTabs = opts.restoreLastSession === false ? [] : bundleTabUrls(this.store.getSessionBundle(profileId) ?? "");
          const home = platformHomeUrl(profile.platform);
          const urls = startupUrls.length ? startupUrls : nativeSessionRestored ? [] : closedTabs ?? (savedTabs.length ? savedTabs : home ? [home] : []);
          restoredTabs = urls === savedTabs;
          await cancel.race(this.navigate(launch.ws, urls)).catch(() => {
            this.log(`${profileId}: startup navigation failed; open the site manually`);
          });
        }
      }
      cancel.check();
      this.requireUnchangedProfile(profileId, snapshot, "Firefox launch commit");
      this.markIdentityCertified(profileId);
      if (pendingSession) this.store.markSessionRestored(profileId, pendingSession);
      return { ws: launch.ws, port, nativeSessionRestored, ...(nativeSessionLoaded ? { nativeSessionLoaded: true } : {}), ...(restoredTabs ? { restoredTabs } : {}) };
    } catch (error) {
      if (reserved) {
        const stopped = await this.doStop(profileId, launch).catch(() => false);
        if (!stopped) this.rememberFailedStartGeneration(error, launch);
      } else {
        this.closeRelay(profileId);
        forgetFirefoxOwner(owner);
      }
      throw error;
    }
  }

  private async firefoxStatus(launch: LaunchInfo, timeoutMs = 800): Promise<{
    generation: string; directory: string; executablePath: string;
    browserPid: number; pid: number; profileId: string;
    hasPages: boolean; pageTargets: Array<{ id: string; url: string }>;
  }> {
    if (!launch.firefoxOwner) throw new Error("Firefox owner is missing");
    const status = await this.firefoxRuntime.call<any>(launch.firefoxOwner, "status", {}, { timeoutMs });
    if (status.generation !== launch.firefoxOwner.generation || status.profileId !== launch.profileId
      || status.directory !== launch.userDataDir || status.executablePath !== launch.binaryPath
      || !Number.isInteger(status.browserPid) || status.browserPid <= 0
      || !Number.isInteger(status.pid) || status.pid <= 0
      || (launch.firefoxOwner.pid > 0 && status.pid !== launch.firefoxOwner.pid)
      || (launch.pid > 0 && status.browserPid !== launch.pid)) {
      throw new Error("Firefox owner identity does not match the launch");
    }
    if (!this.launchGenerationMatches(launch.profileId, launch)) throw new Error("Firefox launch generation changed");
    if (launch.pid <= 0) {
      const current = this.store.getLaunch(launch.profileId)!;
      const owner = { ...launch.firefoxOwner, pid: status.pid, browserPid: status.browserPid };
      this.store.recordLaunch({ ...current, pid: status.browserPid, firefoxOwner: owner });
      firefoxEndpoint(owner);
    }
    return status;
  }

  private async firefoxProcesses(launch: LaunchInfo): Promise<{ browsers: number[]; owners: number[] } | null> {
    if (!launch.binaryPath || !launch.userDataDir || !launch.ownerBinaryPath || !launch.firefoxOwner) return null;
    const snapshot = process.platform === "darwin" && this.readProcessSnapshotFn === readHostProcessSnapshot
      ? await readDarwinFirefoxProcessSnapshot()
      : await this.readProcessSnapshotFn?.();
    return snapshot ? matchFirefoxProcesses({
      binaryPath: launch.binaryPath, userDataDir: launch.userDataDir,
      ownerBinaryPath: launch.ownerBinaryPath, generation: launch.firefoxOwner.generation,
      helperBinaryPaths: firefoxHelperBinaryPaths(launch.binaryPath),
    }, snapshot, this.hostPlatform === "win32") : null;
  }

  /**
   * Inspect the two independent browser-liveness signals with one policy used
   * by start(), stop(), and reconciliation. A PID 0 is never process-alive:
   * only an in-memory session-launch handle gets a short recovery grace, after
   * which an unreachable launch becomes stale. A persisted PID-0 row after a
   * manager restart has no recovery source and is therefore immediately
   * `unknown` (CDP can still independently prove it alive).
   */
  private async inspectLaunchLiveness(
    profileId: string,
    launch: LaunchInfo,
    proc = this.procs.get(profileId),
    scanEvenWhenCdpAlive = false,
  ): Promise<LaunchLiveness> {
    const cdpWs = await this.probeLaunchCdp(launch);
    const cdpAlive = cdpWs !== null;
    if (launch.engine === "firefox") {
      const processes = await this.firefoxProcesses(launch);
      const ownedPids = processes ? [...processes.browsers, ...processes.owners] : [];
      return {
        cdpAlive, cdpWs, pid: processes?.browsers[0] ?? launch.pid, ownedPids,
        process: processes === null ? "unknown" : ownedPids.length ? "alive" : "dead",
      };
    }
    const trackedPid = (proc?.pid ?? 0) > 0 ? proc!.pid : launch.pid;

    // signal-0 is only a hint, even for an in-memory handle: the process can be
    // externally killed and its PID recycled while the SpawnedProcess object is
    // retained. A healthy CDP endpoint needs no process kill; every CDP-dead or
    // forced-stop path falls through to exact executable/argv ownership below.
    if (proc && trackedPid > 0) {
      try {
        const alive = this.isPidAliveFn(trackedPid);
        if (alive) {
          if (cdpAlive && !scanEvenWhenCdpAlive) {
            return { cdpAlive, cdpWs, pid: trackedPid, ownedPids: [], process: "unknown" };
          }
        }
      } catch {
        // Fall through to the exact scan. A signal-0 error is unknown, not dead,
        // but the executable/argv scan may still establish ownership safely.
      }
    }

    const recovering = !!proc
      && trackedPid <= 0
      && Date.now() - launch.startedAt <= this.pidRecoveryGraceMs;
    if (recovering && cdpAlive && !scanEvenWhenCdpAlive) {
      return { cdpAlive, cdpWs, pid: 0, ownedPids: [], process: "recovering" };
    }
    if (cdpAlive && !scanEvenWhenCdpAlive) {
      return { cdpAlive, cdpWs, pid: trackedPid, ownedPids: [], process: "unknown" };
    }
    if (this.skipDefaultOwnedBrowserScan && proc && trackedPid > 0) {
      try {
        const alive = this.isPidAliveFn(trackedPid);
        return {
          cdpAlive,
          cdpWs,
          pid: trackedPid,
          ownedPids: alive ? [trackedPid] : [],
          process: alive ? "alive" : "dead",
        };
      } catch {
        return { cdpAlive, cdpWs, pid: trackedPid, ownedPids: [], process: "unknown" };
      }
    }

    const identity = this.recordedProcessIdentity(profileId, launch);
    let scanned: number[] | null = null;
    if (identity) {
      try {
        scanned = await this.findOwnedBrowserPidsFn(identity);
      } catch {
        scanned = null;
      }
    }
    if (scanned === null) {
      return { cdpAlive, cdpWs, pid: trackedPid, ownedPids: [], process: "unknown" };
    }

    const alivePids: number[] = [];
    for (const pid of [...new Set(scanned)].filter((value) => value > 0)) {
      try {
        if (this.isPidAliveFn(pid)) alivePids.push(pid);
      } catch {
        // A failed signal-0 check makes the overall scan inconclusive. Do not
        // turn a permissions/transient error into permission to forget/kill.
        return { cdpAlive, cdpWs, pid: trackedPid, ownedPids: [], process: "unknown" };
      }
    }
    if (alivePids.length === 0) {
      return { cdpAlive, cdpWs, pid: trackedPid, ownedPids: [], process: "dead" };
    }

    // PID recovery can complete via the exact process scan even if the Windows
    // helper's stdout never arrived. Persist it so a later manager restart has
    // a useful diagnostic/fast-path candidate (still re-verified before kill).
    const recoveredPid = alivePids[0]!;
    if (proc && proc.pid <= 0) proc.pid = recoveredPid;
    if (launch.pid <= 0) {
      const current = this.store.getLaunch(profileId);
      if (current
        && current.debugPort === launch.debugPort
        && current.startedAt === launch.startedAt
        && current.ws === launch.ws) {
        this.store.recordLaunch({ ...current, pid: recoveredPid });
      }
    }
    return { cdpAlive, cdpWs, pid: recoveredPid, ownedPids: alivePids, process: "alive" };
  }

  /**
   * Exact process identity belongs to the launch generation, not the current
   * manager configuration. A kernel/data-root change after restart must never
   * make an old live browser look dead and permit a duplicate launch.
   */
  private recordedProcessIdentity(profileId: string, launch: LaunchInfo): BrowserProcessIdentity | null {
    if (!launch.binaryPath || !launch.userDataDir) return null;
    return {
      profileId,
      debugPort: launch.debugPort,
      binaryPath: launch.binaryPath,
      userDataDir: launch.userDataDir,
    };
  }

  /**
   * Pre-hardening launch rows did not persist process identity. They may be
   * adopted only for teardown, and only when an exact scan positively matches
   * the current configured binary/data directory plus the recorded port. An
   * empty or inconclusive scan is never evidence that an old browser is gone:
   * deployment configuration may have changed since it was launched.
   */
  private async adoptLegacyLaunchIdentity(
    profileId: string,
    launch: LaunchInfo,
  ): Promise<LaunchInfo | null> {
    if (launch.binaryPath && launch.userDataDir) return launch;
    let binaryPath = launch.binaryPath;
    let userDataDir = launch.userDataDir;
    try {
      binaryPath ||= this.unsafeDisableIdentityGates ? this.binaryPath : realProgramPath(this.binaryPath);
      userDataDir ||= this.userDataDir(profileId);
    } catch (error) {
      this.log(`legacy launch ${profileId}: configured process identity is unavailable (${error})`);
      return null;
    }
    if (!binaryPath || !userDataDir) return null;

    let matches: number[] | null;
    try {
      matches = await this.findOwnedBrowserPidsFn({
        profileId,
        debugPort: launch.debugPort,
        binaryPath,
        userDataDir,
      });
    } catch {
      matches = null;
    }
    if (!matches?.length) return null;
    let recoveredPid = 0;
    for (const pid of [...new Set(matches)].filter((value) => value > 0)) {
      try {
        if (this.isPidAliveFn(pid)) {
          recoveredPid = pid;
          break;
        }
      } catch {
        return null;
      }
    }
    if (!recoveredPid) return null;

    const current = this.store.getLaunch(profileId);
    if (!current
      || current.debugPort !== launch.debugPort
      || current.startedAt !== launch.startedAt) {
      return null;
    }
    const adopted = {
      ...current,
      pid: current.pid > 0 ? current.pid : recoveredPid,
      binaryPath,
      userDataDir,
    };
    this.store.recordLaunch(adopted);
    this.log(`legacy launch ${profileId}: exact process identity adopted for mandatory teardown before reuse`);
    return adopted;
  }

  private async startupPageTargets(
    port: number,
    profileId: string,
    waitForRestoredUserPage = false,
  ): Promise<{
    userUrls: string[];
    profileCardPresent: boolean;
    firstRunPresent: boolean;
  } | null> {
    const deadline = Date.now() + (waitForRestoredUserPage ? 3_000 : 0);
    let latest: {
      userUrls: string[];
      profileCardPresent: boolean;
      firstRunPresent: boolean;
    } | null = null;
    do {
      try {
        const response = await this.fetchFn(`http://127.0.0.1:${port}/json/list`);
        if (response.ok) {
          const raw = await response.json();
          if (Array.isArray(raw)) {
            const cardUrl = profileCardUrl(profileId);
            const userUrls: string[] = [];
            let profileCardPresent = false;
            let firstRunPresent = false;
            for (const target of raw) {
              if (target?.type !== "page" || typeof target.url !== "string") continue;
              if (target.url === cardUrl) profileCardPresent = true;
              if (target.url === UNGOOGLED_FIRST_RUN_URL) firstRunPresent = true;
              const userUrl = canonicalUserPageUrl(target.url);
              if (userUrl) userUrls.push(userUrl);
            }
            latest = { userUrls, profileCardPresent, firstRunPresent };
            if (!waitForRestoredUserPage || userUrls.length > 0) return latest;
          }
        }
      } catch {}
      if (Date.now() >= deadline) return latest;
      await Bun.sleep(50);
    } while (true);
  }

  private hasNativeSessionArtifacts(userDataDir: string): boolean {
    return NATIVE_SESSION_ARTIFACTS.some((relativePath) =>
      existsSync(join(userDataDir, ...relativePath.split("/")))
    );
  }

  /** Whether this profile's native state belongs to the supplied Cloud session. */
  public matchesCloudSession(profileId: string, signature: string): boolean {
    const base = this.containedUserDataDir(profileId, "matchesCloudSession");
    if (!base) return false;
    try {
      const marker = readFileSync(join(base, CLOUD_SESSION_AUTHORITY_MARKER), "utf8");
      return /^[a-f0-9]{64}$/.test(marker) && marker === signature;
    } catch {
      return false;
    }
  }

  /**
   * False only when Windows proves this account cannot decrypt the profile's
   * cookie key (written under another Windows account), so its native session
   * would open logged out. Unknown or non-Chromium state keeps native reuse.
   */
  public async nativeSessionReadable(profileId: string): Promise<boolean> {
    const base = this.containedUserDataDir(profileId, "nativeSessionReadable");
    if (!base) return true;
    const key = localStateDpapiKey(join(base, "Local State"));
    if (!key) return true;
    const cached = this.cookieKeyReadable.get(key);
    if (cached !== undefined) return cached;
    const readable = (await this.dpapiKeysReadable([key]))?.[0];
    if (readable === undefined) return true;
    this.cookieKeyReadable.set(key, readable);
    return readable;
  }

  /** Record the Cloud session authorized to reuse this profile's native state. */
  public recordCloudSession(profileId: string, signature: string | null): void {
    const base = this.containedUserDataDir(profileId, "recordCloudSession");
    if (!base) throw new Error(`cannot record Cloud session for unsafe profile id ${JSON.stringify(profileId)}`);
    const marker = join(base, CLOUD_SESSION_AUTHORITY_MARKER);
    if (signature === null) {
      try {
        rmSync(marker, { force: true });
      } catch (error) {
        throw new Error(`cannot invalidate Cloud session for ${profileId}: ${error instanceof Error ? error.message : error}`);
      }
      return;
    }
    if (!/^[a-f0-9]{64}$/.test(signature)) throw new Error(`invalid Cloud session signature for ${profileId}`);

    const temporary = `${marker}.${process.pid}.${randomUUID()}.tmp`;
    try {
      mkdirSync(base, { recursive: true });
      writeFileSync(temporary, signature, { flag: "wx" });
      renameSync(temporary, marker);
    } catch (error) {
      try { rmSync(temporary, { force: true }); } catch {}
      try {
        rmSync(marker, { force: true });
      } catch (invalidationError) {
        throw new Error(`cannot invalidate Cloud session for ${profileId}: ${invalidationError instanceof Error ? invalidationError.message : invalidationError}`);
      }
      this.log(`Cloud session marker failed for ${profileId}; invalidated it instead: ${error instanceof Error ? error.message : error}`);
      return;
    }
  }

  private writeSearchBootstrapMarker(profileId: string, userDataDir: string): boolean {
    const marker = join(userDataDir, SEARCH_PROVIDER_BOOTSTRAP_MARKER);
    const temporary = `${marker}.${process.pid}.tmp`;
    try {
      writeFileSync(temporary, `${SEARCH_PROVIDER_BOOTSTRAP_REVISION}\n`);
      renameSync(temporary, marker);
      return true;
    } catch (err) {
      try { rmSync(temporary, { force: true }); } catch {}
      this.log(`search provider marker failed for ${profileId} (will retry): ${err instanceof Error ? err.message : err}`);
      return false;
    }
  }

  private async ensureSearchProvider(
    profileId: string,
    options: SearchProviderBootstrapOptions,
    headless: boolean,
  ): Promise<boolean> {
    if (headless || !this.ensureSearchProviderFn) return false;

    const marker = join(options.userDataDir, SEARCH_PROVIDER_BOOTSTRAP_MARKER);
    if (existsSync(marker)) return true;

    try {
      const result = await this.ensureSearchProviderFn(options);
      if (result.status === "configured") {
        this.log(`${profileId}: configured ${result.engine} as the address-bar search provider`);
      } else {
        this.log(`${profileId}: ${result.engine} is already the address-bar search provider`);
      }
      return this.writeSearchBootstrapMarker(profileId, options.userDataDir);
    } catch (err) {
      this.log(`search provider setup failed for ${profileId} (continuing): ${err instanceof Error ? err.message : err}`);
      return false;
    }
  }

  /**
   * Release resources only if `launch` is still the profile's current launch
   * generation. PID, websocket and session-base fields may legitimately refresh
   * during one generation, so the stable generation key is start time + debug
   * port. A stale teardown must never clear a replacement's row, process handle,
   * relay, or reservation.
   */
  private forgetLaunch(profileId: string, launch: LaunchInfo): boolean {
    const current = this.store.getLaunch(profileId);
    if (!current
      || current.profileId !== launch.profileId
      || current.debugPort !== launch.debugPort
      || current.startedAt !== launch.startedAt) {
      return false;
    }
    // Delete durable ownership first. If SQLite refuses the write, leave every
    // in-memory resource intact so a later retry still knows what it owns.
    this.store.clearLaunch(profileId);
    this.windowFits.get(profileId)?.stop();
    if (launch.firefoxOwner) forgetFirefoxOwner(launch.firefoxOwner);
    this.autofill?.retire(profileId, launch);
    this.liveReserved.delete(launch.debugPort);
    this.closeRelay(profileId);
    this.procs.delete(profileId);
    this.verifiedExternal.delete(profileId);
    this.clearIdentityCertification(profileId);
    // Every successful call site has positively established that this exact
    // launch generation is dead. Cleaning here covers explicit stops, direct
    // window closes discovered by reconciliation, and failed-start rollback.
    // start() cannot reuse the profile until its lifecycle transition finishes.
    this.clearPostStopCache(profileId, launch.binaryPath);
    return true;
  }

  private async exactOwnedPids(profileId: string, launch: LaunchInfo): Promise<number[] | null> {
    if (launch.engine === "firefox") {
      const processes = await this.firefoxProcesses(launch);
      return processes ? [...processes.browsers, ...processes.owners] : null;
    }
    if (this.skipDefaultOwnedBrowserScan) {
      const proc = this.procs.get(profileId);
      const trackedPid = proc?.pid ?? 0;
      if (trackedPid <= 0) return null;
      try {
        return this.isPidAliveFn(trackedPid) ? [trackedPid] : [];
      } catch {
        return null;
      }
    }
    const identity = this.recordedProcessIdentity(profileId, launch);
    if (!identity) return null;
    try {
      const pids = await this.findOwnedBrowserPidsFn(identity);
      if (pids === null) return null;
      const alive: number[] = [];
      for (const pid of [...new Set(pids.filter((value) => value > 0))]) {
        try {
          if (this.isPidAliveFn(pid)) alive.push(pid);
        } catch {
          return null;
        }
      }
      return alive;
    } catch {
      return null;
    }
  }

  private exactLinuxRoot(exactPids: number[], snapshot: HostProcessSnapshot): number | null {
    if (snapshot.incomplete || exactPids.length === 0) return null;
    const byPid = new Map(snapshot.records.map((record) => [record.pid, record]));
    const isAncestor = (candidate: number, pid: number): boolean => {
      const seen = new Set<number>();
      let current = pid;
      while (!seen.has(current)) {
        if (current === candidate) return true;
        seen.add(current);
        const parent = byPid.get(current)?.parentPid;
        if (!parent || parent === current) return false;
        current = parent;
      }
      return false;
    };
    const roots = exactPids.filter((candidate) =>
      exactPids.every((pid) => isAncestor(candidate, pid))
    );
    return roots.length === 1 ? roots[0]! : null;
  }

  private persistedGroupProof(launch: LaunchInfo): LinuxTerminationProof | null {
    return launch.pid > 0
      && launch.processGroupId === launch.pid
      && !!launch.rootStartTime
      ? {
          kind: "group",
          rootPid: launch.pid,
          rootStartTime: launch.rootStartTime,
        }
      : null;
  }

  /** Build a Linux kill proof only after exact root identity and /proc identity agree. */
  private async prepareLinuxTermination(profileId: string, launch: LaunchInfo): Promise<LinuxTerminationProof | null> {
    if (this.hostPlatform !== "linux" || !this.readProcessSnapshotFn) return null;
    const exact = await this.exactOwnedPids(profileId, launch);
    if (!exact?.length) return null;
    const snapshot = await this.readProcessSnapshotFn();
    if (!snapshot) return null;

    if (launch.processGroupId !== undefined || launch.rootStartTime !== undefined) {
      const proof = this.persistedGroupProof(launch);
      const root = proof && exact.includes(proof.rootPid)
        ? snapshot.records.find((record) => record.pid === proof.rootPid)
        : null;
      if (!proof
        || root?.startTime !== proof.rootStartTime
        || root.processGroupId !== proof.rootPid) return null;
      return proof;
    }

    if (snapshot.incomplete) return null;
    const rootPid = this.exactLinuxRoot(exact, snapshot);
    if (!rootPid) return null;
    const root = snapshot.records.find((record) => record.pid === rootPid);
    if (!root?.startTime) return null;
    const members = collectLinuxProcessTree(rootPid, snapshot);
    if (!members) return null;
    // Revalidate the exact root after the ancestry snapshot so a recycled PID can
    // never turn a stale launch row into authority over an unrelated tree.
    const revalidated = await this.exactOwnedPids(profileId, launch);
    const current = await this.readProcessSnapshotFn();
    if (!revalidated || !current || this.exactLinuxRoot(revalidated, current) !== rootPid) return null;
    const currentRoot = current.records.find((record) => record.pid === rootPid);
    if (currentRoot?.startTime !== root.startTime) return null;
    return { kind: "tree", rootPid, rootStartTime: root.startTime, members };
  }

  private async signalLinuxTermination(
    profileId: string,
    launch: LaunchInfo,
    proof: LinuxTerminationProof,
    expected?: LaunchGeneration,
  ): Promise<void> {
    if (!this.readProcessSnapshotFn) throw new Error("Linux process snapshot unavailable");
    if (proof.kind === "group") {
      const exact = await this.exactOwnedPids(profileId, launch);
      const snapshot = await this.readProcessSnapshotFn();
      const root = exact?.includes(proof.rootPid)
        ? snapshot?.records.find((record) => record.pid === proof.rootPid)
        : null;
      if (!exact?.length
        || root?.startTime !== proof.rootStartTime
        || root.processGroupId !== proof.rootPid) {
        throw new Error("Linux browser process-group identity changed before signaling");
      }
      if (expected && !this.launchGenerationMatches(profileId, expected)) {
        throw new Error("launch generation changed before Linux process-group signaling");
      }
      await this.killProcessGroupFn(proof.rootPid);
      return;
    }

    const deadline = Date.now() + this.teardownTimeoutMs;
    while (true) {
      const exact = await this.exactOwnedPids(profileId, launch);
      const snapshot = await this.readProcessSnapshotFn();
      const root = exact && snapshot && this.exactLinuxRoot(exact, snapshot) === proof.rootPid
        ? snapshot.records.find((record) => record.pid === proof.rootPid)
        : null;
      if (!exact?.length || root?.startTime !== proof.rootStartTime) {
        throw new Error("Linux browser root identity changed before tree signaling");
      }
      const members = collectLinuxProcessTree(proof.rootPid, snapshot!);
      if (!members) throw new Error("Linux browser ancestry became inconclusive before signaling");
      for (const member of members) {
        if (!proof.members.some((known) => known.pid === member.pid && known.startTime === member.startTime)) {
          proof.members.push(member);
        }
      }
      const target = members.find((member) => member.pid !== proof.rootPid);
      if (!target) {
        if (expected && !this.launchGenerationMatches(profileId, expected)) {
          throw new Error("launch generation changed before Linux root signaling");
        }
        await this.killPidFn(proof.rootPid);
        return;
      }
      if (expected && !this.launchGenerationMatches(profileId, expected)) {
        throw new Error("launch generation changed before Linux descendant signaling");
      }
      await this.killPidFn(target.pid);
      if (Date.now() >= deadline) throw new Error("Linux browser descendants did not stop within teardown deadline");
    }
  }

  private async launchStoppedOnce(
    profileId: string,
    launch: LaunchInfo,
    proof?: LinuxTerminationProof,
  ): Promise<{ stopped: boolean; reason?: string }> {
    const currentWs = await this.probeLaunchCdp(launch);
    if (currentWs !== null && (!launch.ws || currentWs === launch.ws)) {
      return { stopped: false, reason: `recorded CDP browser still answers on port ${launch.debugPort}` };
    }
    const scanned = await this.exactOwnedPids(profileId, launch);
    if (scanned === null) return { stopped: false, reason: "exact host process scan was inconclusive" };
    if (scanned.length > 0) return { stopped: false, reason: `owned browser pid ${scanned[0]} is still alive` };

    if (proof) {
      const snapshot = await this.readProcessSnapshotFn?.();
      if (!snapshot || snapshot.incomplete) return { stopped: false, reason: "Linux process-tree scan was inconclusive" };
      if (proof.kind === "group") {
        if (snapshot.records.some((record) => record.processGroupId === proof.rootPid)) {
          return { stopped: false, reason: `owned process group ${proof.rootPid} still has members` };
        }
      } else if (proof.members.some((member) => snapshot.records.some(
        (record) => record.pid === member.pid && record.startTime === member.startTime,
      ))) {
        return { stopped: false, reason: "owned Linux browser tree still has members" };
      }
    }
    if (currentWs !== null) {
      this.log(`stop ${profileId}: debug port ${launch.debugPort} was recycled by a different CDP browser; ignoring it`);
    }
    return { stopped: true };
  }

  /** Bounded authoritative CDP plus exact root/tree disappearance check. */
  private async confirmLaunchStopped(
    profileId: string,
    launch: LaunchInfo,
    proof?: LinuxTerminationProof,
    poll = false,
  ): Promise<boolean> {
    const deadline = Date.now() + (poll ? this.teardownTimeoutMs : 0);
    while (true) {
      const result = await this.launchStoppedOnce(profileId, launch, proof);
      if (result.stopped) return true;
      if (Date.now() >= deadline) {
        this.log(`stop ${profileId}: ${result.reason ?? "teardown could not be confirmed"}`);
        return false;
      }
      await sleep(this.teardownPollMs);
    }
  }

  private async confirmPersistedLaunchStopped(profileId: string, launch: LaunchInfo): Promise<boolean> {
    if (launch.engine === "firefox") return this.confirmLaunchStopped(profileId, launch);
    if (this.hostPlatform !== "linux" || !this.readProcessSnapshotFn) return true;
    const proof = this.persistedGroupProof(launch);
    return !!proof && await this.confirmLaunchStopped(profileId, launch, proof);
  }

  private closeRelay(profileId: string): void {
    const relay = this.relays.get(profileId);
    if (relay) {
      try {
        relay.close();
      } catch {}
      this.relays.delete(profileId);
    }
  }

  /**
   * Recreate a restart-survivor's proxy relay only after the
   * caller has established lifecycle ownership and checked its durable persona.
   * reconcileOrphans deliberately never calls this: merely discovering a live
   * process must not restore its account network before hub claim/certification.
   */
  /** True when this call reattached the relay. */
  private async ensureSurvivorRelay(stored: Profile, launch: LaunchInfo): Promise<boolean> {
    // The browser points at the relay for the proxy it was launched with.
    const profile = launchedProfile(stored, launch);
    if (!needsProxyRelay(profile)) return false;
    if (this.relays.has(profile.id)) return false;
    if (!launch.relayPort) {
      // Older managers gave an HTTP proxy without a login to the browser itself.
      if (profile.proxy!.type === "http" && !profile.proxy!.user) return false;
      throw new Error(`proxied survivor ${profile.id} predates the required relay; close it and reopen with the current manager`);
    }
    let relay: ProxyRelay;
    try {
      relay = await startProxyRelay(
        {
          type: profile.proxy!.type === "socks5" ? "socks5" : "http",
          host: profile.proxy!.host,
          port: Number(profile.proxy!.port),
          user: profile.proxy!.user,
          pass: profile.proxy!.pass,
        },
        { port: launch.relayPort },
      );
    } catch {
      throw new BrowserLaunchError("relay_setup");
    }
    const current = this.store.getLaunch(profile.id);
    const sameGeneration = current?.debugPort === launch.debugPort
      && current.startedAt === launch.startedAt;
    if (!sameGeneration || this.relays.has(profile.id)) {
      relay.close();
      if (!sameGeneration) throw new Error(`launch generation changed while restoring proxy relay for ${profile.id}`);
      return false;
    }
    this.relays.set(profile.id, relay);
    this.log(`reattached proxy relay for ${profile.id}`);
    return true;
  }

  /**
   * On macOS a browser keeps running after its last window closes, so a Local profile stayed
   * "running" with no window, unlike on Windows and Linux. Stop it as the app's Close does once no
   * page is left for several checks in a row. A script that closes every page and opens a new one
   * at once keeps its browser. A browser with no page ends on Windows and Linux too, so scripts and
   * reattached browsers get the same rule there and here. Cloud keeps its browser alive and saves it
   * itself, and remote mode restores its own session, so only Local launches are watched.
   */
  private watchLastWindow(profileId: string, opts: LaunchStartOptions, headless: boolean): void {
    if (this.hostPlatform !== "darwin" || headless || opts.keepAliveWithoutWindows || opts.restoreLocalSession === false) return;
    const launch = this.store.getLaunch(profileId);
    if (!launch) return;
    const generation = { debugPort: launch.debugPort, startedAt: launch.startedAt };
    const existing = this.lastWindowWatches.get(profileId);
    if (existing && existing.generation.debugPort === generation.debugPort && existing.generation.startedAt === generation.startedAt) return;
    this.unwatchLastWindow(profileId);
    const watch = { generation, misses: 0, checking: false, timer: undefined as unknown as ReturnType<typeof setInterval> };
    watch.timer = setInterval(() => { void this.checkLastWindow(profileId, watch).catch(() => {}); }, this.windowCheckMs);
    (watch.timer as { unref?: () => void }).unref?.();
    this.lastWindowWatches.set(profileId, watch);
  }

  private unwatchLastWindow(profileId: string): void {
    const watch = this.lastWindowWatches.get(profileId);
    if (!watch) return;
    clearInterval(watch.timer);
    this.lastWindowWatches.delete(profileId);
  }

  private async checkLastWindow(
    profileId: string,
    watch: { generation: LaunchGeneration; misses: number; checking: boolean },
  ): Promise<void> {
    if (watch.checking || this.lastWindowWatches.get(profileId) !== watch) return;
    if (!this.launchGenerationMatches(profileId, watch.generation)) { this.unwatchLastWindow(profileId); return; }
    if (this.startsInFlight.has(profileId) || this.stopsInFlight.has(profileId)) return;
    watch.checking = true;
    try {
      watch.misses = await this.hasPageTargets(profileId) ? 0 : watch.misses + 1;
      if (watch.misses < WINDOW_CLOSED_CHECKS || this.lastWindowWatches.get(profileId) !== watch) return;
      this.unwatchLastWindow(profileId);
      this.log(`${profileId}: last browser window closed; stopping the browser`);
      await this.stop(profileId, watch.generation);
    } finally {
      watch.checking = false;
    }
  }

  /**
   * Stop the browser for `profileId`; true only when teardown is confirmed.
   * When `expected` is set, refuse a replacement launch generation.
   * Concurrent stops coalesce, and start() will wait for this full transition
   * (including its final launch-row cleanup) before reusing the profile.
   */
  async stop(profileId: string, expected?: LaunchGeneration): Promise<boolean> {
    if (expected && !this.launchGenerationMatches(profileId, expected)) return false;
    this.unwatchLastWindow(profileId);
    const existingStop = this.stopsInFlight.get(profileId);
    const starting = this.startsInFlight.get(profileId);
    const startQueuedAfterExistingStop = !!existingStop && !!starting &&
      this.startAfterStop.get(profileId) === existingStop;
    if (existingStop && !startQueuedAfterExistingStop) {
      if (!expected) return existingStop;
      return existingStop.then((stopped) => stopped && this.store.getLaunch(profileId) === null);
    }
    // See start(): defer until this stop is discoverable, but wait only for the
    // start that was already registered when stop() was called. That start ends early.
    this.cancelStart(profileId);
    let promise!: Promise<boolean>;
    promise = Promise.resolve()
      .then(async () => {
        if (existingStop) await existingStop;
        if (starting) {
          this.log(`stop ${profileId}: cancelling the start in progress`);
          const cancelled = await starting.then(() => false, (error) => error instanceof LaunchCancelled);
          // The cancelled start already closed the browser that `expected` names.
          if (cancelled && !this.store.getLaunch(profileId)) return true;
        }
        // The post-stop cache delete runs on; start() waits for it and deletion is blocked until it ends.
        return await this.doStop(profileId, expected);
      })
      .finally(() => {
        if (this.stopsInFlight.get(profileId) === promise) {
          this.stopsInFlight.delete(profileId);
        }
      });
    this.stopsInFlight.set(profileId, promise);
    return promise;
  }

  private launchGenerationMatches(profileId: string, expected: LaunchGeneration): boolean {
    const current = this.store.getLaunch(profileId);
    return current?.debugPort === expected.debugPort && current.startedAt === expected.startedAt;
  }

  private async doStop(profileId: string, expected?: LaunchGeneration): Promise<boolean> {
    let launch = this.store.getLaunch(profileId);
    if (expected && !this.launchGenerationMatches(profileId, expected)) return false;
    if (launch && (!launch.binaryPath || !launch.userDataDir)) {
      const adopted = await this.adoptLegacyLaunchIdentity(profileId, launch);
      if (!adopted) {
        this.liveReserved.add(launch.debugPort);
        this.log(
          `stop ${profileId}: legacy launch has no recorded process identity and did not exactly match the current deployment; ` +
          "keeping it quarantined (close browsers before upgrading, or restore the original binary/data-root configuration)",
        );
        return false;
      }
      launch = adopted;
    }
    if (launch && !this.launchGenerationMatches(profileId, launch)) return false;
    const proc = this.procs.get(profileId);
    const initial = launch
      ? await this.inspectLaunchLiveness(profileId, launch, proc, true)
      : null;
    let teardownConfirmed = !launch && !proc;
    const requiresLinuxProof = this.hostPlatform === "linux" && !!this.readProcessSnapshotFn;
    let linuxProof: LinuxTerminationProof | null = null;
    if (requiresLinuxProof && launch) {
      linuxProof = initial?.process === "alive"
        ? await this.prepareLinuxTermination(profileId, launch)
        : this.persistedGroupProof(launch);
    }
    try {
      // Graceful first: ask the browser to close over CDP so Chromium commits its
      // cookie/session store to disk and exits on its own. A bare SIGKILL /
      // taskkill /F (below) would drop a just-acquired session that hadn't reached
      // Chromium's periodic commit yet — and force-killing DURING a graceful close
      // interrupts the flush, so we must wait for the real exit. browserCloseFn
      // returns true once the debug endpoint is gone, but an OS process can
      // survive after dropping its listener. Exact process verification below
      // is still the final source of truth.
      // Chromium's Browser.close requires exact OS identity: a recycled port
      // can expose an unrelated CDP endpoint. Firefox status instead authenticates
      // the exact owner and launch, even when native window close leaves the host
      // scan inconclusive. Final disappearance and force-kill checks stay exact.
      const wasAlive = initial?.cdpAlive === true && initial.cdpWs === launch?.ws && (
        initial.process === "alive" || (launch?.engine === "firefox" && !!launch.firefoxOwner)
      );
      const hasLinuxTreeProof = !requiresLinuxProof || !!linuxProof;
      if (wasAlive && hasLinuxTreeProof && launch?.ws) {
        if (!this.launchGenerationMatches(profileId, launch)) return false;
        try {
          const closed = launch.engine === "firefox" && launch.firefoxOwner
            ? await this.firefoxRuntime.close(launch.firefoxOwner, { timeoutMs: this.gracefulStopMs }).then(() => true)
            : await this.browserCloseFn(launch.ws, this.gracefulStopMs);
          if (closed) {
            if (await this.confirmLaunchStopped(profileId, launch, linuxProof ?? undefined, true)) {
              if (this.forgetLaunch(profileId, launch)) return true;
              // A dashboard poll may have forgotten this same closed launch first.
              if (!this.store.getLaunch(profileId)) return true;
              this.log(`stop ${profileId}: launch generation changed after graceful close; leaving the replacement owned`);
              return false;
            }
            this.log(`stop ${profileId}: graceful CDP close completed but an owned process may remain; forcing exact owners`);
          }
        } catch (err) {
          this.log(`stop ${profileId}: graceful close failed (${err}); forcing`);
        }
      }

      if (launch) {
        // Force an exact ownership scan here even when CDP answers. Persisted
        // signal-0 alone is unsafe: that PID may belong to an unrelated process
        // after OS recycling. This applies to retained in-memory handles too.
        const forceState = await this.inspectLaunchLiveness(profileId, launch, proc, true);
        if (forceState.process === "alive") {
          if (requiresLinuxProof) {
            linuxProof ||= await this.prepareLinuxTermination(profileId, launch);
            if (!linuxProof) {
              this.log(`stop ${profileId}: Linux root/tree ownership could not be proven; refusing to signal`);
            } else {
              await this.signalLinuxTermination(profileId, launch, linuxProof, launch);
              teardownConfirmed = await this.confirmLaunchStopped(profileId, launch, linuxProof, true);
            }
          } else {
            for (const pid of forceState.ownedPids) {
              if (!this.launchGenerationMatches(profileId, launch)) return false;
              await this.killPidFn(pid);
            }
            teardownConfirmed = await this.confirmLaunchStopped(profileId, launch, undefined, true);
          }
        } else if (forceState.process === "dead") {
          if (requiresLinuxProof && !linuxProof && launch.engine !== "firefox") {
            this.log(`stop ${profileId}: pre-patch Linux tree cannot be anchored after its root disappeared; retaining ownership`);
          } else {
            teardownConfirmed = await this.confirmLaunchStopped(profileId, launch, linuxProof ?? undefined);
          }
        } else {
          // PID recovery/scan failure is not death evidence. Keep every resource
          // so a later exact scan can recover it and no duplicate can launch.
        }
      }
    } catch (err) {
      this.log(`stop ${profileId}: kill failed: ${err}`);
      teardownConfirmed = false;
    }

    if (teardownConfirmed) {
      if (launch && !this.forgetLaunch(profileId, launch)) {
        // A dashboard poll may have forgotten this same dead launch first.
        if (this.store.getLaunch(profileId)) {
          teardownConfirmed = false;
          this.log(`stop ${profileId}: launch generation changed during teardown; leaving the replacement owned`);
        }
      }
      else {
        this.closeRelay(profileId);
        this.procs.delete(profileId);
      }
    } else if (launch) {
      this.liveReserved.add(launch.debugPort);
      this.log(
        `stop ${profileId}: teardown could not be confirmed (pid=${initial?.pid ?? 0}, cdp=${initial?.cdpAlive ? "alive" : "unreachable"}); keeping launch ownership`,
      );
    }
    return teardownConfirmed;
  }

  /** True iff the profile still has a visible page target for its current generation. */
  async hasPageTargets(profileId: string): Promise<boolean> {
    const launch = this.store.getLaunch(profileId);
    if (!launch) return false;
    try {
      if (launch.engine === "firefox") return (await this.firefoxStatus(launch)).hasPages;
      const response = await this.fetchFn(`http://127.0.0.1:${launch.debugPort}/json/list`);
      if (!response.ok) return true;
      const targets = await response.json() as Array<{ type?: unknown }>;
      const current = this.store.getLaunch(profileId);
      if (!current || current.debugPort !== launch.debugPort || current.startedAt !== launch.startedAt) {
        return true;
      }
      return targets.some((target) => target?.type === "page");
    } catch {
      // Surface detection must never reinterpret an uncertain CDP probe as a user close.
      return true;
    }
  }

  browserStorageWatchPaths(profileId: string): string[] {
    const root = this.store.getLaunch(profileId)?.userDataDir ?? this.userDataDir(profileId);
    if (this.store.getProfile(profileId)?.engine === "firefox") return [join(root, "storage", "default")];
    return [
      join(root, "Default", "Network"),
      join(root, "Default", "Local Storage", "leveldb"),
      join(root, "Default", "IndexedDB"),
    ];
  }

  /** Start a proxy exit lookup early (Cloud does while its open request runs); start() reuses it. */
  prefetchProxyExit(proxy: ProxySpec): void {
    void this.lookupExitLocationFn?.(proxy).catch(() => null);
  }

  /**
   * Resolves when the post-stop cache delete that runs on after stop() has ended, or after
   * timeoutMs. Delete paths call this first, then still apply profileDeletionBlocked.
   */
  async cacheCleanupSettled(profileId: string, timeoutMs = 30_000): Promise<void> {
    const clearing = this.cacheClears.get(profileId);
    if (!clearing) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([clearing, new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); })]);
    clearTimeout(timer);
  }

  /** Block destructive profile deletion while any owned lifecycle (or post-stop cache delete) can still use its data directory. */
  profileDeletionBlocked(profileId: string): boolean {
    return this.startsInFlight.has(profileId)
      || this.stopsInFlight.has(profileId)
      || this.procs.has(profileId)
      || this.cacheClears.has(profileId)
      || this.store.getLaunch(profileId) !== null;
  }

  /** Native-close URLs; Cloud capture accepts only the exact launch generation. */
  closedFirefoxTabs(profileId: string, launch?: { debugPort: number | null; startedAt: number | null }): string[] | undefined {
    if (this.store.getProfile(profileId)?.engine !== "firefox") return undefined;
    try {
      const saved = JSON.parse(readFileSync(join(this.userDataDir(profileId), "aliasmode-session-tabs.json"), "utf8"));
      if (typeof saved.generation !== "string" || !Array.isArray(saved.tabs) || saved.tabs.some((url: unknown) => typeof url !== "string")) return undefined;
      if (launch && saved.generation !== `${launch.debugPort}:${launch.startedAt}`) return undefined;
      return bundleTabUrls(JSON.stringify({ tabs: saved.tabs }));
    } catch {
      return undefined;
    }
  }

  /** Best-effort Local export/managed-close snapshot. Never opens a browser. */
  async captureLocalSession(profileId: string): Promise<boolean> {
    const launch = this.store.getLaunch(profileId);
    if (!launch) return false;
    const unchanged = () => this.launchGenerationMatches(profileId, launch)
      && this.store.getLaunch(profileId)?.ws === launch.ws
      && !this.startsInFlight.has(profileId) && !this.stopsInFlight.has(profileId)
      && !this.store.getPendingSessionBundle(profileId);
    try {
      if (!unchanged() || !await this.certifiedActive(profileId) || !unchanged()) return false;
      const previous = this.store.getSessionBundle(profileId) ?? "";
      let bundle = await this.readSessionFn(launch.ws, {
        captureSeed: sessionCaptureSeed(previous),
      });
      const captured = parseCapturedSessionBundle(bundle);
      if (captured.tabs === undefined) bundle = JSON.stringify({ ...captured, tabs: this.closedFirefoxTabs(profileId, launch) ?? bundleTabUrls(previous) });
      if (!unchanged() || !await this.active(profileId) || !unchanged()) return false;
      this.store.saveSessionBundle(profileId, bundle);
      return true;
    } catch {
      this.log(`${profileId}: session snapshot unavailable; keeping the last saved state`);
      return false;
    }
  }

  /** True iff the profile's browser is currently reachable over CDP. */
  async active(profileId: string): Promise<boolean> {
    const launch = this.store.getLaunch(profileId);
    if (!launch) return false;
    const trackedProc = this.procs.get(profileId);
    const currentWs = await this.probeLiveLaunchCdp(launch, trackedProc);
    if (!currentWs) return false;
    const afterProbe = this.store.getLaunch(profileId);
    if (!afterProbe
      || afterProbe.debugPort !== launch.debugPort
      || afterProbe.startedAt !== launch.startedAt
      || afterProbe.ws !== launch.ws) {
      return false;
    }

    // The hot Telegram checkpoint calls active() every few seconds. A current
    // manager handle, unchanged browser UUID, and live PID are a cheap launch-
    // generation proof. Any suspicious transition falls back to the exact
    // executable/port/user-data scan before we trust or refresh the endpoint.
    if (!trackedProc) {
      const proof = this.verifiedExternal.get(profileId);
      const proofMatches = proof?.debugPort === launch.debugPort
        && proof.ws === currentWs
        && proof.pid > 0
        && Date.now() - proof.verifiedAt <= EXTERNAL_OWNERSHIP_PROOF_TTL_MS;
      if (proofMatches) {
        try {
          if (this.isPidAliveFn(proof.pid)) return true;
        } catch {
          // Fall through to an exact scan.
        }
      }
      this.verifiedExternal.delete(profileId);
    }

    let needsExactScan = !trackedProc || currentWs !== launch.ws || trackedProc.pid <= 0;
    if (trackedProc && !needsExactScan) {
      try {
        needsExactScan = !this.isPidAliveFn(trackedProc.pid);
      } catch {
        needsExactScan = true;
      }
    }
    if (!needsExactScan) return true;

    const liveness = await this.inspectLaunchLiveness(
      profileId,
      launch,
      trackedProc,
      true,
    );
    if (!liveness.cdpAlive) return false;
    if (liveness.process !== "alive") return false;
    const currentLaunch = this.store.getLaunch(profileId);
    if (!currentLaunch
      || currentLaunch.debugPort !== launch.debugPort
      || currentLaunch.startedAt !== launch.startedAt
      || currentLaunch.ws !== launch.ws) {
      this.verifiedExternal.delete(profileId);
      return false;
    }
    const verifiedWs = liveness.cdpWs!;
    if (!trackedProc) {
      this.verifiedExternal.set(profileId, {
        pid: liveness.pid,
        debugPort: launch.debugPort,
        ws: verifiedWs,
        verifiedAt: Date.now(),
      });
    }
    if (verifiedWs !== launch.ws) {
      this.store.recordLaunch({ ...currentLaunch, ws: verifiedWs });
      this.log(`profile ${profileId} active CDP websocket changed on port ${launch.debugPort}; refreshed stored endpoint`);
    }
    return true;
  }

  /** Reapply host and proxy-egress gates to a browser that survived a manager restart. */
  async verifyRunningIdentity(profileId: string): Promise<void> {
    assertSafeProfileId(profileId);
    let profile = this.store.getProfile(profileId);
    if (!profile) throw new Error(`cannot verify survivor ${profileId}: profile is missing`);
    const snapshot = JSON.stringify(profile);
    this.assertHostCompatibility(launchedProfile(profile, this.store.getLaunch(profileId)));
    const approvedBinarySha256 = this.approvedBinarySha256(binaryKind(profile));
    if (!(await this.active(profileId))) throw new Error(`cannot verify survivor ${profileId}: browser identity/CDP is unavailable`);

    const launch = this.store.getLaunch(profileId);
    if (!launch) throw new Error(`cannot verify survivor ${profileId}: launch record is missing`);
    if (
      launch.engine !== "firefox"
      && launch.headless !== true
      && !this.procs.has(profileId)
      && launch.searchBootstrapRevision !== SEARCH_PROVIDER_BOOTSTRAP_REVISION
    ) {
      throw new Error(`cannot verify survivor ${profileId}: safe search setup was not attempted`);
    }
    this.assertStoredLaunchPersona(profile, launch, approvedBinarySha256);
    const generation = `${launch.debugPort}:${launch.startedAt}`;
    profile = this.requireUnchangedProfile(profileId, snapshot, "survivor CDP verification");
    // A launch recorded before its identity was stored: the check above proved it runs with the
    // stored profile, so later edits apply at its next start instead of failing this check.
    if (!launch.persona) this.store.setLaunchPersona(profileId, launch.startedAt, launchPersona(profile));
    if (!launchedProfile(profile, launch).proxy) {
      this.markIdentityCertified(profileId);
      void this.watchSurvivorWindow(profileId);
      return;
    }
    let current = this.store.getLaunch(profileId);
    if (!current || `${current.debugPort}:${current.startedAt}` !== generation) {
      throw new Error(`cannot verify survivor ${profileId}: launch generation changed before relay restoration`);
    }
    const wasCertified = this.isIdentityCertified(profileId);
    const reattached = await this.ensureSurvivorRelay(profile, current);
    profile = this.requireUnchangedProfile(profileId, snapshot, "survivor relay restoration");
    current = this.store.getLaunch(profileId);
    if (!current || `${current.debugPort}:${current.startedAt}` !== generation) {
      throw new Error(`cannot verify survivor ${profileId}: launch generation changed during relay restoration`);
    }
    this.markIdentityCertified(profileId);
    // Cloud checks a running profile before each checkpoint; only a real restoration is news.
    if (reattached || !wasCertified) this.log(`survivor identity verified for ${profileId}: host persona + relay restored`);
    void this.watchSurvivorWindow(profileId);
  }

  /** Return a proven durable survivor-policy mismatch, or null for transport uncertainty. */
  private survivorPolicyMismatch(profileId: string, generation: string): string | null {
    try {
      const profile = this.store.getProfile(profileId);
      if (!profile) throw new Error(`cannot verify survivor ${profileId}: profile is missing`);
      const launch = this.store.getLaunch(profileId);
      this.assertHostCompatibility(launchedProfile(profile, launch));
      const approvedBinarySha256 = this.approvedBinarySha256(binaryKind(profile));
      if (!launch || `${launch.debugPort}:${launch.startedAt}` !== generation) return null;
      this.assertStoredLaunchPersona(profile, launch, approvedBinarySha256);
      if (
        launch.engine !== "firefox"
        && launch.headless !== true
        && !this.procs.has(profileId)
        && launch.searchBootstrapRevision !== SEARCH_PROVIDER_BOOTSTRAP_REVISION
      ) {
        throw new Error("safe search setup was not attempted");
      }
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  /**
   * Safe externally-visible Active state. Raw active() is only a liveness
   * primitive; a survivor is not exposed until this manager has certified its
   * full identity once for the unchanged profile/launch generation.
   */
  async certifiedActive(profileId: string): Promise<boolean> {
    const starting = this.startsInFlight.get(profileId);
    if (starting) await starting.catch(() => {});
    if (!(await this.active(profileId).catch(() => false))) {
      this.clearIdentityCertification(profileId, true);
      return false;
    }
    if (this.isIdentityCertified(profileId)) return true;
    const existing = this.certificationsInFlight.get(profileId);
    if (existing) return existing;
    const target = this.store.getLaunch(profileId);
    const targetGeneration = target ? `${target.debugPort}:${target.startedAt}` : "";
    let promise!: Promise<boolean>;
    promise = (async () => {
      try {
        await this.verifyRunningIdentity(profileId);
        return this.isIdentityCertified(profileId) && await this.active(profileId).catch(() => false);
      } catch (error) {
        this.clearIdentityCertification(profileId, true);
        const current = this.store.getLaunch(profileId);
        if (!current || `${current.debugPort}:${current.startedAt}` !== targetGeneration) return false;
        const detail = error instanceof Error ? error.message : String(error);
        const mismatch = this.survivorPolicyMismatch(profileId, targetGeneration);
        const proven = this.provenGenerations.get(profileId);
        if (mismatch && proven?.generation === targetGeneration && await this.active(profileId).catch(() => false)) {
          // The profile was edited while a browser that this process proved runs. That browser keeps
          // its launch-time identity until it closes; the edit applies at the next open.
          if (!proven.staleLogged) {
            proven.staleLogged = true;
            this.log(`${profileId}: profile changed while open (${mismatch}); the browser keeps running and the change applies at the next open`);
          }
          return true;
        }
        if (mismatch) {
          const stopped = await this.stop(profileId).catch(() => false);
          this.log(
            stopped
              ? `survivor identity certification failed (${mismatch}); browser stopped with confirmed death`
              : `survivor identity certification failed (${mismatch}); stop was not confirmed and ownership was retained`,
          );
          return false;
        }
        const reconciled = await this.reconcileOrphan(profileId, {
          debugPort: current.debugPort,
          startedAt: current.startedAt,
        }).catch(() => "alive" as const);
        this.log(
          `survivor identity certification was inconclusive (${detail}); ` +
          `non-destructive reconciliation reported ${reconciled}`,
        );
        return false;
      } finally {
        if (this.certificationsInFlight.get(profileId) === promise) this.certificationsInFlight.delete(profileId);
      }
    })();
    this.certificationsInFlight.set(profileId, promise);
    return promise;
  }

  /**
   * Certify every persisted survivor before serving standalone Active status.
   * Each survivor's certification is an independent per-profile network probe
   * (proxy egress + CDP), so run them with bounded concurrency rather
   * than serially — otherwise a fleet of survivors behind slow proxies stalls
   * dashboard startup for the sum of every probe's latency.
   */
  async certifySurvivors(): Promise<{ certified: number; stopped: number }> {
    let certified = 0;
    let stopped = 0;
    const launches = this.store.listLaunches();
    const certifyOne = async (launch: LaunchInfo): Promise<void> => {
      if (
        !launch.binaryPath
        || !launch.userDataDir
        || !launch.binarySha256
        || !launch.personaDigest
      ) {
        const confirmed = await this.stop(launch.profileId).catch(() => false);
        if (!confirmed) {
          this.log(
            `legacy survivor ${launch.profileId} could not be safely stopped; it remains reserved and is not exposed as Active`,
          );
        }
        stopped++;
        return;
      }
      if (await this.certifiedActive(launch.profileId)) {
        certified++;
        void this.watchSurvivorWindow(launch.profileId);
      }
      else stopped++;
    };
    const CONCURRENCY = 8;
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < launches.length) {
        const launch = launches[next++]!;
        await certifyOne(launch);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, launches.length) }, () => worker()),
    );
    return { certified, stopped };
  }

  /** The start still at work on this launch. An older launch of the profile belongs to no start. */
  private startOf(launch: LaunchInfo): OpenCancel | undefined {
    const start = this.startCancels.get(launch.profileId);
    return start && launch.startedAt >= start.startedAt ? start : undefined;
  }

  /**
   * True while a start waits for its browser. A process list read before the spawn cannot show that
   * browser, and a forgotten launch closes the proxy relay the browser is about to use.
   */
  private comingUp(launch: LaunchInfo): boolean {
    return !!this.startOf(launch)
      && ((launch.engine === "firefox" && !launch.pid) || Date.now() - launch.startedAt <= 5_000);
  }

  private async inspectForReconcile(
    launch: LaunchInfo,
    trackedProc: SpawnedProcess | undefined,
  ): Promise<{ liveness: LaunchLiveness; exactVerified: boolean }> {
    if (!trackedProc) {
      const proof = this.verifiedExternal.get(launch.profileId);
      if (proof?.debugPort === launch.debugPort && proof.pid > 0
        && Date.now() - proof.verifiedAt <= EXTERNAL_OWNERSHIP_PROOF_TTL_MS) {
        let processAlive = false;
        try { processAlive = this.isPidAliveFn(proof.pid); } catch {}
        if (processAlive) {
          const cdpWs = await this.probeLaunchCdp(launch);
          if (cdpWs === null || cdpWs === proof.ws) {
            return {
              exactVerified: false,
              liveness: {
                cdpAlive: cdpWs !== null,
                cdpWs,
                pid: proof.pid,
                ownedPids: [proof.pid],
                process: "alive",
              },
            };
          }
        }
        this.verifiedExternal.delete(launch.profileId);
      }
    }
    return {
      liveness: await this.inspectLaunchLiveness(launch.profileId, launch, trackedProc, !trackedProc),
      exactVerified: !trackedProc,
    };
  }

  /**
   * A browser busy with a heavy page or a capture can miss one 800 ms probe. Callers of active()
   * stop or replace a browser that reads as gone, so a still-running process gets a few more probes
   * (about 3 s in all) before it counts as gone. A dead process answers at once.
   */
  private async probeLiveLaunchCdp(launch: LaunchInfo, trackedProc?: SpawnedProcess): Promise<string | null> {
    for (let attempt = 0; ; attempt++) {
      const ws = await this.probeLaunchCdp(launch);
      if (ws || attempt >= ACTIVE_PROBE_RETRIES) return ws;
      const pid = trackedProc?.pid ?? launch.pid;
      let alive = false;
      try { alive = pid > 0 && this.isPidAliveFn(pid); } catch {}
      if (!alive) return null;
      await Bun.sleep(ACTIVE_PROBE_RETRY_MS);
    }
  }

  private async probeLaunchCdp(launch: LaunchInfo): Promise<string | null> {
    if (launch.engine === "firefox") {
      try { await this.firefoxStatus(launch); return launch.ws; } catch { return null; }
    }
    try {
      const res = await this.fetchFn(`http://127.0.0.1:${launch.debugPort}/json/version`);
      if (!res.ok) return null;
      // A bare HTTP 200 isn't proof the browser is alive: after a crash + OS
      // port reuse, an unrelated local service could answer here. Require a real
      // CDP payload so active() never lies — otherwise stop() could kill a
      // recycled PID and doStart() could reattach to a stale ws.
      const data = await res.json();
      const ws = data?.webSocketDebuggerUrl;
      return typeof ws === "string" && ws.startsWith("ws") ? ws : null;
    } catch {
      return null;
    }
  }

  /**
   * One-line diagnosis of why a CDP connect might be failing for a running profile: is the process
   * alive, does the debug port still answer /json/version, and does the browser ws it now reports match
   * the one we recorded at launch (a mismatch = we're connecting to a STALE target that will just hang).
   * Purely observational; used to make connectOverCDP timeouts actionable instead of opaque.
   */
  async diagnoseCdp(profileId: string): Promise<string> {
    const launch = this.store.getLaunch(profileId);
    if (!launch) return "no launch record";
    if (launch.engine === "firefox") {
      return `engine=firefox pid=${launch.pid} owner=${await this.probeLaunchCdp(launch) ? "reachable" : "unreachable"}`;
    }
    const parts: string[] = [`pid=${launch.pid}`, `port=${launch.debugPort}`];
    try {
      process.kill(launch.pid, 0); // signal 0 = existence check (throws if the process is gone)
      parts.push("proc=alive");
    } catch {
      parts.push("proc=DEAD");
    }
    try {
      const res = await this.fetchFn(`http://127.0.0.1:${launch.debugPort}/json/version`);
      if (!res.ok) {
        parts.push("/json/version=not-ok");
      } else {
        const data: any = await res.json().catch(() => ({}));
        const cur = typeof data?.webSocketDebuggerUrl === "string" ? data.webSocketDebuggerUrl : "";
        parts.push("/json/version=ok");
        if (cur && launch.ws && cur !== launch.ws) parts.push(`ws=STALE (recorded ${launch.ws}, port now reports ${cur})`);
        else if (cur) parts.push("ws=matches");
        else parts.push("ws=missing-in-version");
      }
    } catch (e) {
      parts.push(`/json/version=unreachable (${e instanceof Error ? e.message : e})`);
    }
    return parts.join(" ");
  }

  /**
   * Raise this profile's browser window to the foreground — for finding one
   * window among many open profiles. Uses CDP Browser.setWindowBounds: a
   * minimize→normal cycle which forces the window manager to re-raise + focus.
   */
  async listTrayTabs() {
    return Promise.all(this.store.listLaunches().map(async (launch) => {
      const group = { profileId: launch.profileId, name: this.store.getProfile(launch.profileId)?.name || launch.profileId, startedAt: launch.startedAt };
      try {
        let pages: Array<{ id: string; title: string; url: string }>;
        if (launch.firefoxOwner) {
          await this.firefoxStatus(launch);
          pages = await this.firefoxRuntime.call(launch.firefoxOwner, "list-tabs", {}, { timeoutMs: 1500 });
        } else {
          const response = await this.fetchFn(`http://127.0.0.1:${launch.debugPort}/json/list`);
          if (!response.ok) throw new Error("Cannot read tabs");
          const targets = await response.json() as Array<{ type: string; id: string; title: string; url: string }>;
          pages = targets.filter(target => target.type === "page");
        }
        if (!this.launchGenerationMatches(launch.profileId, launch)) throw new Error("Browser restarted");
        const tabs = pages.map(({ id, title, url }) => {
          const location = URL.canParse(url) ? new URL(url) : null;
          const domain = location?.hostname || location?.protocol || "";
          return { id, title: title || domain || "Untitled", domain };
        });
        return { ...group, tabs, unavailable: false };
      } catch {
        return { ...group, tabs: [], unavailable: true };
      }
    }));
  }

  async bringToFront(profileId: string, tab?: { id: string; startedAt: number }): Promise<{ browserPid?: number }> {
    const launch = this.store.getLaunch(profileId);
    if (!launch) throw new Error("profile is not running");
    if (tab && launch.startedAt !== tab.startedAt) throw new Error("Browser restarted");
    if (launch.engine === "firefox" && launch.firefoxOwner) {
      await this.firefoxStatus(launch);
      await this.firefoxRuntime.call(launch.firefoxOwner, "bring-to-front", tab ? { targetId: tab.id } : {});
      // The desktop app raises the window by this process on Windows (see raise_window).
      return this.hostPlatform === "win32" || tab ? { browserPid: launch.firefoxOwner.browserPid } : {};
    }
    await raiseWindow(launch.ws, tab?.id);
    return tab ? { browserPid: launch.pid } : {};
  }

  /**
   * Trim a profile's disk caches — the manager's equivalent of AdsPower's V2
   * delete-cache, which automation fires after every session. Without it the
   * persistent user-data dirs grow without bound over a long migration.
   *
   * Deletes ONLY cache directories (see CACHE_DIRS); never the cookies/session
   * state. Skips a live browser: on Windows its cache files are locked, and
   * deleting them under a running Chrome risks corruption. Never throws.
   */
  async clearCache(profileId: string): Promise<{ cleared: boolean }> {
    const dirs = this.store.getProfile(profileId)?.engine === "firefox" ? FIREFOX_CACHE_DIRS : CACHE_DIRS;
    return this.clearCacheDirs(profileId, dirs, "clearCache");
  }

  private clearPostStopCache(profileId: string, binaryPath?: string): void {
    const firefox = this.store.getProfile(profileId)?.engine === "firefox";
    const dirs = firefox ? FIREFOX_POST_STOP_CACHE_DIRS : POST_STOP_CACHE_DIRS;
    const componentsDir = binaryPath ? chromiumComponentsDir(binaryPath, this.hostPlatform) : null;
    const startedAt = Date.now();
    const clearing: Promise<void> = this.clearCacheDirs(profileId, dirs, "post-stop cache cleanup")
      .then(async (result) => {
        const trimmed = await this.trimSiteCaches(profileId, firefox ? FIREFOX_SITE_CACHE_DIRS : SITE_CACHE_DIRS);
        return { cleared: result.cleared || trimmed };
      })
      .then(async ({ cleared }) => {
        if (cleared) this.log(`${profileId}: rebuildable disk caches cleared after confirmed stop (${Date.now() - startedAt}ms)`);
        if (componentsDir) await this.shareComponents(profileId, componentsDir);
      })
      // Nothing awaits this after stop() returns, and an unhandled rejection ends the sidecar.
      .catch((error) => this.log(`${profileId}: post-stop cache cleanup failed: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => {
        if (this.cacheClears.get(profileId) === clearing) this.cacheClears.delete(profileId);
      });
    this.cacheClears.set(profileId, clearing);
  }

  /** Keep one copy of Chromium 155's components beside the browser; see shareChromiumComponents. */
  private async shareComponents(profileId: string, componentsDir: string): Promise<void> {
    if (!this.store.getProfile(profileId) || this.store.getLaunch(profileId)) return;
    const base = this.containedUserDataDir(profileId, "share Chromium components");
    // A Cloud profile never opened on this computer has no folder yet: nothing to share, nothing to log.
    if (!base || !existsSync(base)) return;
    try {
      await shareChromiumComponents(base, componentsDir);
    } catch (error) {
      this.log(`${profileId}: sharing Chromium components failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async clearCacheDirs(
    profileId: string,
    cacheDirs: readonly string[],
    op: string,
  ): Promise<{ cleared: boolean }> {
    // The id arrives from an unauthenticated local HTTP body. Only clear caches
    // for a KNOWN profile, and only inside the data root — a "../" id must never
    // let a request rm cache directories elsewhere on disk.
    if (!this.store.getProfile(profileId)) return { cleared: false };
    // A retained row means teardown was not confirmed even when CDP is dead.
    // Never delete cache files under that possibly-live Chromium process.
    if (this.store.getLaunch(profileId)) return { cleared: false };
    const base = this.containedUserDataDir(profileId, op);
    if (!base) return { cleared: false };
    let cleared = false;
    const dirs = cacheDirs.map((rel) => join(base, rel));
    if (cacheDirs.includes(DRIVER_CACHE_DIR)) dirs.push(...this.macShaderFolders(profileId));
    for (const dir of dirs) {
      try {
        if (existsSync(dir)) {
          // Async: this thread also runs every browser's proxy relay, and a
          // synchronous delete of a large cache stalls all of their traffic.
          await rm(dir, { recursive: true, force: true });
          cleared = true;
        }
      } catch {
        /* best-effort: a locked/missing dir must not fail cleanup */
      }
    }
    return { cleared };
  }

  /**
   * Delete site cache directories until the rest fit SITE_CACHE_CAP_BYTES: first the Cache Storage of
   * single sites, the largest first, so that a small site keeps its own; then `dirs`, in order.
   * A site that still fits after that stays: `dirs` alone can be over the cap.
   */
  private async trimSiteCaches(profileId: string, dirs: readonly string[]): Promise<boolean> {
    if (!this.store.getProfile(profileId) || this.store.getLaunch(profileId)) return false;
    const base = this.containedUserDataDir(profileId, "site cache trim");
    if (!base) return false;
    const measure = (rel: string) => directoryBytes(join(base, rel)).then((bytes) => ({ rel, bytes }));
    const names = await readdir(join(base, SITE_STORAGE_CACHE_DIR)).catch(() => []);
    const sites = await Promise.all(names.map((name) => measure(`${SITE_STORAGE_CACHE_DIR}/${name}`)));
    const caches = [...sites.sort((a, b) => b.bytes - a.bytes), ...await Promise.all(dirs.map(measure))];
    let total = caches.reduce((sum, cache) => sum + cache.bytes, 0);
    const over: string[] = [];
    for (const { rel, bytes } of caches) {
      if (total <= SITE_CACHE_CAP_BYTES) break;
      if (bytes === 0) continue;
      over.push(rel);
      total -= bytes;
    }
    for (const { rel, bytes } of [...sites].reverse()) {
      if (!over.includes(rel) || total + bytes > SITE_CACHE_CAP_BYTES) continue;
      over.splice(over.indexOf(rel), 1);
      total += bytes;
    }
    return over.length > 0 && (await this.clearCacheDirs(profileId, over, "site cache trim")).cleared;
  }

  /**
   * Reset a profile's Preferences / Secure Preferences to "{}" ONLY when they're
   * corrupt (zero-length, unparseable JSON, or a non-object root), so Chromium regenerates defaults
   * instead of showing the blocking "Your preferences can not be read" dialog. The file stays:
   * a missing Preferences makes Chromium treat the profile as new and drop its session cookies,
   * even with --restore-last-session.
   *
   * Session-safe by construction: it never touches the cookie jar
   * (Default/Network/Cookies) or the root Local State (which holds the Windows
   * cookie-encryption key) — only the settings files. And because Chromium writes
   * Preferences atomically (temp + rename), a HEALTHY live browser's file always
   * reads as valid JSON, so this can't fire against a profile that's mid-write.
   * Fully best-effort: a locked or missing file must never fail a launch.
   */
  private async repairCorruptPrefs(profileId: string): Promise<void> {
    const base = this.containedUserDataDir(profileId, "repairCorruptPrefs");
    if (!base) return;
    for (const rel of ["Default/Preferences", "Default/Secure Preferences"]) {
      const file = join(base, rel);
      try {
        if (!existsSync(file)) continue;
        const raw = readFileSync(file, "utf8");
        let valid = false;
        try {
          const parsed = JSON.parse(raw);
          valid = raw.trim().length > 0
            && typeof parsed === "object"
            && parsed !== null
            && !Array.isArray(parsed);
        } catch {
          valid = false;
        }
        if (!valid) {
          await writeFileAtomic(file, "{}");
          this.log(`repaired corrupt ${rel} for ${profileId} (regenerated by Chromium; session cookies left intact)`);
        }
      } catch {
        /* best-effort: a locked/unreadable prefs file must not block the launch */
      }
    }
  }

  /**
   * "Save proxy traffic": block images with the profile's content setting. The --blink-settings flag is ignored for
   * the first page of a tab that starts on chrome://newtab/, so it cannot do this alone.
   */
  private async persistImagesPreference(profileId: string, block: boolean): Promise<void> {
    const base = this.containedUserDataDir(profileId, "persistImagesPreference");
    if (!base) throw new Error(`cannot persist image setting for unsafe profile id ${JSON.stringify(profileId)}`);
    const file = join(base, "Default", "Preferences");
    let prefs: any = {};
    if (existsSync(file)) {
      try { prefs = JSON.parse(readFileSync(file, "utf8")); }
      catch (error) {
        if (!block) return;
        throw new Error(`cannot persist image setting for ${profileId}: Preferences is unreadable (${error instanceof Error ? error.message : error})`);
      }
    } else if (!block) return;
    if (!prefs || typeof prefs !== "object" || Array.isArray(prefs)) {
      if (!block) return;
      throw new Error(`cannot persist image setting for ${profileId}: Preferences root is not an object`);
    }
    const values = prefs.profile?.default_content_setting_values;
    if (!block && values?.images === undefined) return;
    if (block) {
      prefs.profile = { ...(prefs.profile && typeof prefs.profile === "object" ? prefs.profile : {}) };
      prefs.profile.default_content_setting_values = { ...(prefs.profile.default_content_setting_values ?? {}), images: 2 };
    } else {
      delete values.images;
    }
    mkdirSync(join(base, "Default"), { recursive: true });
    try { await writeFileAtomic(file, JSON.stringify(prefs)); }
    catch (error) { throw new Error(`cannot persist image setting for ${profileId}: ${error instanceof Error ? error.message : error}`); }
  }

  private profileNeedsExtensionsDeveloperMode(profile: Profile): boolean {
    for (const id of profile.extensions ?? []) {
      if (isFirefoxAddonId(id)) continue;
      const extension = this.store.getExtension(id);
      if (extension && extensionNeedsDeveloperMode(extension.id, extension.loadDir)) return true;
    }
    return false;
  }

  /**
   * Enable `extensions.ui.developer_mode` in Default/Preferences when the profile has assigned
   * local/file-uploaded extensions or extensions requesting `userScripts`. Never forces it off
   * when disabled so a user's manual toggle stays intact. On Windows/macOS Chromium, this pref
   * is also tracked in Secure Preferences (ENFORCE_ON_LOAD), so existing profiles may require
   * an engine-side switch to guarantee persistence across pref-hash enforcement.
   */
  private async persistExtensionsDeveloperModePreference(profileId: string, enabled: boolean): Promise<void> {
    if (!enabled) return;
    const base = this.containedUserDataDir(profileId, "persistExtensionsDeveloperModePreference");
    if (!base) throw new Error(`cannot persist extensions developer mode for unsafe profile id ${JSON.stringify(profileId)}`);
    const dir = join(base, "Default");
    const file = join(dir, "Preferences");
    let parsed: unknown = {};
    if (existsSync(file)) {
      try {
        parsed = JSON.parse(readFileSync(file, "utf8"));
      } catch (error) {
        throw new Error(
          `cannot persist extensions developer mode for ${profileId}: Preferences is unreadable (${error instanceof Error ? error.message : error})`,
        );
      }
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`cannot persist extensions developer mode for ${profileId}: Preferences root is not an object`);
    }
    const prefs = parsed as Record<string, unknown>;
    const priorExtensions = prefs.extensions && typeof prefs.extensions === "object" && !Array.isArray(prefs.extensions)
      ? (prefs.extensions as Record<string, unknown>)
      : {};
    const priorUi = priorExtensions.ui && typeof priorExtensions.ui === "object" && !Array.isArray(priorExtensions.ui)
      ? (priorExtensions.ui as Record<string, unknown>)
      : {};
    if (priorUi.developer_mode === true) return;
    prefs.extensions = {
      ...priorExtensions,
      ui: {
        ...priorUi,
        developer_mode: true,
      },
    };
    mkdirSync(dir, { recursive: true });
    try {
      await writeFileAtomic(file, JSON.stringify(prefs));
    } catch (error) {
      throw new Error(
        `cannot persist extensions developer mode for ${profileId}: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  /**
   * A site can ask Chromium for a sign-in by NTLM or Negotiate, which are made for company networks. AliasMode Chromium
   * answers with a name of the profile. CloakBrowser cannot, so its profiles answer none.
   */
  private async persistSignInSchemes(profile: Profile): Promise<void> {
    const base = this.containedUserDataDir(profile.id, "persistSignInSchemes");
    if (!base) throw new Error(`cannot persist sign-in schemes for unsafe profile id ${JSON.stringify(profile.id)}`);
    const file = join(base, "Local State");
    let state: any = {};
    // Chromium itself replaces an unreadable file, and the key of the cookies is in it.
    try { if (existsSync(file)) state = JSON.parse(readFileSync(file, "utf8")); } catch { return; }
    if (!state || typeof state !== "object" || Array.isArray(state)) return;
    const schemes = profile.chromiumRuntime ? undefined : "basic,digest";
    if (state.auth?.schemes === schemes) return;
    state.auth = { ...state.auth, schemes };
    mkdirSync(base, { recursive: true });
    await writeFileAtomic(file, JSON.stringify(state));
  }

  /** Persist the WebRTC routing floor as profile state as well as argv state. */
  private async persistWebRtcPolicyPreference(profileId: string): Promise<void> {
    const base = this.containedUserDataDir(profileId, "persistWebRtcPolicyPreference");
    if (!base) throw new Error(`cannot persist WebRTC policy for unsafe profile id ${JSON.stringify(profileId)}`);
    const dir = join(base, "Default");
    const file = join(dir, "Preferences");
    mkdirSync(dir, { recursive: true });
    let prefs: any = {};
    if (existsSync(file)) {
      try {
        prefs = JSON.parse(readFileSync(file, "utf8"));
      } catch (error) {
        throw new Error(
          `cannot persist WebRTC policy for ${profileId}: Preferences is unreadable (${error instanceof Error ? error.message : error})`,
        );
      }
    }
    if (!prefs || typeof prefs !== "object" || Array.isArray(prefs)) {
      throw new Error(`cannot persist WebRTC policy for ${profileId}: Preferences root is not an object`);
    }
    const prior = prefs.webrtc;
    prefs.webrtc = {
      ...(prior && typeof prior === "object" && !Array.isArray(prior) ? prior : {}),
      ip_handling_policy: "disable_non_proxied_udp",
    };
    try {
      await writeFileAtomic(file, JSON.stringify(prefs));
    } catch (error) {
      throw new Error(`cannot persist WebRTC policy for ${profileId}: ${error instanceof Error ? error.message : error}`);
    }
  }

  /**
   * Clear the leftovers an UNCLEAN exit (force-kill, crash) leaves in a persistent profile that
   * make its next launch come up wedged. Complements repairCorruptPrefs (which only handles an
   * unparseable Preferences). Runs on the fresh-launch path only — doStart reaches here after
   * confirming no in-proc handle and a dead recorded CDP port, so anything below is leftover, not
   * in use. Best-effort throughout: a locked/unreadable file must never block a launch.
   */
  private async clearStaleProfileState(profileId: string, resetStorageSafe = true): Promise<void> {
    const base = this.containedUserDataDir(profileId, "clearStaleProfileState");
    if (!base) return;

    // Track whether the last run ended UNCLEANLY. Either signal below implies a crash/force-kill, which
    // is also exactly when the volatile leveldb stores get left corrupt (see step 3).
    let uncleanExit = false;

    // 1) Stale process-singleton files (profile root). A clean shutdown removes these; a
    // force-kill leaves them, and the next Chrome then stalls trying to reach the dead singleton
    // before taking the dir over — long enough that the reconnect's first CDP call times out and
    // the browser reads as "wedged". Safe to delete here: no live browser holds this profile. Their
    // presence is also a crash signal that survives even a corrupt/regenerated Preferences.
    for (const rel of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) {
      try {
        const file = join(base, rel);
        if (existsSync(file)) {
          rmSync(file, { force: true });
          uncleanExit = true;
          this.log(`cleared stale ${rel} for ${profileId}`);
        }
      } catch (error) {
        this.log(`failed to clear stale ${rel} for ${profileId}: ${error instanceof Error ? error.message : error}`);
      }
    }

    // 2) Reset the "did not exit cleanly" marker in Default/Preferences (NOT Secure Preferences —
    // that carries MACs we must not resign). exit_type="Crashed" is valid JSON, so repairCorruptPrefs
    // leaves it; on the next launch Chromium then offers to restore the previous session, which can
    // interpose over the automated first page. Flip it back to a clean exit. Only rewrite when it
    // actually needs it, and preserve every other preference untouched.
    try {
      const file = join(base, "Default", "Preferences");
      if (existsSync(file)) {
        const parsed = JSON.parse(readFileSync(file, "utf8"));
        const prof = parsed?.profile;
        if (prof && typeof prof === "object" && prof.exit_type !== undefined && prof.exit_type !== "Normal") {
          const was = prof.exit_type;
          prof.exit_type = "Normal";
          prof.exited_cleanly = true;
          await writeFileAtomic(file, JSON.stringify(parsed));
          uncleanExit = true;
          this.log(`reset unclean-exit marker (exit_type=${JSON.stringify(was)}) in Default/Preferences for ${profileId}`);
        }
      }
    } catch {
      /* best-effort: unparseable prefs were already handled by repairCorruptPrefs */
    }

    // 3) After an unclean exit, a half-written leveldb store (Local Storage / IndexedDB / …) makes
    // Chromium pop "Something went wrong opening your profile. Some features may be unavailable." on the
    // next launch — and repairCorruptPrefs/step 2 don't cover those stores. When the login is re-injected
    // from the hub (remote mode → resetStorageOnUncleanExit), reset them so Chromium regenerates them
    // clean; writeSession then repopulates cookies + origin storage. This auto-heals a profile a crash
    // corrupted, with no manual folder-deleting. Best-effort; a locked file must never block a launch.
    if (this.resetStorageOnUncleanExit) {
      if (uncleanExit && !resetStorageSafe) {
        // Unclean exit, but the bundle we're about to inject can't restore the login (e.g. a first-
        // migration Telegram open with no hub session). Resetting would delete the only local copy of a
        // localStorage-based (Telegram) login, so we DON'T — better a possible restore prompt than a wipe.
        this.log(`${profileId}: unclean prior exit but no restorable session to inject — keeping volatile storage (won't risk wiping a local login)`);
      } else if (uncleanExit) {
        let reset = 0;
        for (const rel of RESETTABLE_SESSION_STORES) {
          try {
            const target = join(base, ...rel.split("/"));
            if (existsSync(target)) {
              rmSync(target, { recursive: true, force: true });
              reset++;
            }
          } catch {
            /* best-effort */
          }
        }
        this.log(`${profileId}: unclean prior exit — reset ${reset} volatile store(s) so Chromium starts clean (login re-injected from the hub)`);
      } else {
        // Logged so we can tell, per profile, whether a "something went wrong" launch was preceded by a
        // detectable crash. If a profile pops the dialog but this says "clean", the corruption arrived
        // without a signal we key on — the trigger needs widening.
        this.log(`${profileId}: clean prior exit — volatile storage kept`);
      }
    }
  }

  /**
   * Resolve a profile's user-data dir, but only if it stays inside the data
   * root. Ids arrive from an unauthenticated local HTTP body; a "../" id must
   * never let a request touch paths elsewhere on disk. Returns null (and logs)
   * if the resolved path escapes the root.
   */
  private containedUserDataDir(profileId: string, op: string): string | null {
    try {
      // The Cloud profile folder sits inside a custom profile folder; a profile named after it would hold every Cloud profile.
      if (RESERVED_DATA_DIRS.has(profileId.toLowerCase())) throw new Error("the name of an app folder");
      return this.userDataDir(profileId);
    } catch (error) {
      this.log(`${op}: refusing unsafe/out-of-root path for ${JSON.stringify(profileId)} (${error instanceof Error ? error.message : error})`);
      return null;
    }
  }

  /**
   * Remove a profile's ENTIRE persistent user-data dir (session + cache).
   * Refuses any path outside the data root — same containment as clearCache — so
   * a crafted or legacy "../" id can never aim rmSync elsewhere. Returns false
   * when refused (the caller can still drop the SQLite row, which is path-safe).
   */
  removeUserDataDir(profileId: string): boolean {
    const dir = this.containedUserDataDir(profileId, "removeUserDataDir");
    if (!dir) return false;
    for (const folder of [dir, ...this.macShaderFolders(profileId)]) rmSync(folder, { recursive: true, force: true });
    return true;
  }

  /** The folders of macShaderCacheName on a Mac, which lie outside the user-data dir. */
  private macShaderFolders(profileId: string): string[] {
    if (this.hostPlatform !== "darwin") return [];
    return ["0", "C", "T"].map((folder) => join(dirname(this.macUserDir()), folder, macShaderCacheName(profileId)));
  }

  /**
   * "New identity": delete a closed profile's whole user-data dir (cookies, history, cache, site
   * storage, service workers). Waits for the cache delete that runs on after a stop and refuses
   * while any lifecycle can still use the dir. The shared Chromium components live beside the
   * browser, not here, so they stay.
   */
  async resetUserData(profileId: string): Promise<void> {
    await this.cacheCleanupSettled(profileId);
    if (this.profileDeletionBlocked(profileId)) throw new Error("close the profile before starting a new identity");
    const refusal = this.resetUserDataRefusal(profileId);
    if (refusal) throw new Error(refusal);
    const dir = this.userDataDir(profileId);
    // A leaked browser would hold its files open; on Windows the delete then fails partway.
    if (existsSync(dir)) await this.reapForeignProfileDirHolders(profileId, dir);
    // Async, as in clearCacheDirs: a synchronous delete of a large profile stalls every proxy relay.
    for (const folder of [dir, ...this.macShaderFolders(profileId)]) await rm(folder, { recursive: true, force: true });
  }

  /** Whether this computer already deleted the profile's browser data for the New identity with this token. */
  newIdentityApplied(profileId: string, token: string): boolean {
    const base = this.containedUserDataDir(profileId, "newIdentityApplied");
    if (!base) return false;
    try {
      return readFileSync(join(base, NEW_IDENTITY_MARKER), "utf8") === token;
    } catch (error) {
      // Only a missing marker means "not applied". Any other read error fails the open instead of deleting data.
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return false;
      throw error;
    }
  }

  /** Note, right after resetUserData, that this computer applied the New identity with this token. */
  recordNewIdentity(profileId: string, token: string): void {
    const base = this.containedUserDataDir(profileId, "recordNewIdentity");
    if (!base) throw new Error(`refusing unsafe profile id ${JSON.stringify(profileId)}`);
    const marker = join(base, NEW_IDENTITY_MARKER);
    const temporary = `${marker}.${process.pid}.${randomUUID()}.tmp`;
    try {
      mkdirSync(base, { recursive: true });
      writeFileSync(temporary, token, { flag: "wx" });
      renameSync(temporary, marker);
    } catch (error) {
      try { rmSync(temporary, { force: true }); } catch {}
      throw error;
    }
  }

  /** Why resetUserData refuses this profile whether it is open or not; callers check it before they close it. */
  resetUserDataRefusal(profileId: string): string | undefined {
    // Windows and macOS folders ignore letter case: "Ab1" and "ab1" are one folder, and the other may be open.
    if (this.store.hasCaseVariant(profileId)) return "another profile's id differs from this one only in letter case; they share one folder";
    if (!this.containedUserDataDir(profileId, "resetUserData")) return `refusing unsafe profile id ${JSON.stringify(profileId)}`;
    return undefined;
  }

  async reconcileOrphan(
    profileId: string,
    expected: { debugPort: number; startedAt: number },
  ): Promise<"alive" | "dead" | "generation_changed"> {
    const launch = this.store.getLaunch(profileId);
    if (!launch) return "dead";
    if (launch.debugPort !== expected.debugPort || launch.startedAt !== expected.startedAt) {
      return "generation_changed";
    }
    const trackedProc = this.procs.get(profileId);
    const { liveness, exactVerified } = await this.inspectForReconcile(launch, trackedProc);
    const current = this.store.getLaunch(profileId);
    if (!current) return "dead";
    if (current.debugPort !== expected.debugPort || current.startedAt !== expected.startedAt) {
      return "generation_changed";
    }

    if (!trackedProc) {
      if (liveness.process === "alive" && exactVerified) {
        this.verifiedExternal.set(profileId, {
          pid: liveness.pid,
          debugPort: launch.debugPort,
          ws: liveness.cdpWs ?? current.ws,
          verifiedAt: Date.now(),
        });
      } else if (liveness.process !== "alive") {
        this.verifiedExternal.delete(profileId);
      }
    }
    if (liveness.process !== "dead") {
      this.liveReserved.add(launch.debugPort);
      if (liveness.cdpAlive && liveness.process === "alive" && liveness.cdpWs && liveness.cdpWs !== current.ws) {
        this.store.recordLaunch({ ...current, ws: liveness.cdpWs });
      }
      return "alive";
    }
    if (this.comingUp(launch)) return "alive";
    if (!await this.confirmPersistedLaunchStopped(profileId, current)) {
      this.liveReserved.add(launch.debugPort);
      return "alive";
    }
    if (this.forgetLaunch(profileId, current)) return "dead";
    const latest = this.store.getLaunch(profileId);
    return latest && (latest.debugPort !== expected.debugPort || latest.startedAt !== expected.startedAt)
      ? "generation_changed"
      : "alive";
  }

  /**
   * Reconcile the launches table with reality: clear a recorded launch only when
   * neither its CDP endpoint nor its recorded process is alive. A slow CDP probe
   * alone is not process-death evidence. Runs on startup and on every dashboard
   * poll, so failing to release the reservation here would leak a port from the range on each
   * external (automation debug-port) teardown until restart.
   *
   * We deliberately do NOT kill by the stored PID here. Once both CDP and the
   * process-liveness check say it is gone, the OS may recycle that PID for an
   * unrelated process — a blind SIGKILL would take down an innocent victim.
   * (start() owns the live-after-restart case: it probes the recorded endpoint
   * and reuses it rather than double-launching.)
   */
  async reconcileOrphans(): Promise<{ cleared: number }> {
    let cleared = 0;
    // Probe profiles in parallel so every exact identity filter shares one
    // in-flight CIM/proc snapshot during a startup or dashboard sweep.
    const inspected = await Promise.all(this.store.listLaunches().map(async (launch) => {
      const trackedProc = this.procs.get(launch.profileId);
      const { liveness, exactVerified } = await this.inspectForReconcile(launch, trackedProc);
      return { launch, trackedProc, liveness, exactVerified };
    }));
    for (const { launch, trackedProc, liveness, exactVerified } of inspected) {
      const currentLaunch = this.store.getLaunch(launch.profileId);
      if (!currentLaunch
        || currentLaunch.debugPort !== launch.debugPort
        || currentLaunch.startedAt !== launch.startedAt
        || currentLaunch.ws !== launch.ws) {
        continue; // stop/restart won while the parallel probe was in flight
      }
      if (!trackedProc) {
        if (liveness.process === "alive" && exactVerified) {
          this.verifiedExternal.set(launch.profileId, {
            pid: liveness.pid,
            debugPort: launch.debugPort,
            ws: liveness.cdpWs ?? launch.ws,
            verifiedAt: Date.now(),
          });
        } else if (liveness.process !== "alive") {
          this.verifiedExternal.delete(launch.profileId);
        }
      }
      // CDP reachability is not process death. On a pressured host the 800ms
      // loopback probe can time out even though Chromium is still alive. Keep
      // that launch visible/stoppable instead of deleting its only ownership
      // record. A current-process Windows session handle with PID 0 receives a
      // bounded recovery grace; unlike the old unconditional branch it cannot
      // reserve a dead launch's port forever.
      if (liveness.process !== "dead") {
        // A browser from a previous manager run is still up; re-reserve its port.
        this.liveReserved.add(launch.debugPort);
        if (liveness.cdpAlive && liveness.process === "alive" && liveness.cdpWs && liveness.cdpWs !== launch.ws) {
          this.store.recordLaunch({ ...currentLaunch, ws: liveness.cdpWs });
        }
        const operationallyVerified = liveness.cdpAlive
          && (!!trackedProc || liveness.process === "alive");
        if (!operationallyVerified) {
          const reason = liveness.process === "recovering"
            ? "PID recovery grace"
            : liveness.process === "unknown"
              ? "ownership scan inconclusive"
              : `owned pid=${liveness.pid}`;
          this.log(`reconcileOrphans quarantined unverified launch for ${launch.profileId} (${reason}, port=${launch.debugPort})`);
        }
        continue;
      }
      if (this.comingUp(launch)) continue;
      if (!await this.confirmPersistedLaunchStopped(launch.profileId, currentLaunch)) {
        this.liveReserved.add(launch.debugPort);
        this.log(`reconcileOrphans retained ${launch.profileId}: exact Linux tree disappearance was not proven`);
        continue;
      }
      const start = this.startOf(launch);
      if (this.forgetLaunch(launch.profileId, currentLaunch)) {
        // The user closed the browser before its start finished: end that start too.
        start?.cancel();
        cleared++;
        await this.cacheClears.get(launch.profileId);
      }
    }
    if (cleared > 0) this.log(`reconcileOrphans cleared ${cleared} dead launch record(s)`);
    return { cleared };
  }

  private async waitForCdp(port: number, proc?: SpawnedProcess, cancel?: OpenCancel): Promise<string> {
    const deadline = Date.now() + this.cdpReadyTimeoutMs;
    const url = `http://127.0.0.1:${port}/json/version`;
    // Latch a PROVEN spawn failure (see SpawnedProcess.spawnFailed). Held in an object
    // so the closure's write is visible to the loop below without narrowing games.
    const spawn: { failure: string | null; exitCode?: number } = { failure: null };
    void proc?.ended?.then((code) => { spawn.exitCode = code; }, () => {});
    void proc?.spawnFailed?.then(
      (reason) => { if (reason) spawn.failure = reason; },
      () => {},
    );
    while (Date.now() < deadline) {
      try {
        const res = await this.fetchFn(url);
        if (res.ok) {
          const data = await res.json();
          const ws = data?.webSocketDebuggerUrl;
          if (typeof ws === "string" && ws.startsWith("ws")) return ws;
        }
      } catch {
        // Keep polling until the bounded readiness deadline.
      }
      // A cancelled browser gets a short time to answer, so it can close cleanly instead of being killed.
      if (cancel?.overdue.signal.aborted) cancel.check();
      // Checked AFTER the probe so a healthy browser always wins over a stale or
      // pessimistic spawner diagnostic; only an unreachable CDP fails on it. This turns
      // a mute timeout into an immediate safe launch category.
      if (spawn.exitCode !== undefined) {
        this.log(`port ${port}: the browser ended during its start (exit code ${spawn.exitCode})`);
        throw new BrowserLaunchError("process_spawn", "browser_ended");
      }
      if (spawn.failure) {
        throw new BrowserLaunchError("process_spawn");
      }
      await sleep(250);
    }
    throw new BrowserLaunchError("cdp_readiness");
  }
}

/**
 * Raise a browser window via raw CDP over its browser-level websocket. We talk
 * JSON-RPC directly (rather than Playwright) because the raise uses Browser-domain
 * commands: find a page target, get its window, then minimize→normal it.
 */
function raiseWindow(browserWsUrl: string, targetId?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(browserWsUrl);
    let nextId = 1;
    const pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>();
    const send = (method: string, params?: unknown) =>
      new Promise<any>((res, rej) => {
        const id = nextId++;
        pending.set(id, { res, rej });
        ws.send(JSON.stringify({ id, method, params: params ?? {} }));
      });
    const done = (err?: Error) => {
      clearTimeout(timer);
      try { ws.close(); } catch {}
      if (err) reject(err); else resolve();
    };
    const timer = setTimeout(() => done(new Error("bringToFront: CDP timed out")), 5000);
    ws.onerror = () => done(new Error("bringToFront: websocket error"));
    ws.onmessage = (ev) => {
      let msg: any;
      try { msg = JSON.parse(typeof ev.data === "string" ? ev.data : ""); } catch { return; }
      if (msg && msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id)!;
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || "CDP error")); else res(msg.result);
      }
    };
    ws.onopen = async () => {
      try {
        const { targetInfos } = await send("Target.getTargets");
        const page = targetId
          ? targetInfos.find((t: { type: string; targetId: string }) => t.type === "page" && t.targetId === targetId)
          : targetInfos.find((t: { type: string }) => t.type === "page") ?? targetInfos[0];
        if (!page) throw new Error("no window to raise");
        const win = await send("Browser.getWindowForTarget", { targetId: page.targetId });
        const windowId = win?.windowId;
        if (windowId == null) throw new Error("no window to raise");
        // Restore first if it was minimized.
        if (win?.bounds?.windowState && win.bounds.windowState !== "normal" && (!targetId || win.bounds.windowState === "minimized")) {
          await send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
        }
        if (process.platform === "linux") {
          // WSLg/Linux: windowState (minimize/restore) is a no-op, so it can't raise. But GEOMETRY
          // changes ARE honored — a brief height wiggle forces the compositor to re-present and
          // foreground the window. Touch ONLY width/height (never left/top) so it doesn't drift.
          const b = (await send("Browser.getWindowForTarget", { targetId: page.targetId }))?.bounds;
          if (b && typeof b.width === "number" && typeof b.height === "number") {
            const shrink = Math.max(240, b.height - 90);
            await send("Browser.setWindowBounds", { windowId, bounds: { width: b.width, height: shrink } });
            await sleep(200);
            await send("Browser.setWindowBounds", { windowId, bounds: { width: b.width, height: b.height } });
          }
        } else if (!targetId || process.platform !== "darwin") {
          // Windows/macOS: a background app can't call SetForegroundWindow at will, but RESTORING a
          // window FROM minimized is the OS-sanctioned exception that brings it to the front + focuses
          // it. A quick minimize→normal cycle is the reliable raise on the operator's Windows desktop.
          await send("Browser.setWindowBounds", { windowId, bounds: { windowState: "minimized" } });
          await sleep(120);
          await send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
        }
        // Also issue the platform activate, in case the WM honors it alongside.
        await send("Target.activateTarget", { targetId: page.targetId });
        done();
      } catch (e) {
        done(e instanceof Error ? e : new Error(String(e)));
      }
    };
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

const IS_WINDOWS = process.platform === "win32";

/** Signal-0 process liveness without sending a terminating signal. */
function isPidAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM still proves the process exists; we merely lack permission to
    // signal it. Every other failure (notably ESRCH) means it is gone.
    return (err as { code?: string })?.code === "EPERM";
  }
}

function normalizedExecutablePath(path: string, windows = IS_WINDOWS): string {
  let normalized = path.trim().replace(/^"|"$/g, "");
  // Linux marks the /proc/<pid>/exe symlink this way when the on-disk binary
  // was atomically replaced. The running process still belongs to the exact
  // launch path and must remain manageable instead of looking foreign/dead.
  if (!windows) normalized = normalized.replace(/ \(deleted\)$/, "");
  try { normalized = realProgramPath(normalized); } catch { normalized = resolve(normalized); }
  return windows ? normalized.replace(/\//g, "\\").toLowerCase() : normalized;
}

function regexpEscape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Match one complete argv item in a Windows command-line string. */
function windowsCommandHasExactArg(commandLine: string, arg: string): boolean {
  return new RegExp(`(?:^|[\\s"])${regexpEscape(arg)}(?=$|[\\s"])`, "i").test(commandLine);
}

/** Parse PPID, process group and start time from Linux /proc/<pid>/stat. */
export function parseLinuxProcStat(raw: string): Pick<HostProcessRecord, "parentPid" | "processGroupId" | "startTime"> | null {
  const close = raw.lastIndexOf(")");
  if (close < 0) return null;
  const fields = raw.slice(close + 1).trim().split(/\s+/);
  const parentPid = Number(fields[1]);
  const processGroupId = Number(fields[2]);
  const startTime = fields[19];
  if (!Number.isInteger(parentPid) || !Number.isInteger(processGroupId) || !/^\d+$/.test(startTime ?? "")) return null;
  return { parentPid, processGroupId, startTime };
}

/** Exact root-anchored Linux ancestry, deepest children first and root last. */
export function collectLinuxProcessTree(
  rootPid: number,
  snapshot: HostProcessSnapshot,
): Array<{ pid: number; startTime: string; depth: number }> | null {
  if (snapshot.incomplete) return null;
  const byPid = new Map<number, HostProcessRecord>();
  for (const record of snapshot.records) {
    if (byPid.has(record.pid)) return null;
    byPid.set(record.pid, record);
  }
  const root = byPid.get(rootPid);
  if (!root?.startTime || root.parentPid === undefined) return null;
  const members = new Map<number, { pid: number; startTime: string; depth: number }>();
  members.set(rootPid, { pid: rootPid, startTime: root.startTime, depth: 0 });
  let changed = true;
  while (changed) {
    changed = false;
    for (const record of snapshot.records) {
      if (members.has(record.pid) || !record.startTime || record.parentPid === undefined) continue;
      const parent = members.get(record.parentPid);
      if (!parent) continue;
      members.set(record.pid, { pid: record.pid, startTime: record.startTime, depth: parent.depth + 1 });
      changed = true;
    }
  }
  return [...members.values()].sort((a, b) => b.depth - a.depth || b.pid - a.pid);
}

function readLinuxProcOwnership(pid: number): Pick<HostProcessRecord, "parentPid" | "processGroupId" | "startTime"> {
  const ownership = parseLinuxProcStat(readFileSync(`/proc/${pid}/stat`, "utf8"));
  if (!ownership) throw new Error(`invalid /proc/${pid}/stat`);
  return ownership;
}

function readLinuxProcessRecord(pid: number): HostProcessRecord | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    return { pid, executablePath: null, ...readLinuxProcOwnership(pid) };
  } catch {
    return null;
  }
}

// 64-bit PROCESSENTRY32W: th32ProcessID at 8, th32ParentProcessID at 32, szExeFile[260] at 44.
const WINDOWS_PROCESS_ENTRY_SIZE = 568;
const WINDOWS_INVALID_HANDLE = 0xFFFF_FFFF_FFFF_FFFFn;
const WINDOWS_PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const WINDOWS_PROCESS_COMMAND_LINE_INFORMATION = 60;
// UNICODE_STRING header plus the longest possible command line (65534 bytes).
const windowsCommandLineBuffer = new Uint8Array(16 + 65_536);
const windowsImagePathBuffer = new Uint16Array(32_768);
const windowsImagePathLength = new Uint32Array(1);
const windowsProcessApi = process.platform === "win32" ? (() => {
  try {
    return {
      kernel32: dlopen("kernel32.dll", {
        CreateToolhelp32Snapshot: { args: ["u32", "u32"], returns: "u64" },
        Process32FirstW: { args: ["u64", "ptr"], returns: "i32" },
        Process32NextW: { args: ["u64", "ptr"], returns: "i32" },
        OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" },
        QueryFullProcessImageNameW: { args: ["u64", "u32", "ptr", "ptr"], returns: "i32" },
        CloseHandle: { args: ["u64"], returns: "i32" },
      }).symbols,
      ntdll: dlopen("ntdll.dll", {
        NtQueryInformationProcess: { args: ["u64", "u32", "ptr", "u32", "ptr"], returns: "i32" },
      }).symbols,
    };
  } catch {
    return null;
  }
})() : null;

/** Read pid, parent pid and image name from one 64-bit PROCESSENTRY32W. */
export function parseWindowsProcessEntry(entry: Uint8Array): { pid: number; parentPid: number; processName: string } {
  const view = new DataView(entry.buffer, entry.byteOffset, entry.byteLength);
  const name = Buffer.from(entry.buffer, entry.byteOffset + 44, 520).toString("utf16le");
  const end = name.indexOf("\0");
  return {
    pid: view.getUint32(8, true),
    parentPid: view.getUint32(32, true),
    processName: end < 0 ? name : name.slice(0, end),
  };
}

/**
 * Decode the UNICODE_STRING that ProcessCommandLineInformation writes at the
 * start of `buffer`. Like WMI, stop at the first NUL that some processes write.
 */
export function decodeWindowsCommandLine(buffer: Uint8Array, bufferAddress: number): string | null {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const length = view.getUint16(0, true);
  if (length === 0) return "";
  const offset = Number(view.getBigUint64(8, true)) - bufferAddress;
  if (!Number.isSafeInteger(offset) || offset < 16 || offset + length > buffer.byteLength) return null;
  const text = Buffer.from(buffer.buffer, buffer.byteOffset + offset, length).toString("utf16le");
  const end = text.indexOf("\0");
  return end < 0 ? text : text.slice(0, end);
}

/**
 * Native Windows process snapshot with the WMI scan's fields. A process that
 * cannot be opened keeps a null path and an empty command line, as in WMI.
 * Throws only when the snapshot itself fails. No IPC, so it cannot hang like WMI.
 */
export function readWindowsProcessSnapshotNative(): HostProcessSnapshot {
  if (!windowsProcessApi) throw new Error("Windows process API is unavailable");
  const { kernel32, ntdll } = windowsProcessApi;
  const snapshot = kernel32.CreateToolhelp32Snapshot(0x2, 0) as bigint; // TH32CS_SNAPPROCESS
  if (snapshot === 0n || snapshot === WINDOWS_INVALID_HANDLE) throw new Error("CreateToolhelp32Snapshot failed");
  const entry = new Uint8Array(WINDOWS_PROCESS_ENTRY_SIZE);
  new DataView(entry.buffer).setUint32(0, WINDOWS_PROCESS_ENTRY_SIZE, true);
  const records: HostProcessRecord[] = [];
  try {
    for (let more = kernel32.Process32FirstW(snapshot, entry); more; more = kernel32.Process32NextW(snapshot, entry)) {
      const { pid, parentPid, processName } = parseWindowsProcessEntry(entry);
      if (pid <= 0) continue;
      let executablePath: string | null = null;
      let commandLine = "";
      const handle = kernel32.OpenProcess(WINDOWS_PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) as bigint;
      if (handle !== 0n) {
        try {
          windowsImagePathLength[0] = windowsImagePathBuffer.length;
          if (kernel32.QueryFullProcessImageNameW(handle, 0, windowsImagePathBuffer, windowsImagePathLength)) {
            executablePath = Buffer.from(windowsImagePathBuffer.buffer, 0, windowsImagePathLength[0]! * 2).toString("utf16le") || null;
          }
          const status = ntdll.NtQueryInformationProcess(
            handle, WINDOWS_PROCESS_COMMAND_LINE_INFORMATION,
            windowsCommandLineBuffer, windowsCommandLineBuffer.byteLength, null,
          );
          if (status === 0) commandLine = decodeWindowsCommandLine(windowsCommandLineBuffer, ptr(windowsCommandLineBuffer)) ?? "";
        } finally {
          kernel32.CloseHandle(handle);
        }
      }
      records.push({ pid, parentPid, processName: processName || undefined, executablePath, commandLine });
    }
  } finally {
    kernel32.CloseHandle(snapshot);
  }
  if (records.length === 0) throw new Error("Windows process snapshot was empty");
  return { records, incomplete: false };
}

/** WMI fallback for the native scan, bounded by WINDOWS_PROCESS_SCAN_TIMEOUT_MS. */
export async function readWindowsProcessSnapshotWmi(): Promise<HostProcessSnapshot | null> {
  try {
    const script = [
      "Get-CimInstance -Query 'SELECT ProcessId, Name, ExecutablePath, CommandLine FROM Win32_Process' -OperationTimeoutSec 50 -ErrorAction Stop",
      "ConvertTo-Json -Compress",
    ].join(" | ");
    // The full path also works when PATH has no PowerShell folder.
    const powershell = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const child = Bun.spawn(
      [powershell, "-NoProfile", "-NonInteractive", "-Command", script],
      { stdout: "pipe", stderr: "ignore" },
    );
    const result = await readSnapshotChildBounded(
      child as unknown as { stdout: ReadableStream<Uint8Array>; exited: Promise<number>; kill(): unknown },
      WINDOWS_PROCESS_SCAN_TIMEOUT_MS,
    );
    if (!result || result.exitCode !== 0) {
      // A failed scan stops every saved profile with browser_launch/profile_directory. The log shows why.
      console.log(`[aliasmode] Windows process scan failed: ${result ? `exit code ${result.exitCode}` : "timed out"}`);
      return null;
    }
    const parsed = result.raw.trim() ? JSON.parse(result.raw) : [];
    const rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    const records: HostProcessRecord[] = [];
    for (const row of rows) {
      const pid = Number(row.ProcessId);
      if (!Number.isFinite(pid) || pid <= 0) continue;
      records.push({
        pid,
        processName: typeof row?.Name === "string" && row.Name ? row.Name : undefined,
        executablePath: typeof row?.ExecutablePath === "string" && row.ExecutablePath ? row.ExecutablePath : null,
        commandLine: typeof row?.CommandLine === "string" ? row.CommandLine : "",
      });
    }
    return { records, incomplete: false };
  } catch (error) {
    console.log(`[aliasmode] Windows process scan failed: ${(error as { code?: string })?.code ?? String(error)}`);
    return null;
  }
}

export async function readHostProcessSnapshot(): Promise<HostProcessSnapshot | null> {
  if (IS_WINDOWS) {
    try {
      return readWindowsProcessSnapshotNative();
    } catch (error) {
      console.log(`[aliasmode] Windows native process scan failed (${String(error)}); using WMI`);
    }
    return await readWindowsProcessSnapshotWmi();
  }

  if (process.platform === "linux") {
    try {
      const records: HostProcessRecord[] = [];
      let scanIncomplete = false;
      for (const entry of readdirSync("/proc")) {
        if (!/^\d+$/.test(entry)) continue;
        const pid = Number(entry);
        let before: Pick<HostProcessRecord, "parentPid" | "processGroupId" | "startTime">;
        try {
          before = readLinuxProcOwnership(pid);
        } catch (err) {
          if ((err as { code?: string })?.code !== "ENOENT") scanIncomplete = true;
          continue;
        }
        let argv: string[];
        try {
          argv = readFileSync(`/proc/${entry}/cmdline`)
            .toString("utf8")
            .split("\0")
            .filter(Boolean);
        } catch (err) {
          if ((err as { code?: string })?.code !== "ENOENT") scanIncomplete = true;
          continue;
        }
        let executablePath: string | null = null;
        try {
          executablePath = readlinkSync(`/proc/${entry}/exe`);
        } catch {
          // Keep the record with a null executable. It is ambiguous only if its
          // exact launch args match the identity being filtered; an unrelated
          // protected process must not poison every Linux empty result.
        }
        let after: Pick<HostProcessRecord, "parentPid" | "processGroupId" | "startTime">;
        try {
          after = readLinuxProcOwnership(pid);
        } catch (err) {
          if ((err as { code?: string })?.code !== "ENOENT") scanIncomplete = true;
          continue;
        }
        if (before.startTime !== after.startTime) {
          scanIncomplete = true;
          continue;
        }
        const flattenedCommandLine = argv.length === 1 && /\s--/.test(argv[0]!);
        records.push({
          pid,
          executablePath,
          ...(flattenedCommandLine ? { commandLine: argv[0] } : { argv }),
          ...after,
        });
      }
      return { records, incomplete: scanIncomplete };
    } catch {
      return null;
    }
  }

  if (process.platform === "darwin") {
    // macOS has no /proc and no dependency-free way to read a tokenized argv, so
    // read the flattened command line from `ps` and match args as exact
    // whitespace-delimited tokens (windowsCommandHasExactArg tolerates spaces in
    // a value and rejects prefix collisions like port 9333 vs 93330). The
    // executable is argv[0]; if that path itself contains spaces it degrades to
    // "ambiguous" (preserve the lock) rather than a false confirmed-absence.
    try {
      const child = Bun.spawn(["ps", "-axww", "-o", "pid=", "-o", "args="], { stdout: "pipe", stderr: "ignore" });
      const result = await readSnapshotChildBounded(
        child as unknown as { stdout: ReadableStream<Uint8Array>; exited: Promise<number>; kill(): unknown },
        DARWIN_PROCESS_SCAN_TIMEOUT_MS,
      );
      if (!result || result.exitCode !== 0) return null;
      return parseDarwinPsSnapshot(result.raw);
    } catch {
      return null;
    }
  }

  // No equally exact, dependency-free command-line scanner is available here.
  return null;
}

async function readWindowsProcessImageNames(): Promise<Set<string> | null> {
  if (!IS_WINDOWS) return null;
  try {
    const child = Bun.spawn(
      [windowsSystemTool("tasklist.exe"), "/FO", "CSV", "/NH"],
      { stdout: "pipe", stderr: "ignore" },
    );
    const result = await readSnapshotChildBounded(
      child as unknown as { stdout: ReadableStream<Uint8Array>; exited: Promise<number>; kill(): unknown },
      WINDOWS_TASKLIST_TIMEOUT_MS,
    );
    if (!result || result.exitCode !== 0) return null;
    return parseTasklistImageNames(result.raw);
  } catch {
    return null;
  }
}

interface DarwinFirefoxKernelRecord {
  executablePath: string;
  argv: string[];
}

type DarwinFirefoxKernelQuery = (pid: number) => DarwinFirefoxKernelRecord | null;

const DARWIN_PROC_PIDPATH_SIZE = 4096;
const DARWIN_PROCARGS2_NAME = new TextEncoder().encode("kern.procargs2\0");
const DARWIN_TEXT_DECODER = new TextDecoder();
const darwinLibproc = process.platform === "darwin" ? (() => {
  try {
    return dlopen("/usr/lib/libproc.dylib", {
      proc_pidpath: { args: ["i32", "ptr", "u32"], returns: "i32" },
    });
  } catch {
    return null;
  }
})() : null;
const darwinLibSystem = process.platform === "darwin" ? (() => {
  try {
    return dlopen("/usr/lib/libSystem.B.dylib", {
      sysctlnametomib: { args: ["ptr", "ptr", "ptr"], returns: "i32" },
      sysctl: { args: ["ptr", "u32", "ptr", "ptr", "ptr", "u64"], returns: "i32" },
    });
  } catch {
    return null;
  }
})() : null;

/** Read only argc argv entries; KERN_PROCARGS2 appends environment data after them. */
export function parseDarwinKernelArgv(bytes: Uint8Array): string[] | null {
  if (bytes.byteLength < 5) return null;
  const argc = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getInt32(0, true);
  if (!Number.isSafeInteger(argc) || argc < 1 || argc > bytes.byteLength - 4) return null;
  let cursor = 4;
  while (cursor < bytes.byteLength && bytes[cursor] !== 0) cursor++;
  if (cursor >= bytes.byteLength) return null;
  while (cursor < bytes.byteLength && bytes[cursor] === 0) cursor++;
  const argv: string[] = [];
  for (let index = 0; index < argc; index++) {
    const start = cursor;
    while (cursor < bytes.byteLength && bytes[cursor] !== 0) cursor++;
    if (start === cursor || cursor >= bytes.byteLength) return null;
    argv.push(DARWIN_TEXT_DECODER.decode(bytes.subarray(start, cursor)));
    cursor++;
  }
  return argv;
}

function readDarwinKernelArgv(pid: number): string[] | null {
  if (!darwinLibSystem || !Number.isSafeInteger(pid) || pid <= 0) return null;
  try {
    const mib = new Int32Array(3);
    const mibLength = new BigUint64Array([BigInt(mib.length - 1)]);
    if (darwinLibSystem.symbols.sysctlnametomib(DARWIN_PROCARGS2_NAME, mib, mibLength) !== 0
      || mibLength[0] !== 2n) return null;
    mib[2] = pid;
    const requiredLength = new BigUint64Array(1);
    if (darwinLibSystem.symbols.sysctl(mib, 3, null, requiredLength, null, 0n) !== 0) return null;
    const required = requiredLength[0] ?? 0n;
    if (required < 5n || required > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    const bytes = new Uint8Array(Number(required));
    const receivedLength = new BigUint64Array([required]);
    if (darwinLibSystem.symbols.sysctl(mib, 3, bytes, receivedLength, null, 0n) !== 0) return null;
    const received = receivedLength[0] ?? 0n;
    if (received < 5n || received > BigInt(bytes.byteLength)) return null;
    return parseDarwinKernelArgv(bytes.subarray(0, Number(received)));
  } catch {
    return null;
  }
}

export function parseDarwinKernelExecutablePath(path: Uint8Array, length: number): string | null {
  if (!Number.isSafeInteger(length) || length <= 0 || length >= path.byteLength || path[length] !== 0) return null;
  return DARWIN_TEXT_DECODER.decode(path.subarray(0, length));
}

function readDarwinFirefoxKernelRecord(pid: number): DarwinFirefoxKernelRecord | null {
  if (!darwinLibproc || !darwinLibSystem || !Number.isSafeInteger(pid) || pid <= 0) return null;
  try {
    const path = new Uint8Array(DARWIN_PROC_PIDPATH_SIZE);
    const length = darwinLibproc.symbols.proc_pidpath(pid, path, path.byteLength);
    if (!Number.isSafeInteger(length) || length <= 1 || length >= path.byteLength) return null;
    const executablePath = parseDarwinKernelExecutablePath(path, length);
    if (!executablePath) return null;
    const argv = readDarwinKernelArgv(pid);
    if (!argv) return null;
    return { executablePath, argv };
  } catch {
    return null;
  }
}

function isDarwinFirefoxCandidate(commandLine: string): boolean {
  return commandLine.includes("-profile") || commandLine.includes("--aliasmode-firefox-owner=");
}

/** Keep ps as a PID candidate list only; executable and argv come from kernel APIs. */
export function parseDarwinFirefoxPsSnapshot(
  raw: string,
  query: DarwinFirefoxKernelQuery,
): HostProcessSnapshot {
  const records: HostProcessRecord[] = [];
  let incomplete = false;
  for (const line of raw.split("\n")) {
    const match = line.trimStart().match(/^(\d+)\s+(\d+)\s+(.*)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    const parentPid = Number(match[2]);
    const commandLine = match[3] ?? "";
    if (!Number.isSafeInteger(pid) || pid <= 0 || !isDarwinFirefoxCandidate(commandLine)) continue;
    let record: DarwinFirefoxKernelRecord | null = null;
    try { record = query(pid); } catch {}
    if (!record) {
      incomplete = true;
      continue;
    }
    records.push({
      pid,
      ...(Number.isSafeInteger(parentPid) && parentPid >= 0 ? { parentPid } : {}),
      executablePath: record.executablePath,
      argv: record.argv,
    });
  }
  return { records, incomplete };
}

async function readDarwinFirefoxProcessSnapshot(): Promise<HostProcessSnapshot | null> {
  // A process that ends between the list and the kernel query makes one scan incomplete; the next scan is without it.
  for (let attempt = 0; ; attempt++) {
    const snapshot = await scanDarwinFirefoxProcesses();
    if (!snapshot?.incomplete || attempt === 4) return snapshot;
    await Bun.sleep(50);
  }
}

async function scanDarwinFirefoxProcesses(): Promise<HostProcessSnapshot | null> {
  try {
    // Only this user's processes: macOS keeps the arguments of another user's, and one such process made every scan incomplete.
    const child = Bun.spawn(["ps", "-xww", "-o", "pid=", "-o", "ppid=", "-o", "args="], { stdout: "pipe", stderr: "ignore" });
    const result = await readSnapshotChildBounded(
      child as unknown as { stdout: ReadableStream<Uint8Array>; exited: Promise<number>; kill(): unknown },
      DARWIN_PROCESS_SCAN_TIMEOUT_MS,
    );
    if (!result || result.exitCode !== 0) return null;
    return parseDarwinFirefoxPsSnapshot(result.raw, readDarwinFirefoxKernelRecord);
  } catch {
    return null;
  }
}

/** Parse the stable `pid= args=` shape emitted by macOS ps. */
export function parseDarwinPsSnapshot(raw: string): HostProcessSnapshot {
  const records: HostProcessRecord[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trimStart();
    const match = trimmed.match(/^(\d+)\s+(.*)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    if (!Number.isFinite(pid) || pid <= 0) continue;
    const commandLine = match[2] ?? "";
    // This is exact for the common no-space case. matchOwnedBrowserPids also
    // validates commandLine against the full expected executable path, which
    // safely recovers app bundle paths such as `/Applications/Cloak Browser…`.
    const executablePath = commandLine.split(/\s+/, 1)[0] || null;
    records.push({ pid, executablePath, executablePathExact: false, commandLine });
  }
  return { records, incomplete: false };
}

function commandLineStartsWithExecutable(commandLine: string, executablePath: string): boolean {
  const line = commandLine.trimStart();
  return line === executablePath
    || line.startsWith(`${executablePath} `)
    || line === `"${executablePath}"`
    || line.startsWith(`"${executablePath}" `);
}

// One raw CIM or /proc snapshot serves all ownership checks that overlap in
// time (for example a 25-browser teardown wave). The coalescer clears as soon
// as the read settles: an empty result is never reused after a process starts.
const readSharedHostProcessSnapshot = createFailureBackoffReader(
  readHostProcessSnapshot,
  (snapshot) => snapshot === null,
  FAILED_PROCESS_SCAN_BACKOFF_MS,
);
const readSharedWindowsProcessImageNames = createInFlightSnapshotReader(readWindowsProcessImageNames);

/**
 * Find only Chromium processes that carry this launch's full stable identity.
 * A stored PID alone is never sufficient after restart because the OS may have
 * recycled it. null is deliberately distinct from []: scan failure/ambiguity
 * must preserve ownership, while a successful exact scan with no matches can
 * prove a PID-less/dead row stale.
 */
async function findOwnedBrowserPids(identity: BrowserProcessIdentity): Promise<number[] | null> {
  const snapshot = await readSharedHostProcessSnapshot();
  if (!snapshot) {
    if (IS_WINDOWS) {
      const names = await readSharedWindowsProcessImageNames();
      if (names) {
        const candidates = new Set([
          "chrome.exe",
          "sunbrowser.exe",
          basename(identity.binaryPath).toLowerCase(),
        ]);
        if (![...candidates].some((name) => names.has(name))) return [];
      }
    }
    return null;
  }

  return matchOwnedBrowserPids(identity, snapshot);
}

/** Pure exact-identity classifier, exported for deterministic lifecycle tests. */
export function matchOwnedBrowserPids(
  identity: BrowserProcessIdentity,
  snapshot: HostProcessSnapshot,
): number[] | null {

  const portArg = `--remote-debugging-port=${identity.debugPort}`;
  const dataArg = `--user-data-dir=${identity.userDataDir}`;
  const expectedBinary = normalizedExecutablePath(identity.binaryPath);
  const matches: number[] = [];
  let ambiguousIdentity = snapshot.incomplete;

  for (const record of snapshot.records) {
    const hasIdentityArgs = record.argv
      ? record.argv.includes(portArg) && record.argv.includes(dataArg)
      : windowsCommandHasExactArg(record.commandLine ?? "", portArg)
        && windowsCommandHasExactArg(record.commandLine ?? "", dataArg);
    if (!hasIdentityArgs) continue;
    const flattenedExecutableMatches = record.executablePathExact === false
      && !record.argv
      && !!record.commandLine
      && commandLineStartsWithExecutable(record.commandLine, identity.binaryPath);
    if (!record.executablePath && !flattenedExecutableMatches) {
      ambiguousIdentity = true;
      continue;
    }
    if (flattenedExecutableMatches
      || (record.executablePath && normalizedExecutablePath(record.executablePath) === expectedBinary)) {
      matches.push(record.pid);
    }
    else {
      // Exact port+UDD args owned by a different/unreadable executable still
      // occupy this browser generation's resources. Treat that as quarantine,
      // never authoritative absence that permits a duplicate launch.
      ambiguousIdentity = true;
    }
  }

  return ambiguousIdentity && matches.length === 0 ? null : matches;
}

/**
 * Every process holding this exact persistent user-data dir, on ANY debug port —
 * the leaked-browser question findOwnedBrowserPids structurally cannot answer,
 * because it matches the recorded debug port too. See reapForeignProfileDirHolders.
 */
async function findProfileDirHolderPids(userDataDir: string): Promise<number[] | null> {
  const snapshot = await readSharedHostProcessSnapshot();
  if (!snapshot) return null;
  return matchProfileDirHolderPids(userDataDir, snapshot);
}

/** Pure dir-holder classifier, exported for deterministic lifecycle tests. */
export function matchProfileDirHolderPids(
  userDataDir: string,
  snapshot: HostProcessSnapshot,
): number[] | null {
  const dataArg = `--user-data-dir=${userDataDir}`;
  const holders: number[] = [];
  for (const record of snapshot.records) {
    // Exact-arg matching, never substring: `--user-data-dir=<dir>2` and
    // `<dir>\..\other` are DIFFERENT profiles and must never be reaped here.
    const holdsDir = record.argv
      ? record.argv.includes(dataArg)
      : windowsCommandHasExactArg(record.commandLine ?? "", dataArg);
    if (holdsDir) holders.push(record.pid);
  }
  // An incomplete scan that found nothing is inconclusive, not an authoritative "none".
  return snapshot.incomplete && holders.length === 0 ? null : holders;
}

/** Cross-platform best-effort kill by pid. Used for cross-process orphans. */
async function killByPid(pid: number): Promise<void> {
  if (!Number.isFinite(pid) || pid <= 0) return;
  if (IS_WINDOWS) {
    try {
      const proc = Bun.spawn(["taskkill", "/F", "/T", "/PID", String(pid)], { stdout: "ignore", stderr: "ignore" });
      // Await completion: if stop() resolves before the browser is actually
      // gone, a fast re-start() on the same user-data dir hits SingletonLock.
      await proc.exited;
    } catch {}
    return;
  }
  await signalUnixTarget(pid);
}

async function signalUnixTarget(target: number): Promise<void> {
  try {
    process.kill(target, "SIGKILL");
  } catch (err) {
    if ((err as { code?: string })?.code !== "ESRCH") throw err;
  }
}

/**
 * Graceful browser shutdown over CDP: connect to the browser-level ws endpoint,
 * send Browser.close (which makes Chromium flush its cookie/session store to disk
 * and tear down its own process tree), then poll the debug port until it stops
 * answering. That proves only that CDP dropped its listener; stop() follows it
 * with an exact OS process scan because a wedged Chromium can survive without
 * the port. Returns false if the listener did not close within `timeoutMs`.
 * Waiting first avoids force-killing while Chromium is flushing. Uses the CDP
 * command (not an OS signal or window close) because a page beforeunload handler
 * can block a window close, but Browser.close cannot.
 */
async function defaultBrowserClose(ws: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  const port = Number(ws.match(/^wss?:\/\/[^/]*:(\d+)\//)?.[1]);
  if (!Number.isFinite(port)) return false;

  // Send Browser.close (best-effort; the port poll below is the source of truth).
  await new Promise<void>((resolve) => {
    let sock: WebSocket | undefined;
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(t);
      try { sock?.close(); } catch {}
      resolve();
    };
    const t = setTimeout(done, Math.min(2000, timeoutMs));
    try { sock = new WebSocket(ws); } catch { return done(); }
    sock.addEventListener("open", () => {
      try { sock!.send(JSON.stringify({ id: 1, method: "Browser.close" })); } catch {}
    });
    sock.addEventListener("message", done); // command acknowledged
    sock.addEventListener("close", done);
    sock.addEventListener("error", done);
  });

  // Poll the debug endpoint until it's dead = process exited, cookies committed.
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) });
      await res.text().catch(() => {});
    } catch (err) {
      // An AbortSignal timeout means only that an overloaded debug endpoint did
      // not answer within 800ms. Keep polling until the graceful-close budget is
      // exhausted, then return false so stop() performs its authoritative tree
      // kill. Connection-refused/reset failures do prove the listener is gone.
      const name = (err as { name?: string })?.name;
      if (name === "TimeoutError" || name === "AbortError") {
        await sleep(150);
        continue;
      }
      return true;
    }
    await sleep(150);
  }
  return false;
}

function defaultBinaryPath(): string {
  const configured = process.env.CLOAKBROWSER_BINARY_PATH ?? "";
  if (configured) return configured;
  const bundled = join(process.cwd(), "cloakbrowser", "chrome.exe");
  return IS_WINDOWS && existsSync(bundled) ? bundled : "";
}

export function shouldLaunchViaWindowsSession(
  env: Record<string, string | undefined> = process.env,
  platform = process.platform,
): boolean {
  if (platform !== "win32") return false;
  const modern = (env.ALIASMODE_SESSION_LAUNCH ?? "").trim().toLowerCase();
  const legacy = (env.ALIASMODE_LAUNCH_IN_SESSION ?? "").trim().toLowerCase();
  if ([modern, legacy].some((v) => ["0", "false", "no", "off"].includes(v))) return false;
  if ([modern, legacy].some((v) => ["1", "true", "yes", "on"].includes(v))) return true;
  return (env.SESSIONNAME ?? "").trim().toLowerCase() === "services";
}

/**
 * Quote a single argument for a Windows command line the way CreateProcess's
 * argv parser expects (the same rules CommandLineToArgvW uses): backslashes
 * are literal UNLESS they immediately precede a quote, in which case each one
 * must be doubled (plus one more to escape the quote itself). A naive
 * `s.replace(/"/g, '\\"')` gets this wrong for any argument that ends in a
 * backslash or mixes backslashes with quotes — the stray backslash escapes
 * the closing quote instead of ending the argument, corrupting the next
 * argument's boundary.
 */
export function quoteWindowsCommandArg(arg: string): string {
  if (arg === "") return '""';
  if (!/[ \t\n\v"]/.test(arg)) return arg;
  let out = '"';
  let slashes = 0;
  for (const ch of arg) {
    if (ch === "\\") {
      slashes++;
    } else if (ch === '"') {
      out += "\\".repeat(slashes * 2 + 1) + ch;
      slashes = 0;
    } else {
      out += "\\".repeat(slashes) + ch;
      slashes = 0;
    }
  }
  out += "\\".repeat(slashes * 2) + '"';
  return out;
}

async function killProcessGroup(processGroupId: number): Promise<void> {
  if (!Number.isInteger(processGroupId) || processGroupId <= 0) return;
  await signalUnixTarget(-processGroupId);
}

export const defaultSpawn: SpawnFn = (binary, args, env) => {
  const detached = process.platform === "linux";
  const proc = Bun.spawn([binary, ...args], { stdout: "ignore", stderr: "ignore", detached, ...(env ? { env: { ...process.env, ...env } } : {}) });
  const root = detached ? readLinuxProcessRecord(proc.pid) : null;
  const ownsGroup = root?.processGroupId === proc.pid;
  return {
    pid: proc.pid,
    kill: () => proc.kill(),
    // A browser that ends right after its start (security software, a missing library) never answers.
    // Chrome can end its first process and go on in a second one, so that one gets time to answer.
    ended: proc.exited.then((code) => new Promise<number>((resolve) => {
      setTimeout(() => resolve(code), code === 0 ? HANDED_OVER_START_GRACE_MS : EXITED_START_GRACE_MS).unref?.();
    })),
    ...(ownsGroup ? { processGroupId: proc.pid, rootStartTime: root.startTime } : {}),
  };
};

// Path to the PowerShell session-launch helper (repo-relative to this module).
const SESSION_HELPER = join(import.meta.dir, "packaging", "launch-in-session.ps1");

/**
 * Windows-only spawn that launches the browser ON THE INTERACTIVE USER'S DESKTOP,
 * so windows are VISIBLE even when aliasmode runs as a service (Session 0). A service
 * can't show windows itself, so it delegates to a per-launch interactive scheduled
 * task via launch-in-session.ps1, which returns the browser's real PID (found by its
 * --remote-debugging-port) for clean teardown. Enabled automatically for NSSM/service
 * sessions, or explicitly with ALIASMODE_SESSION_LAUNCH=1.
 */
function sessionLaunchSpawn(
  binary: string,
  args: string[],
  log: (msg: string) => void = () => {},
): SpawnedProcess {
  const cmdline = [binary, ...args].map(quoteWindowsCommandArg).join(" ");
  const portArg = args.find((a) => a.startsWith("--remote-debugging-port="));
  const port = portArg ? portArg.slice("--remote-debugging-port=".length) : "0";
  let reportSpawnResult: (reason: string | null) => void = () => {};
  const spawnFailed = new Promise<string | null>((resolve) => { reportSpawnResult = resolve; });
  // NON-BLOCKING: fire the helper async and fill in the PID later. Using Bun.spawnSync here
  // blocked aliasmode's event loop for the whole launch (~seconds each), so dozens of concurrent
  // /browser/start calls serialized and timed out at 120s. proc.pid is read later at stop() time.
  const proc: SpawnedProcess = {
    pid: 0,
    kill: () => { if (proc.pid > 0) { try { Bun.spawnSync(["taskkill", "/F", "/T", "/PID", String(proc.pid)]); } catch {} } },
    spawnFailed,
  };
  try {
    const child = Bun.spawn(
      ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", SESSION_HELPER, "-CommandLine", cmdline, "-Port", port],
      { stdout: "pipe", stderr: "pipe" },
    );
    // Read the recovered browser PID off the helper's stdout without blocking
    // the loop, but do not retain a hung PowerShell/stdout promise forever.
    // After the bound, exact process scanning in Launcher recovers the PID (or
    // reports unknown) without treating PID 0 as proof of life.
    //
    // stderr and the EXIT CODE are load-bearing, not noise: the helper reports the
    // resolved interactive user, the scheduled task's state/lastResult, and exits 2 when
    // nobody is logged in at all ("No interactive user found"). Discarding them (stderr
    // was "ignore", the exit code was never read) made every spawn-side outage
    // indistinguishable from a slow browser — a silent 60s CDP timeout per launch, on
    // every profile, with nothing in the log to say why.
    (async () => {
      try {
        const result = await Promise.race([
          Promise.all([
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
            child.exited,
          ]).then(([out, err, exitCode]) => ({ out, err, exitCode })),
          sleep(SESSION_PID_RECOVERY_TIMEOUT_MS).then(() => null),
        ]);
        if (!result) {
          try { child.kill(); } catch {}
          // A hung helper is not proof the browser failed; the CDP poll decides.
          reportSpawnResult(null);
          return;
        }
        const { out, err, exitCode } = result;
        for (const line of err.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
          log(`session-launch: ${line}`);
        }
        const found = parseInt(out.trim().split(/\s+/).filter(Boolean).pop() || "0", 10);
        if (found > 0) proc.pid = found;
        if (exitCode !== 0) {
          const detail = err.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() ?? "";
          reportSpawnResult(
            `interactive session launch helper exited ${exitCode}${detail ? `: ${detail}` : ""}`,
          );
          return;
        }
        // Exit 0 with no PID is not proof of failure — the helper's own scan can lag
        // behind a browser that is still coming up. Let the CDP poll be the judge.
        reportSpawnResult(null);
      } catch { /* pid stays 0; graceful CDP close still tears the browser down */
        reportSpawnResult(null);
      }
    })();
  } catch (err) {
    // Could not even run PowerShell/the helper: the browser provably never started.
    const detail = err instanceof Error ? err.message : String(err);
    log(`session-launch: could not run ${SESSION_HELPER}: ${detail}`);
    reportSpawnResult(`could not run the interactive session launch helper: ${detail}`);
  }
  return proc;
}

/** True when browsers should be launched onto the interactive desktop (service + opt-in). */
const SESSION_LAUNCH = shouldLaunchViaWindowsSession();

/** aliasmode's own HTTP port, so the profile card can be served/opened over loopback. */
const ALIASMODE_PORT = process.env.ALIASMODE_PORT ? Number(process.env.ALIASMODE_PORT) : 50400;
function profileCardUrl(profileId: string): string {
  return `http://127.0.0.1:${ALIASMODE_PORT}/card?id=${encodeURIComponent(profileId)}`;
}

/**
 * Open the profile identity card (AdsPower-style landing page) in a NEW tab, so the
 * automation's own tab (tab 0) is never disturbed. Best-effort — never fails a launch.
 */
async function openProfileCardTab(ws: string, url: string): Promise<void> {
  await runPlaywrightWorker("profile-card", {
    endpoint: ws,
    url,
    connectTimeoutMs: 10_000,
  });
}

/**
 * Put an identity bookmark (`<name> · #<serial>` → the card) on the bookmark bar and make
 * the bar visible. Best-effort and self-contained: writes a fresh Bookmarks file (automation
 * profiles carry no user bookmarks) and safely merges the show-bar pref into a VALID
 * Preferences (a corrupt one is left for repairCorruptPrefs). Never throws into a launch.
 */
async function writeIdentityBookmark(userDataDir: string, name: string, url: string): Promise<void> {
  try {
    const dir = join(userDataDir, "Default");
    mkdirSync(dir, { recursive: true });
    const bookmarks = {
      roots: {
        bookmark_bar: { children: [{ name, type: "url", url }], name: "Bookmarks bar", type: "folder" },
        other: { children: [], name: "Other bookmarks", type: "folder" },
        synced: { children: [], name: "Mobile bookmarks", type: "folder" },
      },
      version: 1,
    };
    writeFileSync(join(dir, "Bookmarks"), JSON.stringify(bookmarks));
    const prefsPath = join(dir, "Preferences");
    let prefs: any = {};
    if (existsSync(prefsPath)) {
      try { prefs = JSON.parse(readFileSync(prefsPath, "utf8")); } catch { return; } // corrupt → leave for repair
    }
    if (typeof prefs !== "object" || prefs === null) return;
    prefs.bookmark_bar = { ...(prefs.bookmark_bar ?? {}), show_on_all_tabs: true };
    await writeFileAtomic(prefsPath, JSON.stringify(prefs));
  } catch { /* best-effort: identity extras must never fail a launch */ }
}

/** Copy the cookie key (Local State) and Default/Network/Cookies* into a dated folder in the profile. */
function backupUnreadableCookies(userDataDir: string, now = new Date()): string {
  const root = join(userDataDir, "cookie-backups");
  const key = localStateDpapiKey(join(userDataDir, "Local State"));
  // One copy per cookie key, so repeated opens do not fill the disk with the same cookies.
  const existing = (existsSync(root) ? readdirSync(root) : [])
    .find((name) => localStateDpapiKey(join(root, name, "Local State")) === key);
  if (existing) return join(root, existing);
  const backup = join(root, now.toISOString().replace(/[:.]/g, "-"));
  const network = join(userDataDir, "Default", "Network");
  mkdirSync(join(backup, "Default", "Network"), { recursive: true });
  copyFileSync(join(userDataDir, "Local State"), join(backup, "Local State"));
  for (const name of existsSync(network) ? readdirSync(network) : []) {
    if (name.startsWith("Cookies")) copyFileSync(join(network, name), join(backup, "Default", "Network", name));
  }
  return backup;
}

/**
 * Replace a file through a temp file in the same folder. Chromium rereads Default/Preferences on
 * every launch; a crash or power loss mid-write then leaves the old or the new file, never half of one.
 */
async function writeFileAtomic(path: string, data: string): Promise<void> {
  const temp = join(dirname(path), `.${basename(path)}.aliasmode-${randomUUID()}.tmp`);
  try {
    const fd = openSync(temp, "w");
    try { writeFileSync(fd, data); fsyncSync(fd); } finally { closeSync(fd); }
    await renameWhenUnlocked(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

const defaultNavigate: LaunchNavigator = async (ws, urls, replacePages = false) => {
  // Chromium opens pages over raw CDP from this process: a Playwright worker costs 0.6-1.4 s per open
  // and attaches to every tab.
  if (!replacePages && !ws.startsWith("firefox://")) return openChromiumPages(ws, urls);
  await runPlaywrightWorker("navigate", {
    endpoint: ws,
    urls,
    replacePages,
    connectTimeoutMs: 30_000,
  });
};

/**
 * The number an operator sees for a profile: the custom NO. they set, falling
 * back to the store serial (SQLite rowid). Null only when neither is known.
 */
export function profileDisplayNo(customNo: string | undefined, serial: number | null): string | null {
  const custom = (customNo ?? "").trim();
  if (custom) return custom;
  return serial != null ? String(serial) : null;
}

/**
 * The text on a profile's browser icons, at most three characters so that it stays readable at
 * taskbar size: a short number as it is, else the last three digits of its last number, else the
 * initials of the number the operator typed or of the profile's name.
 */
export function profileBadge(name: string, displayNo: string | null): string | undefined {
  const text = (displayNo ?? name).trim();
  if (displayNo != null && [...text].length <= 3) return text || undefined;
  const digits = text.match(/\d+/g)?.at(-1);
  if (digits) return digits.slice(-3);
  const words = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  const initials = words.length > 1 ? words.slice(0, 2).map((word) => [...word][0]).join("") : [...(words[0] ?? "")].slice(0, 2).join("");
  return initials.toUpperCase() || undefined;
}

/** The window-title prefix that identifies a profile: `<name> · #<no> — `. */
export function buildWindowLabel(name: string, serial: number | string | null): string {
  const n = (name || "").trim() || "profile";
  return serial != null && serial !== "" ? `${n} · #${serial} — ` : `${n} — `;
}

/**
 * Default cookie injector: connect Playwright over CDP, add cookies to the
 * default context, then disconnect. connectOverCDP's close() detaches the
 * client without terminating the browser, leaving the persistent dir seeded.
 */
export const defaultSetCookies: CookieSetter = async (ws, cookies) => {
  await runPlaywrightWorker("cookie-add", { endpoint: ws, cookies, connectTimeoutMs: 30_000 });
};

const defaultEnsureCookies: CookieEnsurer = async (ws, cookies) => {
  return runPlaywrightWorker<{ injected: boolean }>("ensure-cookies", {
    endpoint: ws,
    cookies,
    connectTimeoutMs: 30_000,
  });
};
