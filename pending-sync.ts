import { Database } from "bun:sqlite";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  fchmodSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { CloudApiError } from "./cloud-client.ts";
import type {
  AbandonOpenResponse,
  CloseOpenConflict,
  CloseOpenRequest,
  CloseOpenResponse,
  OpenProfileRequest,
  OpenProfileResponse,
  PendingSyncStatus,
  PortableProfile,
} from "./contracts/cloud-v1.ts";

export interface PendingCloseInput {
  accountId: string;
  profileId: string;
  registrationId: string;
  expectedVersion: number;
  payload: PortableProfile;
  readyToSubmit?: boolean;
  /** Cloud already holds this exact payload as this version (a live checkpoint saved it). */
  cloudVersion?: number;
}

export interface PendingClose extends PendingCloseInput {
  id: string;
  readyToSubmit: boolean;
  status: PendingSyncStatus;
  createdAt: number;
  updatedAt: number;
  error: string | null;
}

export interface PendingCloseSummary {
  id: string;
  profileId: string;
  expectedVersion: number;
  readyToSubmit: boolean;
  status: PendingSyncStatus;
  createdAt: number;
  updatedAt: number;
  error: string | null;
}

interface EncryptedPendingClose {
  registrationId: string;
  payload: PortableProfile;
}

export type PendingOpenPhase = "opening" | "restoring" | "running";
export type PendingOpenCleanupMode = "sync" | "abandon" | "discard";

interface EncryptedPendingOpen {
  registrationId: string;
  cleanupMode?: PendingOpenCleanupMode;
}

export interface PendingOpenSession {
  accountId: string;
  profileId: string;
  registrationId: string;
  expectedVersion: number;
  phase: PendingOpenPhase;
  cleanupMode?: PendingOpenCleanupMode;
  debugPort: number | null;
  startedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

interface PendingOpenRow {
  account_id: string;
  profile_id: string;
  expected_version: number;
  phase: PendingOpenPhase;
  debug_port: number | null;
  started_at: number | null;
  nonce: Uint8Array;
  ciphertext: Uint8Array;
  auth_tag: Uint8Array;
  created_at: number;
  updated_at: number;
}

interface PendingRow {
  id: string;
  account_id: string;
  profile_id: string;
  expected_version: number;
  ready_to_submit: number;
  status: PendingSyncStatus;
  nonce: Uint8Array;
  ciphertext: Uint8Array;
  auth_tag: Uint8Array;
  created_at: number;
  updated_at: number;
  error: string | null;
  cloud_version: number | null;
}

function aad(id: string, accountId: string, profileId: string, expectedVersion: number): Buffer {
  return Buffer.from(
    `aliasmode-pending-sync:v1:${id}:${accountId}:${profileId}:${expectedVersion}`,
    "utf8",
  );
}

function openAad(accountId: string, profileId: string, expectedVersion: number): Buffer {
  return Buffer.from(
    `aliasmode-pending-open:v1:${accountId}:${profileId}:${expectedVersion}`,
    "utf8",
  );
}

function asBuffer(value: Uint8Array): Buffer {
  return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
}

export class PendingSyncQueue {
  private readonly db: Database;
  private readonly key: Buffer;

