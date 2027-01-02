/**
 * Browser runtimes that are downloaded on first use instead of being bundled:
 * AliasMode Chromium, and CloakBrowser. Each is pinned by archive and
 * executable SHA-256, and lives in the app's data folder, which survives app updates.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { cp, readdir, readFile, rename, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import {
  CLOAKBROWSER_MACOS_VERSION, CLOAKBROWSER_VERSION, CLOAKBROWSER_WINDOWS_X64_ARCHIVE_SHA256,
  CLOAKBROWSER_WINDOWS_X64_EXECUTABLE_SHA256, renameWhenUnlocked, sha256File, sha256FileCached, windowsSystemTool,
} from "./browser-install.ts";
import { trackRuntimeDownload } from "./runtime-download.ts";
import { runCurlDirectFirst } from "./system-proxy.ts";

// AliasMode's own Windows, Linux and macOS builds of the patch series. The Windows package includes
// Chromium's version manifest, which upstream's Windows archive omits. Each build gets its
// own directory, so a browser still running from an earlier build keeps its files.
// A new build changes a target's version, its two SHA-256 values and its archive size. A system can stay
// on an earlier build. Every pin is in this block; names, runtime folders and download URLs derive from it.
const OWN_RELEASE = "aliasmode.1";
const PINS = {
  windows: {
    version: "160.0.8195.83",
    archiveSha256: "d56e71653deb12ce1241b4fad49ac0d901a1020753d18c5512e33e0659e9e987",
    size: 219966406,
    executableSha256: "3c011e698091b226804422454859b3068695a5c366b120e10d9ee14d811da990",
  },
  macosArm64: {
    version: "160.0.8195.83",
    archiveSha256: "6599135ccd91cf9c29face89749c843c9dee6ae57697ca71383ac6c5a6fe0845",
    size: 167641860,
    executableSha256: "5ba8f34b9c08c6f78a9d46f1003fb08b0ef52bf2433b33fde8a2861b2167ed6e",
  },
  macosX64: {
    version: "160.0.8195.83",
    archiveSha256: "e9e9f7df7e79b597dfabcf2cdd2fba285cbac637b989c1d07dcf7d7e8b1316c7",
    size: 178052648,
    executableSha256: "8d6c21c88dd79906870fac439892e3a879fe9a1f0957fb1e078e8fc607a13302",
  },
  linux: {
    version: "160.0.8195.83",
    archiveSha256: "59421213769a55a325e4428b88b0802bdb323034e0e3af0ea508ed833b849771",
    size: 183703310,
    executableSha256: "fa303822a6b463f235491c16fdbb8929cad9966e41a8867895d15774e197ae39",
  },
};
/** One target's pin with the names that follow from it: the archive's folder, its URL and the runtime folder. */
function pinned(pin: (typeof PINS)[keyof typeof PINS], target: string, extension: string) {
  const root = `aliasmode-chromium-${pin.version}-${target}`;
  const release = `${pin.version}-${OWN_RELEASE}`;
  return {
    ...pin,
    root,
    url: `https://github.com/aliasmode/aliasmode-chromium/releases/download/${({"windows-x64": "gates-candidate-chromium-160-84", "macos-arm64": "gates-candidate-chromium-160-mac-54", "macos-x64": "gates-candidate-chromium-160-mac-55", "linux-x64": "gates-candidate-chromium-160-linux-30"} as Record<string, string>)[target] ?? `v${release}`}/${root}.${extension}`,
    dir: `chromium-${release}`,
  };
}
const WINDOWS_BUILD = {
  ...pinned(PINS.windows, "windows-x64", "zip"),
  executable: "chrome.exe",
  // --aliasmode-window-label names the window without touching page titles.
  windowLabel: true,
  // Behind an HTTP proxy, where WebRTC has no UDP, --fingerprint-webrtc-ip still gives a page
  // an mDNS host candidate and a server-reflexive candidate at that address, and sends nothing.
  webRtcIp: true,
  // --aliasmode-keep-alive keeps the browser running after its last window closes.
  keepAlive: true,
  // Per profile: how text is drawn (real-variation.ts on Windows, the engine on Linux), and the curves and
  // gradients of a canvas that the graphics card draws. Installed fonts keep their stock sizes, so text is as
  // wide as in any other browser on the computer. WebGL and WebGPU draw as the computer's card does: every card
  // of one kind draws the same picture, so a changed one marks a browser. Fingerprint Pro and OverpoweredJS
  // name it an anti-detect browser for that alone.
  noise: "2,fonts=0,webgl=0",
};
// The Mac build is ad-hoc signed by the linker only (not notarized). The app downloads it with
// curl, which sets no quarantine mark, so Gatekeeper does not check it.
const MACOS_BUILD = {
  ...pinned(PINS.macosArm64, "macos-arm64", "zip"),
  executable: "Chromium.app/Contents/MacOS/Chromium",
  windowLabel: true,
  webRtcIp: true,
  keepAlive: true,
  // As on the other systems, text keeps its stock widths. Emoji keep their stock drawing too: a stock Mac
  // draws them from pictures, the same on every Mac, so a change would show.
  noise: "2,fonts=0,emoji=0,webgl=0",
};
const MACOS_X64_BUILD = {
  ...MACOS_BUILD,
  ...pinned(PINS.macosX64, "macos-x64", "zip"),
};
const LINUX_BUILD = {
  ...pinned(PINS.linux, "linux-x64", "tar.zst"),
  executable: "chrome",
  windowLabel: true,
  webRtcIp: true,
  keepAlive: true,
  noise: WINDOWS_BUILD.noise,
};
// Windows, Linux and macOS (Apple Silicon and Intel) get AliasMode's own builds.
function chromiumBuild(platform: NodeJS.Platform, arch: string): typeof WINDOWS_BUILD {
  if (platform === "darwin") return arch === "x64" ? MACOS_X64_BUILD : MACOS_BUILD;
  return platform === "linux" ? LINUX_BUILD : WINDOWS_BUILD;
}
/** The --fingerprint-noise value of this system's pinned build. */
export function chromiumNoise(platform: NodeJS.Platform): string {
  return chromiumBuild(platform, "").noise;
}
const BUILD = chromiumBuild(process.platform, process.arch);
/** This system's pinned AliasMode Chromium version, e.g. "160.0.8195.83". CI reads it. */
export const ALIASMODE_CHROMIUM_VERSION = BUILD.version;
/** The folder under the runtimes root that holds this system's pinned build. CI reads it. */
export const ALIASMODE_CHROMIUM_RUNTIME_DIR = BUILD.dir;
export const ALIASMODE_CHROMIUM_ARCHIVE_URL = BUILD.url;
export const ALIASMODE_CHROMIUM_ARCHIVE_SHA256 = BUILD.archiveSha256;
export const ALIASMODE_CHROMIUM_EXECUTABLE_SHA256 = BUILD.executableSha256;
/** The pinned builds take --aliasmode-window-label. */
export const ALIASMODE_CHROMIUM_WINDOW_LABEL = WINDOWS_BUILD.windowLabel;
/** The pinned builds show --fingerprint-webrtc-ip behind an HTTP proxy, where WebRTC has no UDP. */
export const ALIASMODE_CHROMIUM_WEBRTC_IP = WINDOWS_BUILD.webRtcIp;
/** The pinned builds take --aliasmode-keep-alive. */
export const ALIASMODE_CHROMIUM_KEEP_ALIVE = WINDOWS_BUILD.keepAlive;

