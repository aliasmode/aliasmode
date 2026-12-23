import { randomBytes } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

export const STORAGE_LOCATION_FILE = "storage-location.json";
export type StorageKind = "data" | "runtimes";

export interface StorageLocationConfig {
  version: 1;
  dataDir?: string;
  runtimesDir?: string;
}

export type StorageWarningCode =
  | "network_path"
  | "cloud_sync"
  | "fat_filesystem"
  | "non_empty_target";

export interface StorageWarning {
  code: StorageWarningCode;
  message: string;
}

export interface StorageValidationResult {
  ok: boolean;
  normalizedPath: string;
  error?: string;
  warnings: StorageWarning[];
  freeBytes: number | null;
}

export interface StorageRuntimeContext {
  defaultDataDir: string;
  activeDataDir: string;
  activeRuntimesDir: string;
  warning: string | null;
  envOverrides?: {
    dataDir: boolean;
    runtimesDir: boolean;
  };
}

export interface StorageInfo {
  defaultDataDir: string;
  activeDataDir: string;
  customDataDir: boolean;
  configuredDataDir: string | null;
  defaultRuntimesDir: string;
  activeRuntimesDir: string;
  customRuntimesDir: boolean;
  configuredRuntimesDir: string | null;
  envOverrides: {
    dataDir: boolean;
    runtimesDir: boolean;
  };
  warning: string | null;
  dataDirSizeBytes: number;
  runtimesDirSizeBytes: number;
  dataFreeBytes: number | null;
  runtimesFreeBytes: number | null;
  runningBrowsers: number;
  restartRequired: boolean;
}

export interface StorageMigrationHooks {
  onCopyFile?: (src: string, dest: string) => void;
  onBeforeVerify?: () => void;
  onWritePointer?: (path: string, config: StorageLocationConfig) => void;
}

export interface MigrateStorageOptions {
  fromDir: string;
  toDir: string;
  defaultStateRoot: string;
  kind: StorageKind;
  keepBackup: boolean;
  hasRunningBrowsers: () => boolean;
  hasSeparateRuntimesDir?: boolean;
  /** Test hooks for deterministic fault injection. */
  _hooks?: StorageMigrationHooks;
}

export interface MigrateStorageResult {
  ok: true;
  fromDir: string;
  toDir: string;
  kind: StorageKind;
  copiedFiles: number;
  copiedBytes: number;
  keepBackup: boolean;
  config: StorageLocationConfig;
  restartRequired: true;
}

export interface ResetStorageOptions {
  defaultStateRoot: string;
  activeDataDir: string;
  activeRuntimesDir: string;
  kind: StorageKind | "all";
  keepBackup?: boolean;
  migrate?: boolean;
  hasRunningBrowsers: () => boolean;
}

export class StorageMigrationError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "StorageMigrationError";
    this.status = status;
  }
}

export const DATA_MIGRATION_ENTRIES = [
  "profiles",
  "profiles.sqlite",
  "profiles.sqlite-wal",
  "profiles.sqlite-shm",
  "cloud-cache",
  "extensions",
  "custom-scripts",
  "schedules",
  "agent",
  "logs",
  "config.json",
  "shell.json",
  "pending-sync.sqlite",
  "pending-sync.sqlite-wal",
  "pending-sync.sqlite-shm",
  "pending-sync.key",
  "local-api-key.json",
  "browser",
  "inbox",
  "reports",
  ".operator-id",
  "migration.json",
] as const;

const IGNORED_ENTRIES: Record<string, true> = {
  ".DS_Store": true,
  "Thumbs.db": true,
};
const PROBE_PREFIX = ".aliasmode-write-probe-";

export function storageLocationPath(defaultStateRoot: string): string {
  return resolve(defaultStateRoot, STORAGE_LOCATION_FILE);
}