  constructor(path: string, key: Uint8Array) {
    if (key.byteLength !== 32) throw new Error("pending sync encryption key must be 32 bytes");
    this.key = Buffer.from(key);
    mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path, { create: true });
    try {
      chmodSync(path, 0o600);
    } catch {
      // Windows Credential Manager protects the key; Windows does not honor POSIX modes.
    }
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS pending_closes (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        profile_id TEXT NOT NULL,
        expected_version INTEGER NOT NULL,
        ready_to_submit INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL CHECK(status IN ('pending', 'retrying', 'conflict')),
        nonce BLOB NOT NULL,
        ciphertext BLOB NOT NULL,
        auth_tag BLOB NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        error TEXT
      );
      CREATE INDEX IF NOT EXISTS pending_closes_account_status
        ON pending_closes(account_id, status, created_at);
      CREATE TABLE IF NOT EXISTS pending_open_sessions (
        account_id TEXT NOT NULL,
        profile_id TEXT NOT NULL,
        expected_version INTEGER NOT NULL,
        phase TEXT NOT NULL CHECK(phase IN ('opening', 'restoring', 'running')),
        debug_port INTEGER,
        started_at INTEGER,
        nonce BLOB NOT NULL,
        ciphertext BLOB NOT NULL,
        auth_tag BLOB NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY(account_id, profile_id)
      );
    `);
    try {
      this.db.exec("ALTER TABLE pending_closes ADD COLUMN ready_to_submit INTEGER NOT NULL DEFAULT 1");
    } catch {
      // Existing queue already has the lifecycle-ready column.
    }
    try {
      this.db.exec("ALTER TABLE pending_closes ADD COLUMN cloud_version INTEGER");
    } catch {
      // Existing queue already has the live-checkpoint column.
    }
  }

  assertEncryptionKey(): void {
    const row = this.db.query<PendingRow, []>(
      "SELECT * FROM pending_closes ORDER BY created_at, id LIMIT 1",
    ).get();
    if (row) {
      this.get(row.id, row.account_id);
      return;
    }
    const open = this.db.query<{ profile_id: string; account_id: string }, []>(
      "SELECT profile_id, account_id FROM pending_open_sessions ORDER BY created_at, profile_id LIMIT 1",
    ).get();
    if (open) this.getOpen(open.profile_id, open.account_id);
  }

  close(): void {
    this.db.close();
    this.key.fill(0);
  }

  /**
   * Use this in place of bun:sqlite's db.transaction(). That API prepares
   * statements that close() never finalizes, so the database file stays open
   * after close() and Windows refuses to delete or rename it. Nested calls
   * become savepoints, as they do there.
   */
  private transaction<T>(fn: () => T): () => T {
    return () => {
      const nested = this.db.inTransaction;
      this.db.exec(nested ? "SAVEPOINT pending_tx" : "BEGIN");
      try {
        const result = fn();
        this.db.exec(nested ? "RELEASE pending_tx" : "COMMIT");
        return result;
      } catch (error) {
        // SQLite has already ended the transaction after some errors.
        if (this.db.inTransaction) this.db.exec(nested ? "ROLLBACK TO pending_tx; RELEASE pending_tx" : "ROLLBACK");
        throw error;
      }
    };
  }

  enqueue(input: PendingCloseInput): string {
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {
      throw new Error("expectedVersion must be a non-negative safe integer");
    }
    const id = randomUUID();
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(aad(id, input.accountId, input.profileId, input.expectedVersion));
    const plaintext = Buffer.from(JSON.stringify({
      registrationId: input.registrationId,
      payload: input.payload,
    } satisfies EncryptedPendingClose));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    plaintext.fill(0);
    const authTag = cipher.getAuthTag();
    const now = Date.now();
    const readyToSubmit = input.readyToSubmit !== false;
    const write = this.transaction(() => {
      this.db.query(`
        INSERT INTO pending_closes
          (id, account_id, profile_id, expected_version, ready_to_submit, status,
           nonce, ciphertext, auth_tag, created_at, updated_at, cloud_version)
        VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        input.accountId,
        input.profileId,
        input.expectedVersion,
        readyToSubmit ? 1 : 0,
        nonce,
        ciphertext,
        authTag,
        now,
        now,
        input.cloudVersion ?? null,
      );
      if (!readyToSubmit) {
        this.db.query(`
          DELETE FROM pending_closes
          WHERE account_id = ? AND profile_id = ? AND ready_to_submit = 0 AND id != ?
        `).run(input.accountId, input.profileId, id);
      }
    });
    write();
    return id;
  }

  list(accountId: string): PendingCloseSummary[] {
    return this.db.query<Omit<PendingRow, "account_id" | "nonce" | "ciphertext" | "auth_tag">, [string]>(`
      SELECT id, profile_id, expected_version, ready_to_submit, status, created_at, updated_at, error
      FROM pending_closes
      WHERE account_id = ?
      ORDER BY created_at, id
    `).all(accountId).map((row) => ({
      id: row.id,
      profileId: row.profile_id,
      expectedVersion: row.expected_version,
      readyToSubmit: row.ready_to_submit === 1,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      error: row.error,
    }));
  }

  get(id: string, accountId: string): PendingClose | null {
    const row = this.db.query<PendingRow, [string, string]>(
      "SELECT * FROM pending_closes WHERE id = ? AND account_id = ?",
    ).get(id, accountId);
    if (!row) return null;
    const decipher = createDecipheriv("aes-256-gcm", this.key, asBuffer(row.nonce));
    decipher.setAAD(aad(row.id, row.account_id, row.profile_id, row.expected_version));
    decipher.setAuthTag(asBuffer(row.auth_tag));
    const plaintext = Buffer.concat([
      decipher.update(asBuffer(row.ciphertext)),
      decipher.final(),
    ]);
    try {
      const encrypted = JSON.parse(plaintext.toString("utf8")) as EncryptedPendingClose;
      return {
        id: row.id,
        accountId: row.account_id,
        profileId: row.profile_id,
        registrationId: encrypted.registrationId,
        expectedVersion: row.expected_version,
        payload: encrypted.payload,
        readyToSubmit: row.ready_to_submit === 1,
        ...(row.cloud_version === null ? {} : { cloudVersion: row.cloud_version }),
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        error: row.error,
      };
    } finally {
      plaintext.fill(0);
    }
  }

  markRetrying(id: string, accountId: string, error: string | null = null): boolean {
    return this.db.query(`
      UPDATE pending_closes
      SET status = 'retrying', error = ?, updated_at = ?
      WHERE id = ? AND account_id = ? AND status != 'conflict'
    `).run(error, Date.now(), id, accountId).changes === 1;
  }

  markReady(id: string, accountId: string): boolean {
    return this.db.query(`
      UPDATE pending_closes
      SET ready_to_submit = 1, updated_at = ?
      WHERE id = ? AND account_id = ? AND status != 'conflict'
    `).run(Date.now(), id, accountId).changes === 1;
  }

  markConflict(id: string, accountId: string, error: string): boolean {
    return this.updateStatus(id, accountId, "conflict", error);
  }

  /** Record why a close is a conflict, including one that already was. */
  setConflictError(id: string, accountId: string, error: string): boolean {
    return this.db.query(`
      UPDATE pending_closes
      SET status = 'conflict', error = ?, updated_at = ?
      WHERE id = ? AND account_id = ?
    `).run(error, Date.now(), id, accountId).changes === 1;
  }

  remove(id: string, accountId: string): boolean {
    return this.db.query(
      "DELETE FROM pending_closes WHERE id = ? AND account_id = ?",
    ).run(id, accountId).changes === 1;
  }

  removeUnreadyCaptures(
    profileId: string,
    accountId: string,
    registrationId: string,
  ): number {
    let removed = 0;
    for (const summary of this.list(accountId)) {
      if (summary.profileId !== profileId || summary.readyToSubmit) continue;
      const pending = this.get(summary.id, accountId);
      if (pending?.registrationId === registrationId && this.remove(summary.id, accountId)) removed++;
    }
    return removed;
  }

  recordOpen(input: {
    accountId: string;
    profileId: string;
    registrationId: string;
    expectedVersion: number;
  }): void {
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {
      throw new Error("expectedVersion must be a non-negative safe integer");
    }
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(openAad(input.accountId, input.profileId, input.expectedVersion));
    const plaintext = Buffer.from(JSON.stringify({
      registrationId: input.registrationId,
    } satisfies EncryptedPendingOpen));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    plaintext.fill(0);
    const authTag = cipher.getAuthTag();
    const now = Date.now();
    this.db.query(`
      INSERT INTO pending_open_sessions
        (account_id, profile_id, expected_version, phase, debug_port, started_at,
         nonce, ciphertext, auth_tag, created_at, updated_at)
      VALUES (?, ?, ?, 'opening', NULL, NULL, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, profile_id) DO UPDATE SET
        expected_version = excluded.expected_version,
        phase = 'opening',
        debug_port = NULL,
        started_at = NULL,
        nonce = excluded.nonce,
        ciphertext = excluded.ciphertext,
        auth_tag = excluded.auth_tag,
        updated_at = excluded.updated_at
    `).run(
      input.accountId,
      input.profileId,
      input.expectedVersion,
      nonce,
      ciphertext,
      authTag,
      now,
      now,
    );
  }

  getOpen(profileId: string, accountId: string): PendingOpenSession | null {
    const row = this.db.query<PendingOpenRow, [string, string]>(`
      SELECT * FROM pending_open_sessions WHERE profile_id = ? AND account_id = ?
    `).get(profileId, accountId);
    if (!row) return null;
    const decipher = createDecipheriv("aes-256-gcm", this.key, asBuffer(row.nonce));
    decipher.setAAD(openAad(row.account_id, row.profile_id, row.expected_version));
    decipher.setAuthTag(asBuffer(row.auth_tag));
    const plaintext = Buffer.concat([
      decipher.update(asBuffer(row.ciphertext)),
      decipher.final(),
    ]);
    try {
      const encrypted = JSON.parse(plaintext.toString("utf8")) as {
        registrationId?: unknown;
        cleanupMode?: unknown;
      };
      if (typeof encrypted.registrationId !== "string" || !encrypted.registrationId) {
        throw new Error("pending open registration is invalid");
      }
      if (
        encrypted.cleanupMode !== undefined &&
        encrypted.cleanupMode !== "sync" &&
        encrypted.cleanupMode !== "abandon" &&
        encrypted.cleanupMode !== "discard"
      ) {
        throw new Error("pending open cleanup mode is invalid");
      }
      return {
        accountId: row.account_id,
        profileId: row.profile_id,
        registrationId: encrypted.registrationId,
        expectedVersion: row.expected_version,
        phase: row.phase,
        ...(encrypted.cleanupMode ? { cleanupMode: encrypted.cleanupMode } : {}),
        debugPort: row.debug_port,
        startedAt: row.started_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    } finally {
      plaintext.fill(0);
    }
  }

  listOpens(accountId: string): PendingOpenSession[] {
    return this.db.query<{ profile_id: string }, [string]>(`
      SELECT profile_id FROM pending_open_sessions
      WHERE account_id = ? ORDER BY created_at, profile_id
    `).all(accountId).map((row) => this.getOpen(row.profile_id, accountId)!);
  }

  listAllOpens(): PendingOpenSession[] {
    return this.db.query<{ profile_id: string; account_id: string }, []>(`
      SELECT profile_id, account_id FROM pending_open_sessions
      ORDER BY created_at, account_id, profile_id
    `).all().map((row) => this.getOpen(row.profile_id, row.account_id)!);
  }

  updateOpen(
    profileId: string,
    accountId: string,
    phase: PendingOpenPhase,
    launch?: { debugPort: number; startedAt: number },
  ): boolean {
    return this.db.query(`
      UPDATE pending_open_sessions
      SET phase = ?, debug_port = ?, started_at = ?, updated_at = ?
      WHERE profile_id = ? AND account_id = ?
    `).run(
      phase,
      launch?.debugPort ?? null,
      launch?.startedAt ?? null,
      Date.now(),
      profileId,
      accountId,
    ).changes === 1;
  }

  setOpenCleanup(
    profileId: string,
    accountId: string,
    registrationId: string,
    cleanupMode: PendingOpenCleanupMode,
  ): boolean {
    const current = this.getOpen(profileId, accountId);
    if (!current || current.registrationId !== registrationId) return false;
    return this.writeOpenSecret(current, { registrationId, cleanupMode });
  }

  /** Move a running open and its unsubmitted checkpoint to a fresh Cloud registration. */
  replaceOpenRegistration(
    profileId: string,
    accountId: string,
    registrationId: string,
    nextRegistrationId: string,
  ): boolean {
    const replace = this.transaction(() => {
      const current = this.getOpen(profileId, accountId);
      if (!current || current.registrationId !== registrationId || current.cleanupMode) return false;
      const checkpoint = this.list(accountId)
        .filter((summary) => summary.profileId === profileId && !summary.readyToSubmit && summary.status !== "conflict")
        .map((summary) => this.get(summary.id, accountId))
        .find((capture) => capture?.registrationId === registrationId);
      if (!this.writeOpenSecret(current, { registrationId: nextRegistrationId })) return false;
      if (checkpoint) {
        this.enqueue({
          accountId,
          profileId,
          registrationId: nextRegistrationId,
          expectedVersion: checkpoint.expectedVersion,
          payload: checkpoint.payload,
          readyToSubmit: false,
          ...(checkpoint.cloudVersion === undefined ? {} : { cloudVersion: checkpoint.cloudVersion }),
        });
      }
      return true;
    });
    return replace();
  }

  /**
   * Move a running open and its unsubmitted checkpoint to a newer version that Cloud saved for
   * the same registration. `uploadedCaptureId` names the checkpoint whose exact payload Cloud
   * now holds as `toVersion`.
   */
  advanceOpenVersion(
    profileId: string,
    accountId: string,
    registrationId: string,
    fromVersion: number,
    toVersion: number,
    uploadedCaptureId?: string,
  ): boolean {
    if (!Number.isSafeInteger(toVersion) || toVersion < fromVersion) {
      throw new Error("a checkpoint version must not move back");
    }
    const advance = this.transaction(() => {
      const open = this.getOpen(profileId, accountId);
      if (!open || open.registrationId !== registrationId || open.expectedVersion !== fromVersion) return false;
      const checkpoint = this.list(accountId)
        .filter((summary) => summary.profileId === profileId && !summary.readyToSubmit &&
          summary.status !== "conflict" && summary.expectedVersion === fromVersion)
        .map((summary) => this.get(summary.id, accountId))
        .find((capture) => capture?.registrationId === registrationId);
      if (toVersion !== fromVersion && !this.writeOpenSecret(open, {
        registrationId,
        ...(open.cleanupMode ? { cleanupMode: open.cleanupMode } : {}),
      }, toVersion)) return false;
      const cloudVersion = checkpoint?.id === uploadedCaptureId ? toVersion : checkpoint?.cloudVersion;
      if (checkpoint && (toVersion !== fromVersion || cloudVersion !== checkpoint.cloudVersion)) {
        this.enqueue({
          accountId,
          profileId,
          registrationId,
          expectedVersion: toVersion,
          payload: checkpoint.payload,
          readyToSubmit: false,
          ...(cloudVersion === undefined ? {} : { cloudVersion }),
        });
      }
      return true;
    });
    return advance();
  }

  private writeOpenSecret(
    open: PendingOpenSession,
    secret: EncryptedPendingOpen,
    expectedVersion = open.expectedVersion,
  ): boolean {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(openAad(open.accountId, open.profileId, expectedVersion));
    const plaintext = Buffer.from(JSON.stringify(secret));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    plaintext.fill(0);
    return this.db.query(`
      UPDATE pending_open_sessions
      SET expected_version = ?, nonce = ?, ciphertext = ?, auth_tag = ?, updated_at = ?
      WHERE profile_id = ? AND account_id = ? AND expected_version = ?
    `).run(
      expectedVersion,
      nonce,
      ciphertext,
      cipher.getAuthTag(),
      Date.now(),
      open.profileId,
      open.accountId,
      open.expectedVersion,
    ).changes === 1;
  }

  finalizeOpenCheckpoint(
    profileId: string,
    accountId: string,
    registrationId: string,
  ): boolean {
    const finalize = this.transaction(() => {
      const open = this.getOpen(profileId, accountId);
      if (!open || open.registrationId !== registrationId) return false;
      const rows = this.db.query<PendingRow, [string, string]>(`
        SELECT * FROM pending_closes
        WHERE profile_id = ? AND account_id = ?
        ORDER BY created_at, id
      `).all(profileId, accountId);
      const captures = rows.map((row) => ({ row, capture: this.get(row.id, accountId) }))
        .filter((item) => item.capture?.registrationId === registrationId);
      if (captures.length === 0) return false;

      const now = Date.now();
      for (const { row, capture } of captures) {
        if (capture!.readyToSubmit || capture!.status === "conflict") continue;
        const changed = this.db.query(`
          UPDATE pending_closes
          SET ready_to_submit = 1, updated_at = ?
          WHERE id = ? AND account_id = ? AND ready_to_submit = 0 AND status != 'conflict'
        `).run(now, row.id, accountId).changes;
        if (changed !== 1) throw new Error("pending checkpoint finalization changed concurrently");
      }
      const removed = this.db.query(`
        DELETE FROM pending_open_sessions WHERE profile_id = ? AND account_id = ?
      `).run(profileId, accountId).changes;
      if (removed !== 1) throw new Error("pending open finalization changed concurrently");
      return true;
    });
    return finalize();
  }

  removeOpen(profileId: string, accountId: string): boolean {
    return this.db.query(`
      DELETE FROM pending_open_sessions WHERE profile_id = ? AND account_id = ?
    `).run(profileId, accountId).changes === 1;
  }

  removeOpenRegistration(profileId: string, accountId: string, registrationId: string): boolean {
    if (this.getOpen(profileId, accountId)?.registrationId !== registrationId) return false;
    return this.removeOpen(profileId, accountId);
  }

  private updateStatus(
    id: string,
    accountId: string,
    status: PendingSyncStatus,
    error: string | null,
  ): boolean {
    return this.db.query(`
      UPDATE pending_closes
      SET status = ?, error = ?, updated_at = ?
      WHERE id = ? AND account_id = ? AND status != ?
    `).run(status, error, Date.now(), id, accountId, status).changes === 1;
  }
}