/** One downloadable, hash-pinned browser runtime under the runtimes root. */
interface PinnedRuntime {
  label: string;
  /** The profiles that wait for it, as the dashboard matches a download to its rows. */
  runtime: "aliasmode" | "cloakbrowser";
  dir: string;
  url: string;
  archiveSha256: string;
  /** Archive size in bytes; only download progress uses it. */
  size: number;
  /** Directory inside the archive that holds the runtime; empty when the archive root is the runtime. */
  archiveRoot: string;
  executable: string;
  executableSha256: string;
}

function chromium155(platform: NodeJS.Platform, arch: string): PinnedRuntime {
  const build = chromiumBuild(platform, arch);
  return {
    label: `AliasMode Chromium ${build.version.split(".")[0]}`,
    runtime: "aliasmode",
    dir: build.dir,
    url: build.url,
    archiveSha256: build.archiveSha256,
    size: build.size,
    archiveRoot: build.root,
    executable: build.executable,
    executableSha256: build.executableSha256,
  };
}

// CloakBrowser publishes no macOS build after 145, so that build opens CloakBrowser profiles on a Mac.
export const CLOAKBROWSER_MACOS_EXECUTABLE_SHA256 = "79ddf7e7a7be8087319390ed79266387f6499b8a2e45ccfbaa724d7e7fff6b79";
const CLOAKBROWSER_MACOS: PinnedRuntime = {
  label: "CloakBrowser",
  runtime: "cloakbrowser",
  dir: `cloakbrowser-${CLOAKBROWSER_MACOS_VERSION}`,
  url: `https://github.com/CloakHQ/CloakBrowser/releases/download/chromium-v${CLOAKBROWSER_MACOS_VERSION}/cloakbrowser-darwin-arm64.tar.gz`,
  archiveSha256: "505582aa1bd3971c577f70e0cbbe016431702bdb693529abfd943b5bd9120c1c",
  size: 147384149,
  archiveRoot: "",
  executable: "Chromium.app/Contents/MacOS/Chromium",
  executableSha256: CLOAKBROWSER_MACOS_EXECUTABLE_SHA256,
};
export const CLOAKBROWSER_MACOS_X64_EXECUTABLE_SHA256 = "673538d1855e4dbe7ae0f0d7623cd19f766d40e08b9933c510a737f6463f12de";
const CLOAKBROWSER_MACOS_X64: PinnedRuntime = {
  ...CLOAKBROWSER_MACOS,
  url: `https://github.com/CloakHQ/CloakBrowser/releases/download/chromium-v${CLOAKBROWSER_MACOS_VERSION}/cloakbrowser-darwin-x64.tar.gz`,
  archiveSha256: "a0a061b1945db55b3bbe95986a82b67803311c0fedabb3946e7ab0172273daac",
  size: 158989564,
  executableSha256: CLOAKBROWSER_MACOS_X64_EXECUTABLE_SHA256,
};

