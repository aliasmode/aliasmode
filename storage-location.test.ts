import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  detectCloudSyncFolder,
  getStorageInfo,
  isFatFilesystem,
  isNestedPath,
  isNetworkPath,
  migrateStorageDirectory,
  readStorageLocationConfig,
  resetStorageDirectory,
  resolveEffectiveStoragePaths,
  STORAGE_LOCATION_FILE,
  StorageMigrationError,
  validateStorageTarget,
  writeStorageLocationConfig,
} from "./storage-location.ts";
import { resolveDefaultStateRoot, resolveStateRoot, statePaths } from "./paths.ts";
import type { Launcher } from "./launcher.ts";
import { ProfileStore } from "./store.ts";
import { handleUiRequest } from "./ui.ts";

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function populateSampleState(root: string): void {
  mkdirSync(join(root, "profiles", "p1", "Default"), { recursive: true });
  mkdirSync(join(root, "cloud-cache", "profiles"), { recursive: true });
  mkdirSync(join(root, "extensions", "ext1"), { recursive: true });
  mkdirSync(join(root, "custom-scripts"), { recursive: true });
  mkdirSync(join(root, "schedules"), { recursive: true });
  mkdirSync(join(root, "agent"), { recursive: true });
  mkdirSync(join(root, "logs"), { recursive: true });
  mkdirSync(join(root, "browser"), { recursive: true });
  mkdirSync(join(root, "inbox"), { recursive: true });
  mkdirSync(join(root, "reports"), { recursive: true });
  mkdirSync(join(root, "runtimes", "chromium-159"), { recursive: true });
  mkdirSync(join(root, "credentials"), { recursive: true });

  writeFileSync(join(root, "profiles", "p1", "Default", "Preferences"), '{"ok":true}');
  writeFileSync(join(root, "profiles.sqlite"), "sqlite-main-bytes");
  writeFileSync(join(root, "profiles.sqlite-wal"), "wal-bytes");
  writeFileSync(join(root, "config.json"), '{"version":1,"mode":"local","localAnalytics":false}\n');
  writeFileSync(join(root, "shell.json"), '{"language":"en-US"}\n');
  writeFileSync(join(root, "extensions", "ext1", "manifest.json"), '{"name":"Ext"}');
  writeFileSync(join(root, "custom-scripts", "demo.js"), "console.log(1);\n");
  writeFileSync(join(root, "schedules", "jobs.json"), "[]");
  writeFileSync(join(root, "agent", "settings.json"), '{"source":"aliasmode"}');
  writeFileSync(join(root, "logs", "aliasmode-2026-12-20.log"), "boot ok\n");
  writeFileSync(join(root, "pending-sync.sqlite"), "pending");
  writeFileSync(join(root, "pending-sync.key"), "key-bytes");
  writeFileSync(join(root, ".operator-id"), "op-123");
  writeFileSync(join(root, "migration.json"), '{"done":true}');
  writeFileSync(join(root, "runtimes", "chromium-159", "chrome"), "binary-stub");
  writeFileSync(join(root, "credentials", "refresh-token"), "stay-in-default");
}