export interface PendingSyncInitialization {
  queue: PendingSyncQueue;
  createdKey?: string;
}

function queueStateExists(path: string): boolean {
  return existsSync(path) || existsSync(`${path}-wal`) || existsSync(`${path}-shm`);
}

function queueHasEncryptedState(path: string): boolean {
  if (!existsSync(path)) return false;
  let db: Database | undefined;
  try {
    db = new Database(path, { readonly: true });
    const closes = db.query<{ count: number }, []>(
      "SELECT COUNT(*) AS count FROM pending_closes",
    ).get()?.count ?? 0;
    const opens = db.query<{ count: number }, []>(
      "SELECT COUNT(*) AS count FROM pending_open_sessions",
    ).get()?.count ?? 0;
    return closes > 0 || opens > 0;
  } catch {
    return true;
  } finally {
    db?.close();
  }
}

function setAsideUnreadableQueue(path: string): void {
  const aside = `${path}.unreadable-${Date.now()}`;
  for (const suffix of ["", "-wal", "-shm"]) {
    if (existsSync(path + suffix)) renameSync(path + suffix, aside + suffix);
  }
}

function decodeQueueKey(encodedKey: string): Buffer {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(encodedKey)) {
    throw new Error("pending sync encryption key must be base64-encoded AES-256 key material");
  }
  return Buffer.from(encodedKey, "base64");
}

