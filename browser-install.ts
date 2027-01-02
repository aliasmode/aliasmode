import { createHash } from "node:crypto";
import {
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, win32 } from "node:path";
import { runCurlDirectFirst } from "./system-proxy.ts";

/** A program in Windows' System32 folder by full path, so it starts even when PATH has no System32. */
export function windowsSystemTool(name: string): string {
  return win32.join(process.env.SystemRoot || "C:\\Windows", "System32", name);
}

export const CLOAKBROWSER_WRAPPER_VERSION = "0.4.11";
export const CLOAKBROWSER_VERSION = "146.0.7680.177.5";
export const CLOAKBROWSER_MACOS_VERSION = "145.0.7632.109.2";

/** The wrapper's signed release map uses its final macOS build. */
export function cloakBrowserVersionForPlatform(platform = process.platform): string {
  return platform === "darwin" ? CLOAKBROWSER_MACOS_VERSION : CLOAKBROWSER_VERSION;
}

export const CLOAKBROWSER_WINDOWS_X64_ARCHIVE_SHA256 = "b213795cb32c3169f766c74ce1d0275fc89d3df256de39c04da7fb4c23b7fdbe";
export const CLOAKBROWSER_WINDOWS_X64_EXECUTABLE_SHA256 = "03f53661a5c47e7b0a661bee2bce8a0d302b7a60834c328df417561fa0636d80";
const WINDOWS_ARCHIVE_NAME = "cloakbrowser-windows-x64.zip";
const WINDOWS_ARCHIVE_URLS = [
  `https://github.com/CloakHQ/CloakBrowser/releases/download/chromium-v${CLOAKBROWSER_VERSION}/${WINDOWS_ARCHIVE_NAME}`,
  `https://cloakbrowser.dev/chromium-v${CLOAKBROWSER_VERSION}/${WINDOWS_ARCHIVE_NAME}`,
];

export interface BrowserInstallOptions {
  cwd?: string;
  cacheDir?: string;
  writeEnv?: boolean;
  runInstaller?: () => Promise<{ code: number; output: string }>;
  exists?: (path: string) => boolean;
  hashFile?: (path: string) => Promise<string>;
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  await new Promise<void>((resolveDone, reject) => {
    const stream = createReadStream(path);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", resolveDone);
  });
  return hash.digest("hex");
}

/**
 * The real path of a browser program. While Chromium runs on macOS, it keeps a hard link to its program in
 * a temporary folder, and macOS can give that link as the real path of ours, also after the link is gone.
 * Folders have no hard links, so only the folder is resolved there.
 */
export function realProgramPath(path: string, platform = process.platform): string {
  if (platform !== "darwin" || lstatSync(path).isSymbolicLink()) return realpathSync(path);
  return join(realpathSync(dirname(path)), basename(path));
}

const fileHashes = new Map<string, { identity: string; sha256: string }>();

function fileIdentity(path: string): { identity: string; ctimeMs: number } {
  const stat = statSync(path);
  return { identity: [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":"), ctimeMs: stat.ctimeMs };
}

/**
 * sha256File, read again only when the file's identity changes: path, device and inode, size,
 * mtime and ctime. A replaced file gets a new inode; any write in place updates ctime, which
 * programs cannot set back. A file changed in the last 2 s is not remembered, because a second
 * write in the same timestamp tick could keep the identity.
 */
export async function sha256FileCached(path: string, hashFile = sha256File): Promise<string> {
  const before = fileIdentity(path);
  const known = fileHashes.get(path);
  if (known?.identity === before.identity) return known.sha256;
  const startedAt = Date.now();
  const sha256 = await hashFile(path);
  if (fileIdentity(path).identity === before.identity && startedAt - before.ctimeMs >= 2000) {
    fileHashes.set(path, { identity: before.identity, sha256 });
  } else {
    fileHashes.delete(path);
  }
  return sha256;
}

// Antivirus can briefly hold freshly extracted files open, so Windows refuses the rename.
export async function renameWhenUnlocked(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (attempt >= 20 || !["EPERM", "EACCES", "EBUSY"].includes(code)) throw error;
      await Bun.sleep(500);
    }
  }
}