export function isAbsolutePath(value: string, platform: NodeJS.Platform = process.platform): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (platform === "win32") {
    return /^[A-Za-z]:[\\/]/.test(trimmed) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(trimmed);
  }
  return trimmed.startsWith("/") || isAbsolute(trimmed);
}

export function isNetworkPath(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^\\\\\?\\UNC\\/i.test(trimmed)) return true;
  if (/^\\\\[^\\/]+[\\/][^\\/]+/.test(trimmed)) return true;
  if (/^\/\/[^\\/]+[\\/][^\\/]+/.test(trimmed)) return true;
  if (/^(smb|nfs|afp):\/\//i.test(trimmed)) return true;
  if (/^\/run\/user\/\d+\/gvfs(\/|$)/i.test(trimmed) || /\/\.gvfs(\/|$)/i.test(trimmed)) return true;
  if (/^\/net(\/|$)/.test(trimmed)) return true;
  return false;
}

const CLOUD_SYNC_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  { name: "OneDrive", pattern: /^onedrive(?:\s*[-–—].*)?$/i },
  { name: "Dropbox", pattern: /^dropbox(?:\s*\(.*\))?$/i },
  { name: "Google Drive", pattern: /^(?:google\s*drive|my\s*drive|shared\s*drives)$/i },
  { name: "iCloud Drive", pattern: /^(?:icloud\s*drive|mobile\s*documents|com~apple~clouddocs)$/i },
  { name: "Box", pattern: /^box(?:\s*sync)?$/i },
  { name: "pCloud", pattern: /^pcloud\s*drive$/i },
  { name: "Nextcloud", pattern: /^nextcloud$/i },
  { name: "ownCloud", pattern: /^owncloud$/i },
  { name: "Yandex.Disk", pattern: /^yandex\.?disk$/i },
];

export function detectCloudSyncFolder(value: string): string | null {
  const segments = value
    .trim()
    .split(/[\\/]+/)
    .map((segment) => segment.trim())
    .filter(Boolean);
  for (const segment of segments) {
    for (const rule of CLOUD_SYNC_PATTERNS) {
      if (rule.pattern.test(segment)) return rule.name;
    }
  }
  return null;
}

export function isFatFilesystem(fsType: string | null | undefined): boolean {
  if (!fsType) return false;
  return /^(?:vfat|msdos|fat|fat16|fat32|exfat)$/i.test(fsType.trim());
}

export function detectFilesystemType(
  targetPath: string,
  platform: NodeJS.Platform = process.platform,
): string | null {
  if (platform !== "linux") return null;
  try {
    const resolved = resolve(targetPath);
    const mounts = readFileSync("/proc/mounts", "utf8");
    let bestMount = "";
    let bestType: string | null = null;
    for (const line of mounts.split("\n")) {
      if (!line.trim()) continue;
      const parts = line.split(" ");
      if (parts.length < 3) continue;
      const mountPoint = parts[1]!.replace(/\\040/g, " ").replace(/\\011/g, "\t");
      const fsType = parts[2]!;
      const matches = mountPoint === "/"
        ? resolved.startsWith("/")
        : resolved === mountPoint || resolved.startsWith(`${mountPoint}/`);
      if (matches && mountPoint.length > bestMount.length) {
        bestMount = mountPoint;
        bestType = fsType;
      }
    }
    return bestType;
  } catch {
    return null;
  }
}

function normalizeComparable(value: string, platform: NodeJS.Platform): string {
  const slashNorm = value.trim().replace(/[\\/]+/g, "/");
  let cleaned = slashNorm;
  // Preserve root slash ("/" or "C:/") and UNC prefix ("//server/share").
  if (cleaned.length > 1 && !/^[A-Za-z]:\/$/.test(cleaned)) {
    cleaned = cleaned.replace(/\/+$/, "");
  }
  if (platform === "win32" || platform === "darwin") {
    cleaned = cleaned.toLowerCase();
  }
  return cleaned;
}

export function sameNormalizedPath(
  left: string,
  right: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return normalizeComparable(left, platform) === normalizeComparable(right, platform);
}