function syncFile(path: string): void {
  const file = openSync(path, "r+");
  try {
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

function syncParentDirectory(path: string): void {
  if (process.platform === "win32") return;
  const directory = openSync(dirname(path), "r");
  try {
    fsyncSync(directory);
  } finally {
    closeSync(directory);
  }
}

function readQueueKey(path: string): string {
  const encodedKey = readFileSync(path, "utf8").trim();
  const key = decodeQueueKey(encodedKey);
  key.fill(0);
  if (process.platform !== "win32") chmodSync(path, 0o600);
  syncFile(path);
  syncParentDirectory(path);
  return encodedKey;
}

function persistQueueKey(path: string, encodedKey: string): void {
  if (existsSync(path)) {
    if (readQueueKey(path) !== encodedKey) {
      throw new Error("stored pending sync encryption key does not match the supplied key");
    }
    return;
  }

  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    const file = openSync(temporary, "wx", 0o600);
    try {
      writeFileSync(file, `${encodedKey}\n`, { encoding: "utf8" });
      if (process.platform !== "win32") fchmodSync(file, 0o600);
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    try {
      linkSync(temporary, path);
    } catch (error) {
      if (!existsSync(path)) throw error;
      if (readQueueKey(path) !== encodedKey) {
        throw new Error("stored pending sync encryption key does not match the supplied key");
      }
    }
  } finally {
    rmSync(temporary, { force: true });
  }
  syncParentDirectory(path);
}

export class PendingSyncRuntime {
  private queueValue: PendingSyncQueue | undefined;

  constructor(
    private readonly path: string,
    private readonly keyPath?: string,
  ) {}

  queue(): PendingSyncQueue | undefined {
    return this.queueValue;
  }

  persistsQueueKey(): boolean {
    return this.keyPath !== undefined;
  }

  hasStoredState(): boolean {
    return queueStateExists(this.path);
  }

  initialize(encodedKey?: string): PendingSyncInitialization {
    const storedKey = this.keyPath && existsSync(this.keyPath)
      ? readQueueKey(this.keyPath)
      : undefined;
    if (storedKey && encodedKey && storedKey !== encodedKey) {
      throw new Error("stored pending sync encryption key does not match the supplied key");
    }
    const selectedKey = storedKey ?? encodedKey;
    if (!selectedKey && queueStateExists(this.path) && queueHasEncryptedState(this.path)) {
      // The desktop app keeps this key in the OS credential store, apart from the data folder.
      // A data folder copied to another machine or account arrives without it. The queue can
      // never be read again, so keep it aside and start a new one instead of blocking sign-in.
      setAsideUnreadableQueue(this.path);
    }

    const key = selectedKey ? decodeQueueKey(selectedKey) : randomBytes(32);
    const generatedKey = selectedKey ? undefined : key.toString("base64");
    let candidate: PendingSyncQueue | undefined;
    try {
      candidate = new PendingSyncQueue(this.path, key);
      candidate.assertEncryptionKey();
      if (this.keyPath && !storedKey) persistQueueKey(this.keyPath, selectedKey ?? generatedKey!);
      this.queueValue?.close();
      this.queueValue = candidate;
      return {
        queue: candidate,
        ...(!this.keyPath && generatedKey ? { createdKey: generatedKey } : {}),
      };
    } catch (error) {
      candidate?.close();
      throw error;
    } finally {
      key.fill(0);
    }
  }

  close(): void {
    this.queueValue?.close();
    this.queueValue = undefined;
  }
}

export interface PendingCloseSubmitter {
  closeOpen(
    registrationId: string,
    request: CloseOpenRequest,
  ): Promise<CloseOpenResponse | CloseOpenConflict>;
  /** Needed to resave a close whose lease expired while nobody else wrote the profile. */
  openProfile?(profileId: string, request: OpenProfileRequest): Promise<OpenProfileResponse>;
  abandon?(registrationId: string): Promise<AbandonOpenResponse>;
  /** Keeps a close's lease while its upload runs. */
  heartbeat?(registrationId: string): Promise<unknown>;
}

/**
 * Renew a close's lease while its upload runs: a large session on a slow link can take longer
 * than the lease, and another device must not open the older copy meanwhile.
 */
function closeHoldingLease<T>(
  cloud: PendingCloseSubmitter,
  registrationId: string,
  keepAliveMs: number,
  close: () => Promise<T>,
): Promise<T> {
  if (keepAliveMs <= 0 || !cloud.heartbeat) return close();
  const timer = setInterval(() => { void cloud.heartbeat!(registrationId).catch(() => {}); }, keepAliveMs);
  (timer as { unref?: () => void }).unref?.();
  return close().finally(() => clearInterval(timer));
}

export interface PendingSyncRetryResult {
  accepted: number;
  conflicts: number;
  failed: number;
}

const TERMINAL_PENDING_CLOSE_ERRORS = new Set([
  "device_revoked",
  "membership_revoked",
  "workspace_conflict",
  "profile_not_found",
  "profile_trashed",
  "folder_access_denied",
  "validation_failed",
]);

/**
 * Cloud rejects a close once its open lease has expired, even when nobody else
 * wrote the profile. Any heartbeat gap longer than the lease causes that: an app
 * update, a crash, sleep, or a network outage. Such a close is still the newest
 * state of the profile, so it stays resavable instead of a permanent conflict.
 */
const LEASE_EXPIRED = "lease_expired";

function versionConflictError(currentVersion: number): string {
  return `version conflict (current version ${currentVersion})`;
}

/** True for a conflict that only lost its lease and can still be saved unchanged. */
export function isResavableConflict(summary: PendingCloseSummary): boolean {
  return summary.status === "conflict" && summary.readyToSubmit && (
    summary.error === LEASE_EXPIRED ||
    // Captures stored before resaving existed record the lease loss this way.
    summary.error === versionConflictError(summary.expectedVersion)
  );
}

type ResaveOutcome = "accepted" | "conflict" | "waiting" | "transport_error" | "gone";

/**
 * Save a lease-expired close through a fresh registration. The fresh open keeps
 * Cloud's exclusivity: it fails while another device holds the profile, and a
 * base version other than the capture's means someone else wrote first.
 */
async function resaveLapsedClose(
  queue: PendingSyncQueue,
  cloud: PendingCloseSubmitter,
  pending: PendingClose,
  deviceId: string | undefined,
  keepAliveMs: number,
  onAccepted?: (pending: PendingClose, version: number) => void,
): Promise<ResaveOutcome> {
  const keep = (error: string, outcome: ResaveOutcome): ResaveOutcome =>
    queue.setConflictError(pending.id, pending.accountId, error) ? outcome : "gone";
  // A live open on this device will capture newer state than this close.
  if (!deviceId || !cloud.openProfile || !cloud.abandon ||
    queue.getOpen(pending.profileId, pending.accountId)) {
    return keep(LEASE_EXPIRED, "waiting");
  }
  let opened: OpenProfileResponse;
  try {
    opened = await cloud.openProfile(pending.profileId, { deviceId });
  } catch (error) {
    if (error instanceof CloudApiError) {
      return TERMINAL_PENDING_CLOSE_ERRORS.has(error.code)
        ? keep(error.code, "conflict")
        : keep(LEASE_EXPIRED, "waiting");
    }
    return keep(LEASE_EXPIRED, "transport_error");
  }
  if (opened.baseVersion !== pending.expectedVersion) {
    await cloud.abandon(opened.registrationId).catch(() => {});
    return keep(versionConflictError(opened.baseVersion), "conflict");
  }
  try {
    const response = await closeHoldingLease(cloud, opened.registrationId, keepAliveMs, () => cloud.closeOpen(opened.registrationId, {
      expectedVersion: opened.baseVersion,
      payload: pending.payload,
    }));
    if (response.ok) {
      if (!queue.remove(pending.id, pending.accountId)) return "gone";
      onAccepted?.(pending, response.version);
      return "accepted";
    }
    return keep(versionConflictError(response.error.currentVersion), "conflict");
  } catch (error) {
    await cloud.abandon(opened.registrationId).catch(() => {});
    if (error instanceof CloudApiError && TERMINAL_PENDING_CLOSE_ERRORS.has(error.code)) {
      return keep(error.code, "conflict");
    }
    return keep(LEASE_EXPIRED, "transport_error");
  }
}

/** Retry queued closes in order for the currently authenticated account only. */
export async function retryPendingSync(
  queue: PendingSyncQueue,
  cloud: PendingCloseSubmitter,
  accountId: string,
  current: () => boolean = () => true,
  deviceId?: string,
  keepAliveMs = 30_000,
  profileId?: string,
  onAccepted?: (pending: PendingClose, version: number) => void,
): Promise<PendingSyncRetryResult> {
  const result: PendingSyncRetryResult = { accepted: 0, conflicts: 0, failed: 0 };
  /** Count a resave and report whether the pass should stop for transport loss. */
  const countResave = (outcome: ResaveOutcome): boolean => {
    if (outcome === "accepted") result.accepted++;
    else if (outcome === "conflict") result.conflicts++;
    else if (outcome !== "gone") result.failed++;
    return outcome === "transport_error";
  };
  for (const summary of queue.list(accountId)) {
    if (!current()) break;
    if (profileId !== undefined && summary.profileId !== profileId) continue;
    const resavable = isResavableConflict(summary);
    if ((summary.status === "conflict" && !resavable) || !summary.readyToSubmit) continue;
    let pending: PendingClose | null;
    try {
      pending = queue.get(summary.id, accountId);
    } catch {
      // Retain unreadable sessions and their reopen block without stalling other profiles.
      // A resavable one records the read failure instead, so an undecryptable
      // capture cannot block its profile from opening forever.
      const marked = resavable
        ? queue.setConflictError(summary.id, accountId, "local_read_failed")
        : queue.markRetrying(summary.id, accountId, "local_read_failed");
      if (marked) result.failed++;
      continue;
    }
    if (!pending) continue;
    if (resavable) {
      if (countResave(await resaveLapsedClose(queue, cloud, pending, deviceId, keepAliveMs, onAccepted))) break;
      continue;
    }
    queue.markRetrying(pending.id, accountId);
    try {
      const response = await closeHoldingLease(cloud, pending.registrationId, keepAliveMs, () => cloud.closeOpen(pending.registrationId, {
        expectedVersion: pending.expectedVersion,
        payload: pending.payload,
      }));
      if (response.ok) {
        if (queue.remove(pending.id, accountId)) {
          onAccepted?.(pending, response.version);
          result.accepted++;
        }
      } else if (pending.cloudVersion !== undefined && response.error.currentVersion >= pending.cloudVersion) {
        // A live checkpoint already saved this exact session, and any newer version continues
        // from it, so Cloud lacks nothing: drop it instead of parking it as a conflict.
        if (queue.remove(pending.id, accountId)) result.accepted++;
      } else if (response.error.currentVersion === pending.expectedVersion) {
        // Nobody else wrote the profile; only this registration's lease expired.
        if (!current()) {
          queue.setConflictError(pending.id, accountId, LEASE_EXPIRED);
          break;
        }
        if (countResave(await resaveLapsedClose(queue, cloud, pending, deviceId, keepAliveMs, onAccepted))) break;
      } else if (queue.markConflict(
        pending.id,
        accountId,
        versionConflictError(response.error.currentVersion),
      )) {
        result.conflicts++;
      }
    } catch (error) {
      if (error instanceof CloudApiError && TERMINAL_PENDING_CLOSE_ERRORS.has(error.code)) {
        if (queue.markConflict(pending.id, accountId, error.code)) result.conflicts++;
        continue;
      }
      if (queue.markRetrying(pending.id, accountId, "transport_error")) {
        result.failed++;
        break;
      }
    }
  }
  return result;
}