async function preparePinnedWindowsArchive(cacheDir: string): Promise<void> {
  mkdirSync(cacheDir, { recursive: true });
  const archivePath = join(cacheDir, `${CLOAKBROWSER_VERSION}-${WINDOWS_ARCHIVE_NAME}`);
  const archiveIsPinned = existsSync(archivePath) &&
    await sha256File(archivePath) === CLOAKBROWSER_WINDOWS_X64_ARCHIVE_SHA256;
  if (!archiveIsPinned) {
    rmSync(archivePath, { force: true });
    let downloaded = false;
    for (const url of WINDOWS_ARCHIVE_URLS) {
      try {
        const exitCode = await runCurlDirectFirst(url, async (routingArgs) => {
          const download = Bun.spawn([
            windowsSystemTool("curl.exe"),
            "--fail",
            "--location",
            "--retry",
            "2",
            "--retry-all-errors",
            ...routingArgs,
            "--output",
            archivePath,
            url,
          ], { stdout: "inherit", stderr: "inherit" });
          return download.exited;
        });
        if (exitCode === 0 &&
          await sha256File(archivePath) === CLOAKBROWSER_WINDOWS_X64_ARCHIVE_SHA256) {
          downloaded = true;
          break;
        }
      } catch {
        // Try the signed release origin.
      }
      rmSync(archivePath, { force: true });
    }
    if (!downloaded) throw new Error("official CloakBrowser archive did not match the pinned Windows x64 SHA-256");
  }

  const extractRoot = join(cacheDir, `_aliasmode_extract_${process.pid}`);
  const binaryDir = join(cacheDir, `chromium-${CLOAKBROWSER_VERSION}`);
  rmSync(extractRoot, { recursive: true, force: true });
  mkdirSync(extractRoot, { recursive: true });
  try {
    const extraction = Bun.spawn([windowsSystemTool("tar.exe"), "-xf", archivePath, "-C", extractRoot], {
      stdout: "ignore",
      stderr: "inherit",
    });
    if (await extraction.exited !== 0) throw new Error("pinned CloakBrowser archive extraction failed");
    const executable = join(extractRoot, "chrome.exe");
    if (!existsSync(executable) || await sha256File(executable) !== CLOAKBROWSER_WINDOWS_X64_EXECUTABLE_SHA256) {
      throw new Error("pinned CloakBrowser archive contained an unexpected Windows x64 executable");
    }
    rmSync(binaryDir, { recursive: true, force: true });
    await renameWhenUnlocked(extractRoot, binaryDir);
  } finally {
    rmSync(extractRoot, { recursive: true, force: true });
  }
}

async function runOfficialInstaller(cwd: string, cacheDir?: string): Promise<{ code: number; output: string }> {
  // This command exists to repair a missing/stale deployment. Do not let the
  // wrapper treat a local CloakBrowser override as its install target.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("CLOAKBROWSER_")),
  );
  env.CLOAKBROWSER_VERSION = cloakBrowserVersionForPlatform();
  env.CLOAKBROWSER_AUTO_UPDATE = "false";
  if (cacheDir) env.CLOAKBROWSER_CACHE_DIR = cacheDir;
  const child = Bun.spawn(
    [process.execPath, "x", `cloakbrowser@${CLOAKBROWSER_WRAPPER_VERSION}`, "install"],
    { cwd, env, stdout: "pipe", stderr: "inherit" },
  );
  const output = await new Response(child.stdout).text();
  process.stdout.write(output);
  return { code: await child.exited, output };
}

function installedPath(output: string, exists: (path: string) => boolean): string | null {
  const ansi = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
  const lines = output.split(/\r?\n/).map((line) => line.replace(ansi, "").trim()).filter(Boolean);
  return lines.reverse().find((line) => exists(line)) ?? null;
}

export function browserEnvText(current: string, binaryPath: string, sha256: string, newline = "\n", prefix: "CLOAKBROWSER" | "ALIASMODE_FIREFOX" = "CLOAKBROWSER"): string {
  const pathKey = `${prefix}_BINARY_PATH`;
  const hashKey = `${prefix}_BINARY_SHA256`;
  const owned = new RegExp(`^\\s*(?:${pathKey}|${hashKey})\\s*=.*$`, "i");
  const kept = current.split(/\r?\n/).filter((line) => !owned.test(line));
  while (kept.length && !kept.at(-1)?.trim()) kept.pop();
  if (kept.length) kept.push("");
  kept.push(`${pathKey}=${binaryPath}`, `${hashKey}=${sha256.toLowerCase()}`, "");
  return kept.join(newline);
}

/** Download the official signed binary, pin its exact path/hash, and return both. */
export async function installCloakBrowser(opts: BrowserInstallOptions = {}): Promise<{ path: string; sha256: string }> {
  const cwd = resolve(opts.cwd ?? process.cwd());
  let cacheDir = opts.cacheDir ? resolve(opts.cacheDir) : undefined;
  if (process.platform === "win32" && !opts.runInstaller) {
    cacheDir ??= join(homedir(), ".cloakbrowser");
    await preparePinnedWindowsArchive(cacheDir);
  }
  const run = opts.runInstaller ?? (() => runOfficialInstaller(cwd, cacheDir));
  const exists = opts.exists ?? existsSync;
  const result = await run();
  if (result.code !== 0) throw new Error(`official CloakBrowser installer exited with code ${result.code}`);
  const path = installedPath(result.output, exists);
  if (!path) throw new Error("official CloakBrowser installer completed but did not report a readable binary path");

  const sha256 = (await (opts.hashFile ?? sha256File)(path)).toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error("installed CloakBrowser returned an invalid SHA-256");
  if (process.platform === "win32" && sha256 !== CLOAKBROWSER_WINDOWS_X64_EXECUTABLE_SHA256) {
    throw new Error("installed CloakBrowser did not match the pinned Windows x64 executable");
  }

  if (opts.writeEnv !== false) {
    const envPath = resolve(cwd, ".env");
    const current = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
    const newline = current.includes("\r\n") || process.platform === "win32" ? "\r\n" : "\n";
    writeFileSync(envPath, browserEnvText(current, path, sha256, newline), "utf8");
  }
  return { path, sha256 };
}