describe("storage-location pointer config", () => {
  test("reads null when absent and round-trips atomically", () => {
    const dir = makeTempDir("aliasmode-storage-cfg-");
    try {
      expect(readStorageLocationConfig(dir)).toBeNull();
      const customData = join(dir, "custom-data");
      const customRuntimes = join(dir, "custom-runtimes");
      const saved = writeStorageLocationConfig(dir, {
        version: 1,
        dataDir: customData,
        runtimesDir: customRuntimes,
      });
      expect(saved).toEqual({
        version: 1,
        dataDir: customData,
        runtimesDir: customRuntimes,
      });
      expect(readStorageLocationConfig(dir)).toEqual(saved);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("rejects malformed or unsupported pointer files", () => {
    const dir = makeTempDir("aliasmode-storage-bad-");
    try {
      writeFileSync(join(dir, STORAGE_LOCATION_FILE), '{"version":2,"dataDir":"/tmp/x"}');
      expect(() => readStorageLocationConfig(dir)).toThrow("unsupported storage-location.json version");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("storage path validation", () => {
  test("rejects empty, relative, identical, and nested paths", () => {
    const base = makeTempDir("aliasmode-validate-");
    const current = join(base, "current");
    mkdirSync(current, { recursive: true });
    try {
      expect(validateStorageTarget("", current, "data").ok).toBe(false);
      expect(validateStorageTarget("relative/folder", current, "data").ok).toBe(false);
      expect(validateStorageTarget(current, current, "data").ok).toBe(false);

      // Inside current root
      const inside = validateStorageTarget(join(current, "sub"), current, "data");
      expect(inside.ok).toBe(false);
      expect(inside.error).toContain("inside or contain");

      // Containing current root
      const parent = validateStorageTarget(base, current, "data");
      expect(parent.ok).toBe(false);
      expect(parent.error).toContain("inside or contain");

      // Sibling prefix must NOT be treated as nested
      const sibling = validateStorageTarget(join(base, "current-new"), current, "data");
      expect(sibling.ok).toBe(true);
      expect(existsSync(join(base, "current-new"))).toBe(false);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("isNestedPath handles separators and Windows case-insensitivity", () => {
    expect(isNestedPath("C:\\Data\\AliasMode", "c:/data/aliasmode/sub", "win32")).toBe(true);
    expect(isNestedPath("C:\\Data\\AliasMode", "C:\\Data\\AliasMode2", "win32")).toBe(false);
    expect(isNestedPath("/var/data", "/var/data/child", "linux")).toBe(true);
    expect(isNestedPath("/var/data", "/var/data2", "linux")).toBe(false);
  });

  test("detects UNC/network paths, cloud-sync folders, and FAT32/exFAT warnings", () => {
    expect(isNetworkPath("\\\\fileserver\\share\\aliasmode")).toBe(true);
    expect(isNetworkPath("//nas.local/profiles/aliasmode")).toBe(true);
    expect(isNetworkPath("/mnt/local-ssd/aliasmode")).toBe(false);

    expect(detectCloudSyncFolder("/Users/alice/OneDrive - Acme/AliasMode")).toBe("OneDrive");
    expect(detectCloudSyncFolder("C:\\Users\\alice\\Dropbox\\AliasMode")).toBe("Dropbox");
    expect(detectCloudSyncFolder("/Users/alice/Google Drive/My Drive/AliasMode")).toBe("Google Drive");
    expect(detectCloudSyncFolder("/Users/alice/Library/Mobile Documents/AliasMode")).toBe("iCloud Drive");
    expect(detectCloudSyncFolder("/mnt/d/AliasModeData")).toBeNull();

    expect(isFatFilesystem("vfat")).toBe(true);
    expect(isFatFilesystem("exfat")).toBe(true);
    expect(isFatFilesystem("ext4")).toBe(false);

    const unc = validateStorageTarget("\\\\server\\share\\aliasmode", "C:\\AliasMode", "data", {
      platform: "win32",
      probeWrite: false,
      filesystemType: "exfat",
    });
    expect(unc.ok).toBe(true);
    expect(unc.warnings.map((w) => w.code)).toEqual(["network_path", "fat_filesystem"]);

    const base = makeTempDir("aliasmode-cloud-warn-");
    const current = join(base, "current");
    const cloudDir = join(base, "OneDrive", "AliasMode");
    mkdirSync(current, { recursive: true });
    mkdirSync(cloudDir, { recursive: true });
    writeFileSync(join(cloudDir, "existing.txt"), "hi");
    try {
      const result = validateStorageTarget(cloudDir, current, "data", { filesystemType: "fat32" });
      expect(result.ok).toBe(true);
      expect(result.warnings.map((w) => w.code).sort()).toEqual([
        "cloud_sync",
        "fat_filesystem",
        "non_empty_target",
      ]);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("rejects regular files and unwritable target directories", () => {
    const base = makeTempDir("aliasmode-unwritable-");
    const current = join(base, "current");
    const fileTarget = join(base, "a-file");
    const readonlyTarget = join(base, "readonly");
    mkdirSync(current, { recursive: true });
    writeFileSync(fileTarget, "not a folder");
    mkdirSync(readonlyTarget, { recursive: true });
    try {
      const fileResult = validateStorageTarget(fileTarget, current, "data");
      expect(fileResult.ok).toBe(false);
      expect(fileResult.error).toContain("existing file");

      if (process.platform !== "win32" && typeof process.getuid === "function" && process.getuid() !== 0) {
        chmodSync(readonlyTarget, 0o555);
        const roResult = validateStorageTarget(readonlyTarget, current, "data");
        expect(roResult.ok).toBe(false);
        expect(roResult.error).toContain("not writable");
      }
    } finally {
      try { chmodSync(readonlyTarget, 0o755); } catch {}
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("storage migration and rollback", () => {
  test("refuses with 409 when any browser profile is running", async () => {
    const base = makeTempDir("aliasmode-mig-running-");
    const defaultRoot = join(base, "default");
    const target = join(base, "target");
    populateSampleState(defaultRoot);
    try {
      let caught: unknown = null;
      try {
        await migrateStorageDirectory({
          fromDir: defaultRoot,
          toDir: target,
          defaultStateRoot: defaultRoot,
          kind: "data",
          keepBackup: true,
          hasRunningBrowsers: () => true,
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(StorageMigrationError);
      expect((caught as StorageMigrationError).status).toBe(409);
      expect(existsSync(target)).toBe(false);
      expect(readStorageLocationConfig(defaultRoot)).toBeNull();
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("migrates data with verification and keeps backup when keepBackup is true", async () => {
    const base = makeTempDir("aliasmode-mig-keep-");
    const defaultRoot = join(base, "default");
    const target = join(base, "target");
    populateSampleState(defaultRoot);
    try {
      const result = await migrateStorageDirectory({
        fromDir: defaultRoot,
        toDir: target,
        defaultStateRoot: defaultRoot,
        kind: "data",
        keepBackup: true,
        hasRunningBrowsers: () => false,
      });
      expect(result.ok).toBe(true);
      expect(result.copiedFiles).toBeGreaterThanOrEqual(15);
      expect(result.copiedBytes).toBeGreaterThan(0);
      expect(result.restartRequired).toBe(true);

      // Target has migrated files including runtimes
      expect(readFileSync(join(target, "profiles", "p1", "Default", "Preferences"), "utf8")).toBe('{"ok":true}');
      expect(readFileSync(join(target, "profiles.sqlite"), "utf8")).toBe("sqlite-main-bytes");
      expect(readFileSync(join(target, "runtimes", "chromium-159", "chrome"), "utf8")).toBe("binary-stub");
      expect(readFileSync(join(target, "custom-scripts", "demo.js"), "utf8")).toBe("console.log(1);\n");
      // Credentials stay in defaultRoot and are NOT copied to target
      expect(existsSync(join(target, "credentials"))).toBe(false);
      expect(existsSync(join(defaultRoot, "credentials", "refresh-token"))).toBe(true);

      // Source backup remains intact
      expect(existsSync(join(defaultRoot, "profiles.sqlite"))).toBe(true);
      expect(existsSync(join(defaultRoot, "profiles", "p1", "Default", "Preferences"))).toBe(true);

      // Pointer written atomically
      expect(readStorageLocationConfig(defaultRoot)).toEqual({
        version: 1,
        dataDir: resolve(target),
      });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("removes source entries after commit when keepBackup is false while preserving default pointer & credentials", async () => {
    const base = makeTempDir("aliasmode-mig-clean-");
    const defaultRoot = join(base, "default");
    const target = join(base, "target");
    populateSampleState(defaultRoot);
    try {
      const result = await migrateStorageDirectory({
        fromDir: defaultRoot,
        toDir: target,
        defaultStateRoot: defaultRoot,
        kind: "data",
        keepBackup: false,
        hasRunningBrowsers: () => false,
      });
      expect(result.ok).toBe(true);

      // Target has files
      expect(existsSync(join(target, "profiles.sqlite"))).toBe(true);
      expect(existsSync(join(target, "config.json"))).toBe(true);

      // Migrated entries removed from source
      expect(existsSync(join(defaultRoot, "profiles.sqlite"))).toBe(false);
      expect(existsSync(join(defaultRoot, "profiles"))).toBe(false);
      expect(existsSync(join(defaultRoot, "config.json"))).toBe(false);

      // Pointer file and credentials remain safe in defaultRoot!
      expect(readStorageLocationConfig(defaultRoot)).toEqual({
        version: 1,
        dataDir: resolve(target),
      });
      expect(readFileSync(join(defaultRoot, "credentials", "refresh-token"), "utf8")).toBe("stay-in-default");
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("rolls back target and leaves pointer untouched on copy or verification failure", async () => {
    const base = makeTempDir("aliasmode-mig-rollback-");
    const defaultRoot = join(base, "default");
    const targetCopyFail = join(base, "target-copy-fail");
    const targetVerifyFail = join(base, "target-verify-fail");
    populateSampleState(defaultRoot);
    try {
      // 1. Failure mid-copy
      let copyCount = 0;
      await expect(
        migrateStorageDirectory({
          fromDir: defaultRoot,
          toDir: targetCopyFail,
          defaultStateRoot: defaultRoot,
          kind: "data",
          keepBackup: false,
          hasRunningBrowsers: () => false,
          _hooks: {
            onCopyFile: () => {
              copyCount++;
              if (copyCount === 3) throw new Error("simulated disk I/O error");
            },
          },
        }),
      ).rejects.toThrow("simulated disk I/O error");
      expect(existsSync(targetCopyFail)).toBe(false);
      expect(readStorageLocationConfig(defaultRoot)).toBeNull();
      expect(existsSync(join(defaultRoot, "profiles.sqlite"))).toBe(true);

      // 2. Verification mismatch
      await expect(
        migrateStorageDirectory({
          fromDir: defaultRoot,
          toDir: targetVerifyFail,
          defaultStateRoot: defaultRoot,
          kind: "data",
          keepBackup: false,
          hasRunningBrowsers: () => false,
          _hooks: {
            onBeforeVerify: () => {
              writeFileSync(join(targetVerifyFail, "profiles.sqlite"), "corrupted-short");
            },
          },
        }),
      ).rejects.toThrow("Migration verification failed");
      expect(existsSync(targetVerifyFail)).toBe(false);
      expect(readStorageLocationConfig(defaultRoot)).toBeNull();
      expect(existsSync(join(defaultRoot, "profiles.sqlite"))).toBe(true);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("migrates runtimes separately without moving runtimes twice", async () => {
    const base = makeTempDir("aliasmode-mig-runtimes-");
    const defaultRoot = join(base, "default");
    const dataTarget = join(base, "data-drive");
    const runtimesTarget = join(base, "fast-ssd-runtimes");
    populateSampleState(defaultRoot);
    try {
      await migrateStorageDirectory({
        fromDir: defaultRoot,
        toDir: dataTarget,
        defaultStateRoot: defaultRoot,
        kind: "data",
        keepBackup: true,
        hasRunningBrowsers: () => false,
        hasSeparateRuntimesDir: true,
      });
      expect(existsSync(join(dataTarget, "runtimes"))).toBe(false);

      await migrateStorageDirectory({
        fromDir: join(defaultRoot, "runtimes"),
        toDir: runtimesTarget,
        defaultStateRoot: defaultRoot,
        kind: "runtimes",
        keepBackup: true,
        hasRunningBrowsers: () => false,
      });
      expect(readFileSync(join(runtimesTarget, "chromium-159", "chrome"), "utf8")).toBe("binary-stub");
      expect(readStorageLocationConfig(defaultRoot)).toEqual({
        version: 1,
        dataDir: resolve(dataTarget),
        runtimesDir: resolve(runtimesTarget),
      });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("startup resolution, fallback, and UI API routes", () => {
  test("falls back safely with warning when configured custom dir is missing", () => {
    const base = makeTempDir("aliasmode-fallback-");
    const defaultRoot = join(base, "default");
    const missingData = join(base, "disconnected-drive", "aliasmode");
    const missingRuntimes = join(base, "disconnected-drive", "runtimes");
    mkdirSync(defaultRoot, { recursive: true });
    writeStorageLocationConfig(defaultRoot, {
      version: 1,
      dataDir: missingData,
      runtimesDir: missingRuntimes,
    });
    try {
      const resolved = resolveEffectiveStoragePaths({ defaultStateRoot: defaultRoot, env: {} });
      expect(resolved.activeDataDir).toBe(resolve(defaultRoot));
      expect(resolved.activeRuntimesDir).toBe(resolve(defaultRoot, "runtimes"));
      expect(resolved.customDataDir).toBe(false);
      expect(resolved.customRuntimesDir).toBe(false);
      expect(existsSync(missingData)).toBe(false);
      expect(resolved.warning).toContain(missingData);
      expect(resolved.warning).toContain(missingRuntimes);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("honors ALIASMODE_DATA_DIR and ALIASMODE_RUNTIMES_DIR env overrides", () => {
    const base = makeTempDir("aliasmode-env-override-");
    const defaultRoot = join(base, "default");
    const envData = join(base, "env-data");
    const envRuntimes = join(base, "env-runtimes");
    mkdirSync(defaultRoot, { recursive: true });
    try {
      expect(resolveStateRoot([], { ALIASMODE_DATA_DIR: envData }, base)).toBe(resolve(envData));
      expect(resolveDefaultStateRoot(["--default-state-root", defaultRoot], {}, base)).toBe(resolve(defaultRoot));

      const resolved = resolveEffectiveStoragePaths({
        defaultStateRoot: defaultRoot,
        env: {
          ALIASMODE_DATA_DIR: envData,
          ALIASMODE_RUNTIMES_DIR: envRuntimes,
        },
      });
      expect(resolved.activeDataDir).toBe(resolve(envData));
      expect(resolved.activeRuntimesDir).toBe(resolve(envRuntimes));
      expect(resolved.customDataDir).toBe(true);
      expect(resolved.customRuntimesDir).toBe(true);
      expect(resolved.warning).toBeNull();
      expect(statePaths(resolved.activeDataDir, resolved.activeRuntimesDir).runtimes).toBe(resolve(envRuntimes));
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("UI /ui/api/storage endpoints report info, validate, migrate, block when running, and reset", async () => {
    const base = makeTempDir("aliasmode-ui-storage-");
    const defaultRoot = join(base, "default");
    const targetData = join(base, "moved-data");
    populateSampleState(defaultRoot);
    const paths = statePaths(defaultRoot);
    const store = new ProfileStore(join(base, "test.sqlite"));
    const storageContext = {
      defaultDataDir: defaultRoot,
      activeDataDir: defaultRoot,
      activeRuntimesDir: paths.runtimes,
      warning: null,
    };
    const fakeLauncher = {} as unknown as Launcher;
    const call = (req: Request) =>
      handleUiRequest(req, fakeLauncher, store, null, { paths, storage: storageContext });

    try {
      // GET /ui/api/storage
      const infoRes = await call(new Request("http://127.0.0.1:50400/ui/api/storage"));
      expect(infoRes?.status).toBe(200);
      const infoBody = await infoRes!.json();
      expect(infoBody.ok).toBe(true);
      expect(infoBody.activeDataDir).toBe(resolve(defaultRoot));
      expect(infoBody.customDataDir).toBe(false);
      expect(infoBody.dataDirSizeBytes).toBeGreaterThan(0);
      expect(infoBody.runtimesDirSizeBytes).toBeGreaterThan(0);

      // POST /ui/api/storage/validate
      const valRes = await call(new Request("http://127.0.0.1:50400/ui/api/storage/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://127.0.0.1:50400" },
        body: JSON.stringify({ path: targetData, kind: "data" }),
      }));
      expect(valRes?.status).toBe(200);
      const valBody = await valRes!.json();
      expect(valBody.validation.ok).toBe(true);

      // POST /ui/api/storage/migrate blocked with 409 while a profile is running
      store.upsertProfile({
        id: "p1",
        accId: "acc-1",
        name: "Running profile",
        group: "",
        username: "",
        password: "",
        twofa: "",
        ua: "Mozilla/5.0",
        proxy: null,
        timezone: "UTC",
        screenWidth: 1920,
        screenHeight: 1080,
        cookies: [],
        seeded: false,
        fingerprintSeed: 1,
      });
      store.recordLaunch({
        profileId: "p1",
        pid: 99999,
        debugPort: 9222,
        ws: "ws://127.0.0.1:9222",
        startedAt: Date.now(),
        binaryPath: "/fake/chrome",
      });

      const blockedRes = await call(new Request("http://127.0.0.1:50400/ui/api/storage/migrate", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://127.0.0.1:50400" },
        body: JSON.stringify({ dataDir: targetData, keepBackup: true }),
      }));
      expect(blockedRes?.status).toBe(409);

      // Close running profile and migrate
      store.clearLaunch("p1");
      const migRes = await call(new Request("http://127.0.0.1:50400/ui/api/storage/migrate", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://127.0.0.1:50400" },
        body: JSON.stringify({ dataDir: targetData, keepBackup: true }),
      }));
      expect(migRes?.status).toBe(200);
      const migBody = await migRes!.json();
      expect(migBody.ok).toBe(true);
      expect(migBody.restartRequired).toBe(true);
      expect(migBody.storage.restartRequired).toBe(true);
      expect(readStorageLocationConfig(defaultRoot)?.dataDir).toBe(resolve(targetData));

      // Reset to default
      const resetRes = await call(new Request("http://127.0.0.1:50400/ui/api/storage/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://127.0.0.1:50400" },
        body: JSON.stringify({ kind: "all" }),
      }));
      expect(resetRes?.status).toBe(200);
      const resetBody = await resetRes!.json();
      expect(resetBody.ok).toBe(true);
      expect(readStorageLocationConfig(defaultRoot)?.dataDir).toBeUndefined();
      expect(getStorageInfo(storageContext, 0).configuredDataDir).toBeNull();
    } finally {
      store.close();
      rmSync(base, { recursive: true, force: true });
    }
  });
});
