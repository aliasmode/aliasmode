import { afterEach, expect, test } from "bun:test";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  browserEnvText,
  cloakBrowserVersionForPlatform,
  CLOAKBROWSER_MACOS_VERSION,
  CLOAKBROWSER_VERSION,
  CLOAKBROWSER_WINDOWS_X64_ARCHIVE_SHA256,
  CLOAKBROWSER_WINDOWS_X64_EXECUTABLE_SHA256,
  CLOAKBROWSER_WRAPPER_VERSION,
  installCloakBrowser,
  realProgramPath,
  sha256FileCached,
  windowsSystemTool,
} from "./browser-install.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("official CloakBrowser payload identity is pinned", () => {
  expect(CLOAKBROWSER_WRAPPER_VERSION).toBe("0.4.11");
  expect(CLOAKBROWSER_VERSION).toBe("146.0.7680.177.5");
  expect(CLOAKBROWSER_MACOS_VERSION).toBe("145.0.7632.109.2");
  expect(cloakBrowserVersionForPlatform("linux")).toBe(CLOAKBROWSER_VERSION);
  expect(cloakBrowserVersionForPlatform("win32")).toBe(CLOAKBROWSER_VERSION);
  expect(cloakBrowserVersionForPlatform("darwin")).toBe(CLOAKBROWSER_MACOS_VERSION);
  expect(CLOAKBROWSER_WINDOWS_X64_ARCHIVE_SHA256).toBe(
    "b213795cb32c3169f766c74ce1d0275fc89d3df256de39c04da7fb4c23b7fdbe",
  );
  expect(CLOAKBROWSER_WINDOWS_X64_EXECUTABLE_SHA256).toBe(
    "03f53661a5c47e7b0a661bee2bce8a0d302b7a60834c328df417561fa0636d80",
  );
});

test("browserEnvText preserves unrelated config and replaces old browser pins", () => {
  const hash = "a".repeat(64);
  const next = browserEnvText(
    "HUB_URL=https://hub.example\r\nCLOAKBROWSER_BINARY_PATH=C:\\old\\chrome.exe\r\nCLOAKBROWSER_BINARY_SHA256=bad\r\nHUB_PASSWORD=secret\r\n",
    "C:\\Users\\admin\\.cloakbrowser\\chromium-146\\chrome.exe",
    hash.toUpperCase(),
    "\r\n",
  );
  expect(next).toContain("HUB_URL=https://hub.example\r\n");
  expect(next).toContain("HUB_PASSWORD=secret\r\n");
  expect(next).not.toContain("C:\\old");
  expect(next).toContain("CLOAKBROWSER_BINARY_PATH=C:\\Users\\admin\\.cloakbrowser\\chromium-146\\chrome.exe\r\n");
  expect(next).toContain(`CLOAKBROWSER_BINARY_SHA256=${hash}\r\n`);
});

test("installCloakBrowser records the readable binary reported by the official installer", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aliasmode-browser-install-"));
  dirs.push(dir);
  const binary = join(dir, "cache", "chrome.exe");
  writeFileSync(join(dir, ".env"), "HUB_PASSWORD=keep-me\n");

  const result = await installCloakBrowser({
    cwd: dir,
    runInstaller: async () => ({ code: 0, output: `Downloading...\n${binary}\n` }),
    exists: (path) => path === binary,
    hashFile: async () => CLOAKBROWSER_WINDOWS_X64_EXECUTABLE_SHA256,
  });

  expect(result).toEqual({ path: binary, sha256: CLOAKBROWSER_WINDOWS_X64_EXECUTABLE_SHA256 });
  const env = readFileSync(join(dir, ".env"), "utf8");
  expect(env).toContain("HUB_PASSWORD=keep-me");
  expect(env).toContain(`CLOAKBROWSER_BINARY_PATH=${binary}`);
  expect(env).toContain(`CLOAKBROWSER_BINARY_SHA256=${CLOAKBROWSER_WINDOWS_X64_EXECUTABLE_SHA256}`);
});