/** True when `a` and `b` are equal, `a` is inside `b`, or `b` is inside `a`. */
export function isNestedPath(
  a: string,
  b: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const normA = normalizeComparable(a, platform);
  const normB = normalizeComparable(b, platform);
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  const prefixA = normA.endsWith("/") ? normA : `${normA}/`;
  const prefixB = normB.endsWith("/") ? normB : `${normB}/`;
  return normA.startsWith(prefixB) || normB.startsWith(prefixA);
}

export function parseStorageLocationConfig(value: unknown): StorageLocationConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("storage-location.json must be an object");
  }
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1) {
    throw new Error("unsupported storage-location.json version");
  }
  const config: StorageLocationConfig = { version: 1 };
  if (raw.dataDir !== undefined) {
    if (typeof raw.dataDir !== "string" || !raw.dataDir.trim()) {
      throw new Error("storage-location.json dataDir must be a non-empty string");
    }
    config.dataDir = raw.dataDir.trim();
  }
  if (raw.runtimesDir !== undefined) {
    if (typeof raw.runtimesDir !== "string" || !raw.runtimesDir.trim()) {
      throw new Error("storage-location.json runtimesDir must be a non-empty string");
    }
    config.runtimesDir = raw.runtimesDir.trim();
  }
  return config;
}

export function readStorageLocationConfig(defaultStateRoot: string): StorageLocationConfig | null {
  const path = storageLocationPath(defaultStateRoot);
  if (!existsSync(path)) return null;
  return parseStorageLocationConfig(JSON.parse(readFileSync(path, "utf8")));
}