// The Linux app downloads CloakBrowser's own Linux build on first use.
export const CLOAKBROWSER_LINUX_EXECUTABLE_SHA256 = "715722e8605ae3ce81523c1218aba1ec89425786ab33ceaf99f8a6cb5e70e6e8";
const CLOAKBROWSER_LINUX: PinnedRuntime = {
  label: "CloakBrowser",
  runtime: "cloakbrowser",
  dir: `cloakbrowser-${CLOAKBROWSER_VERSION}`,
  url: `https://github.com/CloakHQ/CloakBrowser/releases/download/chromium-v${CLOAKBROWSER_VERSION}/cloakbrowser-linux-x64.tar.gz`,
  archiveSha256: "4a12bcde95fa1bb1beef2b41ab5e5c27c36be78e3be3d0dac8c64d705216670e",
  size: 216890134,
  archiveRoot: "",
  executable: "chrome",
  executableSha256: CLOAKBROWSER_LINUX_EXECUTABLE_SHA256,
};

// The Windows app downloads the build it bundled before, so profiles keep their exact kernel.
const CLOAKBROWSER_WINDOWS: PinnedRuntime = {
  label: "CloakBrowser",
  runtime: "cloakbrowser",
  dir: `cloakbrowser-${CLOAKBROWSER_VERSION}`,
  url: `https://github.com/CloakHQ/CloakBrowser/releases/download/chromium-v${CLOAKBROWSER_VERSION}/cloakbrowser-windows-x64.zip`,
  archiveSha256: CLOAKBROWSER_WINDOWS_X64_ARCHIVE_SHA256,
  size: 562004238,
  archiveRoot: "",
  executable: "chrome.exe",
  executableSha256: CLOAKBROWSER_WINDOWS_X64_EXECUTABLE_SHA256,
};

/** The CloakBrowser build that the app downloads on this computer; none where CloakBrowser does not run. */
function cloakBrowser(platform: NodeJS.Platform, arch: string): PinnedRuntime | undefined {
  if (platform === "darwin" && arch === "arm64") return CLOAKBROWSER_MACOS;
  if (platform === "darwin" && arch === "x64") return CLOAKBROWSER_MACOS_X64;
  if (platform === "linux" && arch === "x64") return CLOAKBROWSER_LINUX;
  if (platform === "win32" && arch === "x64") return CLOAKBROWSER_WINDOWS;
  return undefined;
}