test("installCloakBrowser writes nothing when the official installer fails", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aliasmode-browser-install-fail-"));
  dirs.push(dir);
  const envPath = join(dir, ".env");
  writeFileSync(envPath, "HUB_PASSWORD=unchanged\n");
  await expect(installCloakBrowser({
    cwd: dir,
    runInstaller: async () => ({ code: 9, output: "download failed" }),
  })).rejects.toThrow("exited with code 9");
  expect(readFileSync(envPath, "utf8")).toBe("HUB_PASSWORD=unchanged\n");
});

test("installCloakBrowser can return a verified binary without writing environment pins", async () => {
  const dir = mkdtempSync(join(tmpdir(), "aliasmode-browser-install-no-env-"));
  dirs.push(dir);
  const binary = join(dir, "cache", "chrome");
  const sha256 = process.platform === "win32" ? CLOAKBROWSER_WINDOWS_X64_EXECUTABLE_SHA256 : "b".repeat(64);

  await expect(installCloakBrowser({
    cwd: dir,
    writeEnv: false,
    runInstaller: async () => ({ code: 0, output: `${binary}\n` }),
    exists: (path) => path === binary,
    hashFile: async () => sha256,
  })).resolves.toEqual({ path: binary, sha256 });

  expect(existsSync(join(dir, ".env"))).toBe(false);
});

test("Windows system tools start by full path, also when PATH has no System32", () => {
  const saved = process.env.SystemRoot;
  try {
    process.env.SystemRoot = "D:\\Win";
    expect(windowsSystemTool("curl.exe")).toBe("D:\\Win\\System32\\curl.exe");
    delete process.env.SystemRoot;
    expect(windowsSystemTool("tar.exe")).toBe("C:\\Windows\\System32\\tar.exe");
  } finally {
    if (saved === undefined) delete process.env.SystemRoot;
    else process.env.SystemRoot = saved;
  }
});

test("a cached file hash is read again only when the file changes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hash-cache-"));
  dirs.push(dir);
  const file = join(dir, "chrome");
  writeFileSync(file, "approved");
  let reads = 0;
  const hash = async (path: string) => { reads++; return readFileSync(path, "utf8"); };

  // A file changed in the last 2 s is never remembered.
  expect(await sha256FileCached(file, hash)).toBe("approved");
  expect(await sha256FileCached(file, hash)).toBe("approved");
  expect(reads).toBe(2);

  await Bun.sleep(2100);
  expect(await sha256FileCached(file, hash)).toBe("approved");
  expect(await sha256FileCached(file, hash)).toBe("approved");
  expect(reads).toBe(3);

  // An in-place write of the same size and a swapped file are both caught.
  writeFileSync(file, "swapped!");
  expect(await sha256FileCached(file, hash)).toBe("swapped!");
  writeFileSync(join(dir, "other"), "replaced");
  renameSync(join(dir, "other"), file);
  expect(await sha256FileCached(file, hash)).toBe("replaced");
  expect(reads).toBe(5);
}, 10_000);

test.skipIf(process.platform === "win32")("the program path on macOS stays its own beside a hard link of a running Chromium", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "aliasmode-program-path-")));
  dirs.push(dir);
  for (const folder of ["app", "clone"]) mkdirSync(join(dir, folder));
  const program = join(dir, "app", "Chromium");
  writeFileSync(program, "program");
  linkSync(program, join(dir, "clone", "Chromium"));
  readFileSync(join(dir, "clone", "Chromium"));
  symlinkSync(join(dir, "app"), join(dir, "linked"));
  symlinkSync(program, join(dir, "shortcut"));
  for (const path of [program, join(dir, "linked", "Chromium"), join(dir, "shortcut")]) {
    expect(realProgramPath(path, "darwin")).toBe(program);
  }
});