export function writeStorageLocationConfig(
  defaultStateRoot: string,
  config: StorageLocationConfig,
): StorageLocationConfig {
  const normalized = parseStorageLocationConfig(config);
  const path = storageLocationPath(defaultStateRoot);
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(temp, `${JSON.stringify(normalized, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    renameSync(temp, path);
  } catch (error) {
    try { rmSync(temp, { force: true }); } catch {}
    throw error;
  }
  return normalized;
}

function probeWritable(dir: string): { ok: true } | { ok: false; reason: string } {
  const probe = join(dir, `${PROBE_PREFIX}${process.pid}-${randomBytes(4).toString("hex")}`);
  try {
    writeFileSync(probe, "ok", { encoding: "utf8", flag: "wx" });
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  } finally {
    try { rmSync(probe, { force: true }); } catch {}
  }
}

function nearestExistingAncestor(target: string): string | null {
  let cursor = resolve(target);
  while (true) {
    if (existsSync(cursor)) return cursor;
    const parent = dirname(cursor);
    if (parent === cursor) return null;
    cursor = parent;
  }
}

export function pathFreeBytes(target: string): number | null {
  try {
    const ancestor = nearestExistingAncestor(target);
    if (!ancestor) return null;
    const stats = statfsSync(ancestor);
    const bytes = Number(stats.bavail) * Number(stats.bsize);
    return Number.isFinite(bytes) && bytes >= 0 ? bytes : null;
  } catch {
    return null;
  }
}

export function validateStorageTarget(
  targetPath: string,
  currentRoot: string,
  _kind: StorageKind,
  options: {
    platform?: NodeJS.Platform;
    probeWrite?: boolean;
    filesystemType?: string | null;
  } = {},
): StorageValidationResult {
  const platform = options.platform ?? process.platform;
  const trimmed = targetPath.trim();
  const warnings: StorageWarning[] = [];

  if (!trimmed) {
    return { ok: false, normalizedPath: "", error: "Storage path is required.", warnings, freeBytes: null };
  }
  if (/[\0\r\n]/.test(trimmed)) {
    return { ok: false, normalizedPath: trimmed, error: "Storage path contains invalid control characters.", warnings, freeBytes: null };
  }
  if (!isAbsolutePath(trimmed, platform)) {
    return { ok: false, normalizedPath: trimmed, error: "Storage path must be an absolute path.", warnings, freeBytes: null };
  }

  const normalizedPath = platform === process.platform ? resolve(trimmed) : trimmed;
  const normalizedCurrent = platform === process.platform ? resolve(currentRoot) : currentRoot.trim();

  if (sameNormalizedPath(normalizedPath, normalizedCurrent, platform)) {
    return {
      ok: false,
      normalizedPath,
      error: "Target path is already the active directory.",
      warnings,
      freeBytes: null,
    };
  }

  if (isNestedPath(normalizedPath, normalizedCurrent, platform)) {
    return {
      ok: false,
      normalizedPath,
      error: "Target path cannot be inside or contain the current directory.",
      warnings,
      freeBytes: null,
    };
  }

  if (isNetworkPath(trimmed)) {
    warnings.push({
      code: "network_path",
      message: "Network or shared drives can cause database corruption and slow browser startup.",
    });
  }

  const cloudService = detectCloudSyncFolder(trimmed);
  if (cloudService) {
    warnings.push({
      code: "cloud_sync",
      message: `Cloud-synced folder detected (${cloudService}). Syncing active browser profiles and SQLite databases can lock or corrupt data.`,
    });
  }

  const fsType = options.filesystemType !== undefined
    ? options.filesystemType
    : detectFilesystemType(normalizedPath, platform);
  if (isFatFilesystem(fsType)) {
    warnings.push({
      code: "fat_filesystem",
      message: `Target drive uses ${fsType}. FAT32/exFAT filesystems can break file permissions or large profile files.`,
    });
  }

  if (options.probeWrite === false) {
    return { ok: true, normalizedPath, warnings, freeBytes: null };
  }

  let probeDir: string;
  if (existsSync(normalizedPath)) {
    let stats;
    try {
      stats = statSync(normalizedPath);
    } catch {
      return { ok: false, normalizedPath, error: "Target path cannot be accessed.", warnings, freeBytes: null };
    }
    if (!stats.isDirectory()) {
      return { ok: false, normalizedPath, error: "Target path points to an existing file, not a folder.", warnings, freeBytes: null };
    }
    try {
      const entries = readdirSync(normalizedPath).filter(
        (name) => !IGNORED_ENTRIES[name] && !name.startsWith(PROBE_PREFIX),
      );
      if (entries.length > 0) {
        warnings.push({
          code: "non_empty_target",
          message: "Target folder is not empty. Existing files with matching names may be overwritten.",
        });
      }
    } catch {
      return { ok: false, normalizedPath, error: "Target folder cannot be read.", warnings, freeBytes: null };
    }
    probeDir = normalizedPath;
  } else {
    const ancestor = nearestExistingAncestor(normalizedPath);
    if (!ancestor) {
      return { ok: false, normalizedPath, error: "Target drive or parent folder does not exist.", warnings, freeBytes: null };
    }
    let ancestorStats;
    try {
      ancestorStats = statSync(ancestor);
    } catch {
      return { ok: false, normalizedPath, error: "Parent folder cannot be accessed.", warnings, freeBytes: null };
    }
    if (!ancestorStats.isDirectory()) {
      return { ok: false, normalizedPath, error: "A parent in the target path is a file, not a folder.", warnings, freeBytes: null };
    }
    probeDir = ancestor;
  }

  const probe = probeWritable(probeDir);
  if (!probe.ok) {
    return {
      ok: false,
      normalizedPath,
      error: "Target location is not writable.",
      warnings,
      freeBytes: pathFreeBytes(probeDir),
    };
  }

  return {
    ok: true,
    normalizedPath,
    warnings,
    freeBytes: pathFreeBytes(probeDir),
  };
}

interface TreeStats {
  files: number;
  bytes: number;
}

function measureEntry(entryPath: string): TreeStats {
  const stats = lstatSync(entryPath);
  if (stats.isSymbolicLink()) {
    return { files: 1, bytes: 0 };
  }
  if (stats.isFile()) {
    return { files: 1, bytes: stats.size };
  }
  if (!stats.isDirectory()) {
    return { files: 0, bytes: 0 };
  }
  let files = 0;
  let bytes = 0;
  for (const name of readdirSync(entryPath)) {
    if (name.startsWith(PROBE_PREFIX)) continue;
    const child = measureEntry(join(entryPath, name));
    files += child.files;
    bytes += child.bytes;
  }
  return { files, bytes };
}

export function directorySizeBytes(rootDir: string, excludeNames: Readonly<Record<string, true>> = {}): number {
  if (!existsSync(rootDir)) return 0;
  try {
    let total = 0;
    for (const name of readdirSync(rootDir)) {
      if (excludeNames[name] || name.startsWith(PROBE_PREFIX)) continue;
      try {
        total += measureEntry(join(rootDir, name)).bytes;
      } catch {
        // Ignore unreadable/vanished transient files while estimating size.
      }
    }
    return total;
  } catch {
    return 0;
  }
}

function copyEntryRecursive(
  src: string,
  dest: string,
  hooks?: StorageMigrationHooks,
): void {
  const stats = lstatSync(src);
  if (stats.isSymbolicLink()) {
    const linkTarget = readlinkSync(src);
    if (existsSync(dest)) rmSync(dest, { recursive: true, force: true });
    symlinkSync(linkTarget, dest);
    return;
  }
  if (stats.isDirectory()) {
    mkdirSync(dest, { recursive: true });
    for (const name of readdirSync(src)) {
      if (name.startsWith(PROBE_PREFIX)) continue;
      copyEntryRecursive(join(src, name), join(dest, name), hooks);
    }
    return;
  }
  if (stats.isFile()) {
    hooks?.onCopyFile?.(src, dest);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    try {
      chmodSync(dest, stats.mode);
    } catch {
      // Best effort on filesystems that do not support POSIX modes.
    }
  }
}

function entriesToMigrate(fromDir: string, kind: StorageKind, hasSeparateRuntimesDir: boolean): string[] {
  if (!existsSync(fromDir)) return [];
  if (kind === "runtimes") {
    return readdirSync(fromDir).filter((name) => !IGNORED_ENTRIES[name] && !name.startsWith(PROBE_PREFIX));
  }
  const candidates: string[] = [...DATA_MIGRATION_ENTRIES];
  if (!hasSeparateRuntimesDir) candidates.push("runtimes");
  return candidates.filter((name) => existsSync(join(fromDir, name)));
}

export async function migrateStorageDirectory(
  options: MigrateStorageOptions,
): Promise<MigrateStorageResult> {
  if (options.hasRunningBrowsers()) {
    throw new StorageMigrationError(
      "Close all running browser profiles before changing the storage directory.",
      409,
    );
  }

  const fromDir = resolve(options.fromDir);
  const defaultStateRoot = resolve(options.defaultStateRoot);
  const validation = validateStorageTarget(options.toDir, fromDir, options.kind);
  if (!validation.ok) {
    throw new StorageMigrationError(validation.error ?? "Invalid storage target.", 400);
  }
  const toDir = validation.normalizedPath;

  const existingConfig = safeReadPointerForEdit(defaultStateRoot);
  const hasSeparateRuntimesDir = options.hasSeparateRuntimesDir ?? Boolean(existingConfig.runtimesDir);
  const entries = entriesToMigrate(fromDir, options.kind, hasSeparateRuntimesDir);

  let expectedFiles = 0;
  let expectedBytes = 0;
  for (const name of entries) {
    const stats = measureEntry(join(fromDir, name));
    expectedFiles += stats.files;
    expectedBytes += stats.bytes;
  }

  if (validation.freeBytes !== null && expectedBytes > validation.freeBytes) {
    throw new StorageMigrationError("Not enough free disk space at the target location.", 400);
  }

  const targetExisted = existsSync(toDir);
  const createdTopLevel: string[] = [];

  try {
    mkdirSync(toDir, { recursive: true });
    for (const name of entries) {
      const destPath = join(toDir, name);
      if (!existsSync(destPath)) createdTopLevel.push(destPath);
      copyEntryRecursive(join(fromDir, name), destPath, options._hooks);
    }

    options._hooks?.onBeforeVerify?.();

    // Verify copied files (count + total bytes) match source before committing pointer.
    let copiedFiles = 0;
    let copiedBytes = 0;
    for (const name of entries) {
      const destPath = join(toDir, name);
      if (!existsSync(destPath)) {
        throw new StorageMigrationError(`Migration verification failed: missing "${name}" in target directory.`, 500);
      }
      const stats = measureEntry(destPath);
      copiedFiles += stats.files;
      copiedBytes += stats.bytes;
    }

    if (copiedFiles !== expectedFiles || copiedBytes !== expectedBytes) {
      throw new StorageMigrationError(
        `Migration verification failed: copied ${copiedFiles} files (${copiedBytes} bytes), expected ${expectedFiles} files (${expectedBytes} bytes).`,
        500,
      );
    }

    const nextConfig: StorageLocationConfig = { ...existingConfig, version: 1 };
    if (options.kind === "data") {
      if (sameNormalizedPath(toDir, defaultStateRoot)) {
        delete nextConfig.dataDir;
      } else {
        nextConfig.dataDir = toDir;
      }
    } else {
      const effectiveDataDir = nextConfig.dataDir ? resolve(nextConfig.dataDir) : defaultStateRoot;
      if (sameNormalizedPath(toDir, join(effectiveDataDir, "runtimes"))) {
        delete nextConfig.runtimesDir;
      } else {
        nextConfig.runtimesDir = toDir;
      }
    }

    if (options._hooks?.onWritePointer) {
      options._hooks.onWritePointer(storageLocationPath(defaultStateRoot), nextConfig);
    } else {
      writeStorageLocationConfig(defaultStateRoot, nextConfig);
    }

    if (!options.keepBackup) {
      // Remove only migrated source entries — never remove fromDir itself or defaultStateRoot files
      // like storage-location.json or credentials/.
      for (const name of entries) {
        try {
          rmSync(join(fromDir, name), { recursive: true, force: true });
        } catch {
          // Best-effort cleanup: on Windows an open SQLite handle may remain until restart.
        }
      }
    }

    return {
      ok: true,
      fromDir,
      toDir,
      kind: options.kind,
      copiedFiles,
      copiedBytes,
      keepBackup: options.keepBackup,
      config: nextConfig,
      restartRequired: true,
    };
  } catch (error) {
    // Rollback: remove partial target entries created by this migration and leave pointer untouched.
    for (const created of createdTopLevel) {
      try {
        rmSync(created, { recursive: true, force: true });
      } catch {}
    }
    if (!targetExisted) {
      try {
        rmSync(toDir, { recursive: true, force: true });
      } catch {}
    }
    throw error;
  }
}

export async function resetStorageDirectory(options: ResetStorageOptions): Promise<{
  ok: true;
  config: StorageLocationConfig;
  restartRequired: true;
}> {
  if (options.hasRunningBrowsers()) {
    throw new StorageMigrationError(
      "Close all running browser profiles before changing the storage directory.",
      409,
    );
  }
  const defaultStateRoot = resolve(options.defaultStateRoot);
  const activeDataDir = resolve(options.activeDataDir);
  const activeRuntimesDir = resolve(options.activeRuntimesDir);

  if (options.migrate) {
    if ((options.kind === "data" || options.kind === "all") && !sameNormalizedPath(activeDataDir, defaultStateRoot)) {
      await migrateStorageDirectory({
        fromDir: activeDataDir,
        toDir: defaultStateRoot,
        defaultStateRoot,
        kind: "data",
        keepBackup: options.keepBackup ?? true,
        hasRunningBrowsers: options.hasRunningBrowsers,
      });
    }
    const defaultRuntimes = join(defaultStateRoot, "runtimes");
    if ((options.kind === "runtimes" || options.kind === "all") && !sameNormalizedPath(activeRuntimesDir, defaultRuntimes)) {
      await migrateStorageDirectory({
        fromDir: activeRuntimesDir,
        toDir: defaultRuntimes,
        defaultStateRoot,
        kind: "runtimes",
        keepBackup: options.keepBackup ?? true,
        hasRunningBrowsers: options.hasRunningBrowsers,
      });
    }
  }

  const current = safeReadPointerForEdit(defaultStateRoot);
  const next: StorageLocationConfig = { ...current, version: 1 };
  if (options.kind === "data" || options.kind === "all") delete next.dataDir;
  if (options.kind === "runtimes" || options.kind === "all") delete next.runtimesDir;
  const saved = writeStorageLocationConfig(defaultStateRoot, next);
  return { ok: true, config: saved, restartRequired: true };
}

function safeReadPointerForEdit(defaultStateRoot: string): StorageLocationConfig {
  try {
    return readStorageLocationConfig(defaultStateRoot) ?? { version: 1 };
  } catch {
    return { version: 1 };
  }
}

export interface ResolveEffectiveStorageOptions {
  defaultStateRoot: string;
  explicitStateRoot?: string;
  env?: Record<string, string | undefined>;
}

export interface EffectiveStoragePaths extends StorageRuntimeContext {
  customDataDir: boolean;
  customRuntimesDir: boolean;
}

function validateStartupDirectory(dir: string, createIfMissing: boolean): { ok: true; path: string } | { ok: false; reason: string } {
  if (!isAbsolutePath(dir)) return { ok: false, reason: "path is not absolute" };
  const resolved = resolve(dir);
  if (existsSync(resolved)) {
    try {
      if (!statSync(resolved).isDirectory()) return { ok: false, reason: "path is not a directory" };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  } else if (createIfMissing) {
    try {
      mkdirSync(resolved, { recursive: true });
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  } else {
    return { ok: false, reason: "directory does not exist" };
  }
  const probe = probeWritable(resolved);
  return probe.ok ? { ok: true, path: resolved } : probe;
}

export function resolveEffectiveStoragePaths(options: ResolveEffectiveStorageOptions): EffectiveStoragePaths {
  const env = options.env ?? process.env;
  const defaultDataDir = resolve(options.defaultStateRoot);
  const warnings: string[] = [];

  const externalWarning = env.ALIASMODE_STORAGE_WARNING?.trim();
  if (externalWarning) warnings.push(externalWarning);

  let pointer: StorageLocationConfig | null = null;
  try {
    pointer = readStorageLocationConfig(defaultDataDir);
  } catch (error) {
    if (!externalWarning) {
      warnings.push(
        `Stored ${STORAGE_LOCATION_FILE} is invalid (${error instanceof Error ? error.message : String(error)}). Using default directory.`,
      );
    }
  }

  const envDataDir = env.ALIASMODE_DATA_DIR?.trim() || undefined;
  const envRuntimesDir = env.ALIASMODE_RUNTIMES_DIR?.trim() || undefined;

  let activeDataDir = defaultDataDir;
  let customDataDir = false;

  if (options.explicitStateRoot) {
    activeDataDir = resolve(options.explicitStateRoot);
    customDataDir = !sameNormalizedPath(activeDataDir, defaultDataDir);
  } else {
    const candidate = envDataDir ?? pointer?.dataDir;
    if (candidate) {
      if (sameNormalizedPath(candidate, defaultDataDir)) {
        activeDataDir = defaultDataDir;
      } else {
        const checked = validateStartupDirectory(candidate, Boolean(envDataDir));
        if (checked.ok) {
          activeDataDir = checked.path;
          customDataDir = true;
        } else {
          if (!externalWarning) {
            warnings.push(
              `Configured data directory "${candidate}" is unavailable (${checked.reason}). Using default directory instead.`,
            );
          }
          activeDataDir = defaultDataDir;
        }
      }
    }
  }

  const defaultRuntimesDir = join(activeDataDir, "runtimes");
  let activeRuntimesDir = defaultRuntimesDir;
  let customRuntimesDir = false;

  const runtimesCandidate = envRuntimesDir ?? pointer?.runtimesDir;
  if (runtimesCandidate) {
    if (sameNormalizedPath(runtimesCandidate, defaultRuntimesDir)) {
      activeRuntimesDir = defaultRuntimesDir;
    } else {
      const checked = validateStartupDirectory(runtimesCandidate, Boolean(envRuntimesDir));
      if (checked.ok) {
        activeRuntimesDir = checked.path;
        customRuntimesDir = true;
      } else {
        if (!externalWarning) {
          warnings.push(
            `Configured browser runtimes directory "${runtimesCandidate}" is unavailable (${checked.reason}). Using default runtimes directory instead.`,
          );
        }
        activeRuntimesDir = defaultRuntimesDir;
      }
    }
  }

  return {
    defaultDataDir,
    activeDataDir,
    customDataDir,
    activeRuntimesDir,
    customRuntimesDir,
    envOverrides: {
      dataDir: Boolean(envDataDir),
      runtimesDir: Boolean(envRuntimesDir),
    },
    warning: warnings.length > 0 ? warnings.join(" ") : null,
  };
}

export function getStorageInfo(
  context: StorageRuntimeContext,
  runningBrowsers: number,
): StorageInfo {
  const defaultDataDir = resolve(context.defaultDataDir);
  const activeDataDir = resolve(context.activeDataDir);
  const defaultRuntimesDir = join(activeDataDir, "runtimes");
  const activeRuntimesDir = resolve(context.activeRuntimesDir);
  const customDataDir = !sameNormalizedPath(activeDataDir, defaultDataDir);
  const customRuntimesDir = !sameNormalizedPath(activeRuntimesDir, defaultRuntimesDir);

  const pointer = safeReadPointerForEdit(defaultDataDir);
  const configuredDataDir = pointer.dataDir ? resolve(pointer.dataDir) : null;
  const configuredRuntimesDir = pointer.runtimesDir ? resolve(pointer.runtimesDir) : null;

  const targetDataDir = configuredDataDir ?? defaultDataDir;
  const targetRuntimesDir = configuredRuntimesDir ?? join(targetDataDir, "runtimes");
  const restartRequired = !sameNormalizedPath(targetDataDir, activeDataDir) ||
    !sameNormalizedPath(targetRuntimesDir, activeRuntimesDir);

  // Exclude nested "runtimes" when measuring dataDir so bytes aren't double-counted.
  const runtimesInsideData = isNestedPath(activeRuntimesDir, activeDataDir) &&
    sameNormalizedPath(activeRuntimesDir, defaultRuntimesDir);
  const dataDirSizeBytes = directorySizeBytes(
    activeDataDir,
    runtimesInsideData ? { runtimes: true } : {},
  );
  const runtimesDirSizeBytes = directorySizeBytes(activeRuntimesDir);

  return {
    defaultDataDir,
    activeDataDir,
    customDataDir,
    configuredDataDir,
    defaultRuntimesDir,
    activeRuntimesDir,
    customRuntimesDir,
    configuredRuntimesDir,
    envOverrides: context.envOverrides ?? { dataDir: false, runtimesDir: false },
    warning: context.warning,
    dataDirSizeBytes,
    runtimesDirSizeBytes,
    dataFreeBytes: pathFreeBytes(activeDataDir),
    runtimesFreeBytes: pathFreeBytes(activeRuntimesDir),
    runningBrowsers,
    restartRequired,
  };
}