/** SHA-256 of the CloakBrowser executable that the app downloads on this computer. */
export function cloakBrowserExecutableSha256(platform: NodeJS.Platform, arch: string): string | undefined {
  return cloakBrowser(platform, arch)?.executableSha256;
}

/** The computers that can run AliasMode Chromium. */
export function supportsChromium155Host(platform: NodeJS.Platform, arch: string): boolean {
  return (platform === "win32" && arch === "x64") || (platform === "darwin" && (arch === "arm64" || arch === "x64"))
    || (platform === "linux" && arch === "x64");
}

/** The AppArmor profile that the Linux install command adds for the downloaded Chrome runtimes. */
export const LINUX_CHROMIUM_APPARMOR_PROFILE = "/etc/apparmor.d/aliasmode-chromium";

/**
 * Ubuntu 23.10 and later let a program create the user namespace of Chrome's sandbox only when
 * an AppArmor profile allows it. These Chrome builds have no setuid sandbox helper to fall back on.
 */
export function linuxChromiumSandboxBlocked(
  read: (path: string) => string = (path) => readFileSync(path, "utf8"),
  exists: (path: string) => boolean = existsSync,
): boolean {
  try {
    if (read("/proc/sys/kernel/apparmor_restrict_unprivileged_userns").trim() !== "1") return false;
  } catch {
    return false;
  }
  return !exists(LINUX_CHROMIUM_APPARMOR_PROFILE);
}

/**
 * New Chromium profiles made on a Mac use this runtime, unless a CloakBrowser binary is configured.
 * CloakBrowser opens only the Mac's existing CloakBrowser profiles.
 */
export function hostChromiumRuntime(platform = process.platform, env = process.env, arch: string = process.arch): "aliasmode" | undefined {
  return platform === "darwin" && supportsChromium155Host(platform, arch) && !env.CLOAKBROWSER_BINARY_PATH ? "aliasmode" : undefined;
}

/** New Chromium profiles that name no runtime use Chromium 155 wherever this computer can run it. */
export function defaultChromiumRuntime(platform = process.platform, arch: string = process.arch, env = process.env): "aliasmode" | undefined {
  if (platform === "darwin") return hostChromiumRuntime(platform, env, arch);
  return supportsChromium155Host(platform, arch) ? "aliasmode" : undefined;
}

/**
 * The primary display's scale, which the desktop app passes in ALIASMODE_HOST_SCALE
 * (1.25 at 125%). 1 when it is missing or is not a display scale.
 */
export function hostDisplayScale(env: NodeJS.ProcessEnv = process.env): number {
  const scale = Number(env.ALIASMODE_HOST_SCALE);
  return Number.isFinite(scale) && scale >= 1 ? scale : 1;
}

function displaySize(value: string | undefined): { width: number; height: number } | null {
  const match = /^(\d{3,5})x(\d{3,5})$/.exec(value ?? "");
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
}

/** The primary display's size in physical pixels, which the desktop app passes in ALIASMODE_HOST_SCREEN. */
export function hostDisplaySize(env: NodeJS.ProcessEnv = process.env): { width: number; height: number } | null {
  return displaySize(env.ALIASMODE_HOST_SCREEN);
}

/**
 * The primary display's available area (without the taskbar, or the menu bar and Dock) as Firefox
 * pages measure it: ALIASMODE_HOST_AVAIL, which the desktop app passes in physical pixels, divided
 * by the display scale.
 */
export function hostDisplayAvail(env: NodeJS.ProcessEnv = process.env): { width: number; height: number } | null {
  const avail = displaySize(env.ALIASMODE_HOST_AVAIL);
  const scale = hostDisplayScale(env);
  return avail && { width: Math.floor(avail.width / scale), height: Math.floor(avail.height / scale) };
}

/**
 * The pixel ratio of a profile of this system on a Windows display with this scale and number of lines. No
 * Mac has 1.25 or 1.5: it draws at 1, or at 2 on a display with more than 1440 lines.
 */
export function pixelRatioOf(os: string, scale: number, lines: number): number {
  return os !== "macos" ? scale : scale >= 1.5 && lines > 1440 ? 2 : 1;
}

export interface AliasmodeChromiumDeps {
  /** One download attempt. It continues the partial file that an earlier attempt or app run left. */
  download?: (url: string, output: string) => Promise<void>;
  extract?: (archive: string, directory: string) => Promise<void>;
  hashFile?: (path: string) => Promise<string>;
  sleep?: (ms: number) => Promise<void>;
  /** Prepare the downloaded runtime's Windows sandbox file access. */
  run?: (command: string[]) => Promise<void>;
}

async function run(command: string[]): Promise<void> {
  const child = Bun.spawn(command, { stdout: "ignore", stderr: "ignore" });
  if (await child.exited !== 0) throw new Error(`${command[0]} exited with code ${child.exitCode}`);
}

/**
 * curl, not fetch: on Windows curl.exe trusts the Windows certificate store, so a company
 * proxy that inspects TLS works. A download that gets under 1 KB/s for a minute stops,
 * and the next attempt continues it. The download connects directly first; only a
 * connection failure runs it again through the system proxy.
 */
async function curlDownload(url: string, output: string, platform: NodeJS.Platform): Promise<void> {
  const code = await runCurlDirectFirst(url, async (routingArgs) => {
    const child = Bun.spawn([
      platform === "win32" ? windowsSystemTool("curl.exe") : "curl", "--fail", "--location", "--silent", "--show-error",
      "--continue-at", "-", "--connect-timeout", "30", "--speed-limit", "1024", "--speed-time", "60",
      ...routingArgs,
      "--output", output, url,
    ], { stdout: "ignore", stderr: "ignore" });
    return child.exited;
  });
  // 33: the server cannot continue the saved part, so the next attempt starts over.
  if (code === 33) rmSync(output, { force: true });
  if (code !== 0) throw new Error(`curl exited with code ${code}`);
}

const DOWNLOAD_ATTEMPTS = 5;

function fileSize(path: string): number {
  return statSync(path, { throwIfNoEntry: false })?.size ?? 0;
}

/** Retry a broken download. Only attempts that add no bytes count toward the limit. */
async function downloadWithRetry(
  url: string,
  partial: string,
  download: (url: string, output: string) => Promise<void>,
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  for (let failures = 0; ;) {
    const before = fileSize(partial);
    try {
      await download(url, partial);
      return;
    } catch (error) {
      if (fileSize(partial) <= before && ++failures >= DOWNLOAD_ATTEMPTS) throw error;
      await sleep(Math.min(30_000, 1000 * 2 ** failures));
    }
  }
}

export function aliasmodeChromiumExecutable(root: string, platform = process.platform, arch: string = process.arch): string {
  const build = chromiumBuild(platform, arch);
  return join(root, build.dir, build.executable);
}

/**
 * The folder of Chromium 155's own files on Windows and Linux. Chromium loads the components it
 * finds there before it downloads them into a profile. On macOS that folder is inside the signed app.
 */
export function chromiumComponentsDir(executable: string, platform = process.platform): string | null {
  if (platform === "darwin") return null;
  const dir = dirname(executable);
  return basename(dir) === chromiumBuild(platform, process.arch).dir ? dir : null;
}

const COMPONENT_VERSION = /^\d+(\.\d+)*$/;

function compareVersions(a: string, b: string): number {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

async function manifestVersion(dir: string): Promise<string | null> {
  try {
    const { version } = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"));
    return typeof version === "string" && COMPONENT_VERSION.test(version) ? version : null;
  } catch {
    return null;
  }
}

/**
 * Chromium 155 downloads about 85 MB of components (Widevine, hyphenation data, models) into every
 * profile, and thousands of profiles filled an operator's disk. After a profile stops, keep one copy
 * of each component in `componentsDir`, where every profile loads it at its next start, and delete
 * the profile's own copies that are not newer.
 */
export async function shareChromiumComponents(userDataDir: string, componentsDir: string): Promise<void> {
  for (const entry of await readdir(userDataDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const own = join(userDataDir, entry.name);
    const versions = (await readdir(own, { withFileTypes: true }))
      .filter((v) => v.isDirectory() && COMPONENT_VERSION.test(v.name) && existsSync(join(own, v.name, "manifest.json")))
      .map((v) => v.name)
      .sort(compareVersions);
    const newest = versions.at(-1);
    if (!newest) continue;
    const shared = join(componentsDir, entry.name);
    if (!existsSync(shared)) {
      // Copy beside the target and rename, so a browser that starts now never sees half a component.
      const temp = join(componentsDir, `.${entry.name}.${randomUUID()}.tmp`);
      await cp(join(own, newest), temp, { recursive: true });
      await rename(temp, shared).catch(() => rm(temp, { recursive: true, force: true }));
    }
    const sharedVersion = await manifestVersion(shared);
    if (sharedVersion && compareVersions(newest, sharedVersion) <= 0) await rm(own, { recursive: true, force: true });
  }
}

/**
 * The folder where the profiles of this computer share what Chromium downloads for itself, such as Widevine: the
 * first profile loads a file through its proxy, the others copy it. The browser checks every file before it uses it.
 */
export function sharedDownloadsDir(root: string): string {
  return join(root, "component-downloads");
}

/** The browser deletes nothing there, and one file of 7 MB has a new version almost every day. */
export function pruneSharedDownloads(root: string): void {
  const dir = sharedDownloadsDir(root);
  let entries: string[];
  try { entries = readdirSync(dir); } catch { return; }
  for (const entry of entries) {
    const path = join(dir, entry);
    try { if (Date.now() - statSync(path).mtimeMs > 7 * 24 * 60 * 60_000) rmSync(path, { force: true }); } catch {}
  }
}

/** The pinned archive of one system and processor. */
export function aliasmodeChromiumArchive(platform: NodeJS.Platform, arch: string = process.arch): { url: string; archiveSha256: string; executableSha256: string } {
  const { url, archiveSha256, executableSha256 } = chromiumBuild(platform, arch);
  return { url, archiveSha256, executableSha256 };
}

// ditto and tar keep the symlinks and code signature of a macOS app bundle.
function extractCommand(url: string, file: string, directory: string, platform: NodeJS.Platform): string[] {
  if (url.endsWith(".tar.gz")) return ["tar", "-xzf", file, "-C", directory];
  if (url.endsWith(".tar.zst")) return ["tar", "--zstd", "-xf", file, "-C", directory];
  return platform === "darwin" ? ["ditto", "-x", "-k", file, directory] : [windowsSystemTool("tar.exe"), "-xf", file, "-C", directory];
}

/** The download in progress keeps this name across attempts and app runs, so it can continue. */
function partialName(spec: PinnedRuntime): string {
  return `.${spec.dir}.${spec.archiveSha256.slice(0, 16)}.part`;
}

// A launch checks the runtime twice. Grant access once per directory instance in this
// process, but prepare it again after a reinstall replaces the directory at the same path.
const windowsAccessPrepared = new Map<string, string>();

async function prepareWindowsAccess(target: string, deps: AliasmodeChromiumDeps, platform: NodeJS.Platform): Promise<void> {
  if (platform !== "win32") return;
  const directory = realpathSync(target);
  const stat = statSync(directory);
  const identity = [stat.dev, stat.ino, stat.birthtimeMs].join(":");
  if (windowsAccessPrepared.get(directory) === identity) return;
  try {
    // The main process can read AppData while an AppContainer GPU process cannot.
    // Grant only read/execute on the verified runtime, including its DLLs and resources,
    // to the sandbox groups Chrome's installer grants: all and restricted app packages.
    await (deps.run ?? run)([windowsSystemTool("icacls.exe"), directory, "/grant", "*S-1-15-2-1:(OI)(CI)(RX)", "*S-1-15-2-2:(OI)(CI)(RX)", "/T", "/Q"]);
  } catch (error) {
    // Most computers launch without the grant, so a failure must not block the browser. The next launch retries.
    console.warn(`[aliasmode] could not prepare Windows sandbox read/execute access for ${directory}: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  windowsAccessPrepared.set(directory, identity);
}

async function install(spec: PinnedRuntime, root: string, deps: AliasmodeChromiumDeps, platform: NodeJS.Platform): Promise<string> {
  const hashFile = deps.hashFile ?? sha256File;
  const target = join(root, spec.dir);
  const executable = join(target, spec.executable);
  // Every open checks the installed runtime; hash it again only when the file changed.
  if (existsSync(executable) && await (deps.hashFile ?? sha256FileCached)(executable) === spec.executableSha256) {
    await prepareWindowsAccess(target, deps, platform);
    return executable;
  }

  mkdirSync(root, { recursive: true });
  const tempPrefix = `.${spec.dir}-`;
  for (const entry of readdirSync(root)) {
    if (entry.startsWith(tempPrefix)) rmSync(join(root, entry), { recursive: true, force: true });
  }
  const partial = join(root, partialName(spec));
  await trackRuntimeDownload(spec.runtime, partial, spec.size, () => downloadWithRetry(
    spec.url,
    partial,
    deps.download ?? ((url, output) => curlDownload(url, output, platform)),
    deps.sleep ?? Bun.sleep,
  ));
  if (await hashFile(partial) !== spec.archiveSha256) {
    rmSync(partial, { force: true });
    throw new Error(`${spec.label} archive did not match its pinned SHA-256`);
  }
  const temp = join(root, `${tempPrefix}${process.pid}-${Date.now()}`);
  const archive = join(temp, "runtime.archive");
  const extracted = join(temp, "extracted");
  mkdirSync(extracted, { recursive: true });
  try {
    await renameWhenUnlocked(partial, archive);
    await (deps.extract ?? ((file, directory) => run(extractCommand(spec.url, file, directory, platform))))(archive, extracted);
    const runtime = spec.archiveRoot ? join(extracted, spec.archiveRoot) : extracted;
    if (await hashFile(join(runtime, spec.executable)) !== spec.executableSha256) {
      throw new Error(`${spec.label} archive contained an unexpected executable`);
    }
    rmSync(target, { recursive: true, force: true });
    await renameWhenUnlocked(runtime, target);
    await prepareWindowsAccess(target, deps, platform);
    return executable;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const installing = new Map<string, Promise<string>>();

/** Install a pinned runtime once at a time and return its executable. */
function ensure(spec: PinnedRuntime, root: string, deps: AliasmodeChromiumDeps, platform: NodeJS.Platform): Promise<string> {
  const key = `${root}\0${spec.dir}`;
  let pending = installing.get(key);
  if (!pending) {
    pending = install(spec, root, deps, platform).finally(() => installing.delete(key));
    installing.set(key, pending);
  }
  return pending;
}

/** Install the pinned Chromium 155 runtime and return its executable. */
export function ensureAliasmodeChromium(root: string, deps: AliasmodeChromiumDeps = {}, platform = process.platform, arch: string = process.arch): Promise<string> {
  return ensure(chromium155(platform, arch), root, deps, platform);
}

/** Install the pinned CloakBrowser build of this computer and return its executable. */
export function ensureCloakBrowser(root: string, platform = process.platform, arch: string = process.arch, deps: AliasmodeChromiumDeps = {}): Promise<string> {
  const spec = cloakBrowser(platform, arch);
  if (!spec) return Promise.reject(new Error(`CloakBrowser does not run on ${platform} ${arch}`));
  return ensure(spec, root, deps, platform);
}

function within(directory: string, path: string): boolean {
  const rel = relative(directory, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/**
 * Remove downloaded Chromium and CloakBrowser runtimes that are no longer pinned, with their
 * partial downloads. A runtime that holds one of `inUse` (a live browser's executable) stays
 * until a later start. Other folders under the runtimes root are left alone.
 */
export function pruneBrowserRuntimes(root: string, inUse: readonly string[], platform = process.platform, arch: string = process.arch): void {
  let entries: string[];
  let real: string;
  try {
    entries = readdirSync(root);
    real = realpathSync(root);
  } catch {
    return;
  }
  const pins = [chromium155(platform, arch), ...(cloakBrowser(platform, arch) ? [cloakBrowser(platform, arch)!] : [])];
  const keep = new Set(pins.flatMap((spec) => [spec.dir, partialName(spec)]));
  for (const entry of entries) {
    if (!/^\.?(chromium|cloakbrowser)-/.test(entry) || keep.has(entry)) continue;
    // An install running now owns its temporary folder; the next install removes stale ones.
    if (pins.some((spec) => entry.startsWith(`.${spec.dir}-`))) continue;
    const path = join(real, entry);
    if (inUse.some((executable) => within(path, executable))) continue;
    try { rmSync(path, { recursive: true, force: true }); } catch {}
  }
}
