import { expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CloudApiError } from "./cloud-client.ts";
import { isResavableConflict, PendingSyncQueue, PendingSyncRuntime, retryPendingSync } from "./pending-sync.ts";
import type { PortableProfileV1 } from "./contracts/cloud-v1.ts";

function payload(secret = "very-secret-cookie"): PortableProfileV1 {
  return {
    schemaVersion: 1,
    profile: {
      id: "profile1",
      accId: "",
      name: "Profile",
      group: "",
      platform: "x.com",
      username: "user",
      password: "password",
      email: "",
      emailPassword: "",
      twofa: "",
      proxy: null,
      extensionAssignments: [],
      tags: [],
      ua: "ua",
      timezone: "UTC",
      screenWidth: 1920,
      screenHeight: 1080,
      fingerprintSeed: 1,
    },
    session: {
      cookies: [{ name: "auth", value: secret, domain: ".x.com", path: "/" }],
    },
  };
}

function queue() {
  const path = join(mkdtempSync(join(tmpdir(), "aliasmode-pending-")), "pending.sqlite");
  return { path, queue: new PendingSyncQueue(path, new Uint8Array(32).fill(7)) };
}

test("pending sync queue encrypts close payloads at rest and decrypts for the same account", () => {
  const state = queue();
  const id = state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration-secret",
    expectedVersion: 3,
    payload: payload(),
  });

  expect(state.queue.list("account1")).toMatchObject([{ id, profileId: "profile1", status: "pending" }]);
  expect(state.queue.get(id, "another-account")).toBeNull();
  expect(state.queue.get(id, "account1")).toMatchObject({
    registrationId: "registration-secret",
    expectedVersion: 3,
    payload: { session: { cookies: [{ value: "very-secret-cookie" }] } },
  });
  state.queue.close();

  const databaseBytes = readFileSync(state.path).toString("utf8");
  expect(databaseBytes).not.toContain("very-secret-cookie");
  expect(databaseBytes).not.toContain("registration-secret");
});

// Windows refuses to delete or rename a database that a closed queue still
// holds open. Linux shows the same leak as an open descriptor, so it fails here too.
const linuxTest = process.platform === "linux" ? test : test.skip;
linuxTest("pending sync queue close releases the database file after transactions ran", () => {
  const state = queue();
  state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 3,
    payload: payload(),
  });
  state.queue.close();
  const held = readdirSync("/proc/self/fd").filter((fd) => {
    try { return readlinkSync(`/proc/self/fd/${fd}`).startsWith(state.path); } catch { return false; }
  });
  expect(held).toEqual([]);
});

test("pending sync queue keeps conflicts terminal until explicitly removed", () => {
  const state = queue();
  const id = state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 2,
    payload: payload(),
  });
  expect(state.queue.markRetrying(id, "account1", "offline")).toBe(true);
  expect(state.queue.markConflict(id, "account1", "current version is 3")).toBe(true);
  expect(state.queue.markRetrying(id, "account1", "must stay terminal")).toBe(false);
  expect(state.queue.list("account1")[0]).toMatchObject({
    status: "conflict",
    error: "current version is 3",
  });
  expect(state.queue.remove(id, "another-account")).toBe(false);
  expect(state.queue.remove(id, "account1")).toBe(true);
  expect(state.queue.list("account1")).toEqual([]);
  state.queue.close();
});

test("pending sync queue detects ciphertext tampering", () => {
  const state = queue();
  const id = state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 2,
    payload: payload(),
  });
  const db = new Database(state.path);
  db.query("UPDATE pending_closes SET ciphertext = ? WHERE id = ?").run(new Uint8Array([1, 2, 3]), id);
  db.close();
  expect(() => state.queue.get(id, "account1")).toThrow();
  state.queue.close();
});

test("pending sync summaries do not select encrypted payload columns", () => {
  const state = queue();
  const query = spyOn((state.queue as unknown as { db: Database }).db, "query");
  try {
    expect(state.queue.list("account1")).toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]![0]).not.toMatch(/\*|\b(?:nonce|ciphertext|auth_tag)\b/);
  } finally {
    query.mockRestore();
    state.queue.close();
  }
});

test("pending sync retains an unreadable close and submits later readable closes", async () => {
  const state = queue();
  try {
    const id = state.queue.enqueue({
      accountId: "account1", profileId: "profile1", registrationId: "unreadable",
      expectedVersion: 2, payload: payload(),
    });
    const db = new Database(state.path);
    db.query("UPDATE pending_closes SET ciphertext = zeroblob(3), created_at = 0 WHERE id = ?").run(id);
    db.close();
    state.queue.enqueue({
      accountId: "account1", profileId: "profile2", registrationId: "readable",
      expectedVersion: 2, payload: { ...payload(), profile: { ...payload().profile, id: "profile2" } },
    });
    const seen: string[] = [];
    expect(await retryPendingSync(state.queue, {
      async closeOpen(registrationId) {
        seen.push(registrationId);
        return { ok: true, status: "accepted", version: 3 };
      },
    }, "account1")).toEqual({ accepted: 1, conflicts: 0, failed: 1 });
    expect(seen).toEqual(["readable"]);
    expect(state.queue.list("account1")).toMatchObject([{
      id, profileId: "profile1", status: "retrying", error: "local_read_failed", readyToSubmit: true,
    }]);
    expect(state.queue.list("account1")).toHaveLength(1);
    expect(() => state.queue.get(id, "account1")).toThrow();
  } finally {
    state.queue.close();
  }
});

test("pending sync propagates failure to record an unreadable close", async () => {
  const state = queue();
  try {
    const id = state.queue.enqueue({
      accountId: "account1", profileId: "profile1", registrationId: "unreadable",
      expectedVersion: 2, payload: payload(),
    });
    const db = new Database(state.path);
    db.query("UPDATE pending_closes SET ciphertext = zeroblob(3) WHERE id = ?").run(id);
    db.close();
    const failure = new Error("database or disk is full");
    state.queue.markRetrying = () => { throw failure; };
    let submitted = 0;
    await expect(retryPendingSync(state.queue, {
      async closeOpen() {
        submitted++;
        return { ok: true, status: "accepted", version: 3 };
      },
    }, "account1")).rejects.toBe(failure);
    expect(submitted).toBe(0);
    expect(state.queue.list("account1")).toMatchObject([{ id, status: "pending" }]);
  } finally {
    state.queue.close();
  }
});

test("pending sync retry accepts first valid closes and preserves conflicts", async () => {
  const state = queue();
  const acceptedId = state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "accepted-registration",
    expectedVersion: 2,
    payload: payload(),
  });
  await Bun.sleep(2);
  const conflictId = state.queue.enqueue({
    accountId: "account1",
    profileId: "profile2",
    registrationId: "stale-registration",
    expectedVersion: 4,
    payload: { ...payload(), profile: { ...payload().profile, id: "profile2" } },
  });
  const seen: string[] = [];
  const result = await retryPendingSync(state.queue, {
    async closeOpen(registrationId) {
      seen.push(registrationId);
      return registrationId === "accepted-registration"
        ? { ok: true, status: "accepted", version: 3 }
        : {
            ok: false,
            error: { code: "version_conflict", message: "stale", currentVersion: 5 },
          };
    },
  }, "account1");

  expect(result).toEqual({ accepted: 1, conflicts: 1, failed: 0 });
  expect(seen).toEqual(["accepted-registration", "stale-registration"]);
  expect(state.queue.get(acceptedId, "account1")).toBeNull();
  expect(state.queue.get(conflictId, "account1")?.status).toBe("conflict");
  state.queue.close();
});

test("pending sync skips an older same-profile conflict and submits a newer close", async () => {
  const state = queue();
  const conflictId = state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "stale-registration",
    expectedVersion: 4,
    payload: payload(),
  });
  await retryPendingSync(state.queue, {
    async closeOpen() {
      return {
        ok: false as const,
        error: { code: "version_conflict" as const, message: "stale", currentVersion: 5 },
      };
    },
  }, "account1");
  expect(state.queue.get(conflictId, "account1")?.status).toBe("conflict");

  const newerId = state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "new-registration",
    expectedVersion: 5,
    payload: payload(),
  });
  const seen: Array<{ registrationId: string; expectedVersion: number }> = [];
  expect(await retryPendingSync(state.queue, {
    async closeOpen(registrationId, request) {
      seen.push({ registrationId, expectedVersion: request.expectedVersion });
      return { ok: true as const, status: "accepted" as const, version: 6 };
    },
  }, "account1")).toEqual({ accepted: 1, conflicts: 0, failed: 0 });

  expect(seen).toEqual([{ registrationId: "new-registration", expectedVersion: 5 }]);
  expect(state.queue.get(newerId, "account1")).toBeNull();
  expect(state.queue.get(conflictId, "account1")?.status).toBe("conflict");
  state.queue.close();
});

test("concurrent pending retries report only durable accepted transitions", async () => {
  const state = queue();
  state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 2,
    payload: payload(),
  });
  let calls = 0;
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const cloud = {
    async closeOpen() {
      calls++;
      await blocked;
      return { ok: true as const, status: "accepted" as const, version: 3 };
    },
  };

  const first = retryPendingSync(state.queue, cloud, "account1");
  const second = retryPendingSync(state.queue, cloud, "account1");
  while (calls < 2) await Bun.sleep(1);
  release();
  const results = await Promise.all([first, second]);
  expect(results.reduce((count, result) => count + result.accepted, 0)).toBe(1);
  expect(state.queue.list("account1")).toEqual([]);
  state.queue.close();
});

test("pending sync cancellation never admits another close", async () => {
  const state = queue();
  state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 2,
    payload: payload(),
  });
  await Bun.sleep(2);
  state.queue.enqueue({
    accountId: "account1",
    profileId: "profile2",
    registrationId: "registration2",
    expectedVersion: 3,
    payload: { ...payload(), profile: { ...payload().profile, id: "profile2" } },
  });
  let markFirstStarted!: () => void;
  const firstStarted = new Promise<void>((resolve) => { markFirstStarted = resolve; });
  let finishFirst!: () => void;
  const firstPending = new Promise<void>((resolve) => { finishFirst = resolve; });
  const seen: string[] = [];
  let current = true;

  const retrying = retryPendingSync(state.queue, {
    async closeOpen(registrationId) {
      seen.push(registrationId);
      if (registrationId === "registration1") {
        markFirstStarted();
        await firstPending;
      }
      return { ok: true as const, status: "accepted" as const, version: 4 };
    },
  }, "account1", () => current);
  await firstStarted;
  current = false;
  finishFirst();

  expect(await retrying).toEqual({ accepted: 1, conflicts: 0, failed: 0 });
  expect(seen).toEqual(["registration1"]);
  expect(state.queue.list("account1")).toHaveLength(1);
  expect(state.queue.list("account1")[0]?.profileId).toBe("profile2");
  state.queue.close();
});

test("pending sync retry surfaces terminal API errors and continues with later closes", async () => {
  const state = queue();
  const terminalId = state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "invalid-registration",
    expectedVersion: 2,
    payload: payload(),
  });
  await Bun.sleep(2);
  state.queue.enqueue({
    accountId: "account1",
    profileId: "profile2",
    registrationId: "valid-registration",
    expectedVersion: 3,
    payload: { ...payload(), profile: { ...payload().profile, id: "profile2" } },
  });
  const seen: string[] = [];
  const result = await retryPendingSync(state.queue, {
    async closeOpen(registrationId) {
      seen.push(registrationId);
      if (registrationId === "invalid-registration") {
        throw new CloudApiError("invalid payload", "validation_failed", 400);
      }
      return { ok: true, status: "accepted", version: 4 };
    },
  }, "account1");
  expect(result).toEqual({ accepted: 1, conflicts: 1, failed: 0 });
  expect(seen).toEqual(["invalid-registration", "valid-registration"]);
  expect(state.queue.get(terminalId, "account1")).toMatchObject({
    status: "conflict",
    error: "validation_failed",
  });
  state.queue.close();
});

test("pending sync retry stops after transport failure without losing payload", async () => {
  const state = queue();
  const id = state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 2,
    payload: payload(),
  });
  expect(await retryPendingSync(state.queue, {
    async closeOpen() { throw new Error("offline"); },
  }, "account1")).toEqual({ accepted: 0, conflicts: 0, failed: 1 });
  expect(state.queue.get(id, "account1")).toMatchObject({
    status: "retrying",
    error: "transport_error",
    registrationId: "registration1",
  });
  state.queue.close();
});

test("pending sync runtime creates and restores a queue encryption key", () => {
  const path = join(mkdtempSync(join(tmpdir(), "aliasmode-pending-runtime-")), "pending.sqlite");
  const first = new PendingSyncRuntime(path);
  const initialized = first.initialize();
  expect(initialized.createdKey).toMatch(/^[A-Za-z0-9+/]{43}=$/);
  const id = initialized.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 2,
    payload: payload(),
  });
  first.close();

  const restored = new PendingSyncRuntime(path);
  const reopened = restored.initialize(initialized.createdKey);
  expect(reopened.createdKey).toBeUndefined();
  expect(reopened.queue.get(id, "account1")?.registrationId).toBe("registration1");
  restored.close();
});

test("pending sync runtime rejects malformed queue keys", () => {
  const path = join(mkdtempSync(join(tmpdir(), "aliasmode-pending-runtime-")), "pending.sqlite");
  const runtime = new PendingSyncRuntime(path);
  expect(() => runtime.initialize("not-base64")).toThrow("base64-encoded AES-256");
  expect(runtime.queue()).toBeUndefined();
});

test("pending sync runtime safely regenerates a lost key only for an empty queue", () => {
  const path = join(mkdtempSync(join(tmpdir(), "aliasmode-pending-runtime-")), "pending.sqlite");
  const first = new PendingSyncRuntime(path);
  const firstKey = first.initialize().createdKey!;
  first.close();

  const recovered = new PendingSyncRuntime(path);
  const replacementKey = recovered.initialize().createdKey!;
  expect(replacementKey).not.toBe(firstKey);
  expect(recovered.queue()?.list("account1")).toEqual([]);
  recovered.close();
});

test("pending sync runtime sets aside a queue whose key was lost and starts a new one", () => {
  const root = mkdtempSync(join(tmpdir(), "aliasmode-pending-runtime-"));
  const path = join(root, "pending.sqlite");
  const first = new PendingSyncRuntime(path);
  const firstKey = first.initialize();
  firstKey.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 2,
    payload: payload(),
  });
  first.close();

  const moved = new PendingSyncRuntime(path);
  const initialized = moved.initialize();
  expect(initialized.createdKey).toBeTruthy();
  expect(initialized.createdKey).not.toBe(firstKey.createdKey);
  expect(moved.queue()?.list("account1")).toEqual([]);
  moved.close();

  const aside = readdirSync(root).find((name) => /^pending\.sqlite\.unreadable-\d+$/.test(name));
  expect(aside).toBeDefined();
  const kept = new PendingSyncQueue(join(root, aside!), Buffer.from(firstKey.createdKey!, "base64"));
  expect(kept.list("account1")).toHaveLength(1);
  kept.close();
});

test("pending sync runtime rejects a wrong key without replacing queued data", () => {
  const path = join(mkdtempSync(join(tmpdir(), "aliasmode-pending-runtime-")), "pending.sqlite");
  const first = new PendingSyncRuntime(path);
  const initialized = first.initialize();
  const id = initialized.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 2,
    payload: payload(),
  });
  first.close();

  const wrongKey = Buffer.alloc(32, 9).toString("base64");
  const rejected = new PendingSyncRuntime(path);
  expect(() => rejected.initialize(wrongKey)).toThrow();
  expect(rejected.queue()).toBeUndefined();

  const restored = new PendingSyncRuntime(path);
  const reopened = restored.initialize(initialized.createdKey);
  expect(reopened.queue.get(id, "account1")?.registrationId).toBe("registration1");
  restored.close();
});

test("pending sync runtime persists its key before encrypted state can escape", () => {
  const root = mkdtempSync(join(tmpdir(), "aliasmode-pending-persisted-key-"));
  const path = join(root, "pending.sqlite");
  const keyPath = join(root, "pending.key");
  const first = new PendingSyncRuntime(path, keyPath);
  const initialized = first.initialize();
  expect(initialized.createdKey).toBeUndefined();
  expect(first.persistsQueueKey()).toBe(true);
  const storedKey = readFileSync(keyPath, "utf8").trim();
  expect(storedKey).toMatch(/^[A-Za-z0-9+/]{43}=$/);
  if (process.platform !== "win32") expect(statSync(keyPath).mode & 0o777).toBe(0o600);

  const id = initialized.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 2,
    payload: payload(),
  });
  initialized.queue.recordOpen({
    accountId: "account1",
    profileId: "profile2",
    registrationId: "registration2",
    expectedVersion: 3,
  });
  first.close();

  const restored = new PendingSyncRuntime(path, keyPath);
  const reopened = restored.initialize();
  expect(reopened.createdKey).toBeUndefined();
  expect(reopened.queue.get(id, "account1")?.registrationId).toBe("registration1");
  expect(reopened.queue.getOpen("profile2", "account1")?.registrationId).toBe("registration2");
  restored.close();
});

test("pending sync runtime rejects a malformed or different persisted key without replacing it", () => {
  const malformedRoot = mkdtempSync(join(tmpdir(), "aliasmode-pending-malformed-key-"));
  const malformedPath = join(malformedRoot, "pending.sqlite");
  const malformedKeyPath = join(malformedRoot, "pending.key");
  writeFileSync(malformedKeyPath, "not-a-key\n", { mode: 0o600 });
  const malformed = new PendingSyncRuntime(malformedPath, malformedKeyPath);
  expect(() => malformed.initialize()).toThrow("base64-encoded AES-256");
  expect(malformed.queue()).toBeUndefined();
  expect(readFileSync(malformedKeyPath, "utf8")).toBe("not-a-key\n");

  const root = mkdtempSync(join(tmpdir(), "aliasmode-pending-wrong-stored-key-"));
  const path = join(root, "pending.sqlite");
  const keyPath = join(root, "pending.key");
  const created = new PendingSyncRuntime(path);
  const correctKey = created.initialize().createdKey!;
  const id = created.queue()!.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 2,
    payload: payload(),
  });
  created.close();

  const wrongKey = Buffer.alloc(32, 9).toString("base64");
  writeFileSync(keyPath, `${wrongKey}\n`, { mode: 0o600 });
  const rejected = new PendingSyncRuntime(path, keyPath);
  expect(() => rejected.initialize(correctKey)).toThrow("does not match");
  expect(rejected.queue()).toBeUndefined();
  expect(readFileSync(keyPath, "utf8").trim()).toBe(wrongKey);

  const recovered = new PendingSyncRuntime(path);
  expect(recovered.initialize(correctKey).queue.get(id, "account1")?.registrationId).toBe("registration1");
  recovered.close();
});

test("pending sync runtime validates a supplied key before persisting it", () => {
  const root = mkdtempSync(join(tmpdir(), "aliasmode-pending-key-backfill-"));
  const path = join(root, "pending.sqlite");
  const keyPath = join(root, "pending.key");
  const created = new PendingSyncRuntime(path);
  const correctKey = created.initialize().createdKey!;
  const id = created.queue()!.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 2,
    payload: payload(),
  });
  created.close();

  const rejected = new PendingSyncRuntime(path, keyPath);
  expect(() => rejected.initialize(Buffer.alloc(32, 5).toString("base64"))).toThrow();
  expect(rejected.queue()).toBeUndefined();
  expect(existsSync(keyPath)).toBe(false);

  const backfilled = new PendingSyncRuntime(path, keyPath);
  expect(backfilled.initialize(correctKey).createdKey).toBeUndefined();
  expect(readFileSync(keyPath, "utf8").trim()).toBe(correctKey);
  backfilled.close();

  const restarted = new PendingSyncRuntime(path, keyPath);
  expect(restarted.initialize().queue.get(id, "account1")?.registrationId).toBe("registration1");
  restarted.close();
});

test("pending sync keeps captures unready until browser teardown is confirmed", async () => {
  const state = queue();
  state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "old-registration",
    expectedVersion: 2,
    payload: payload("old-cookie"),
    readyToSubmit: false,
  });
  const replacementId = state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 2,
    payload: payload("latest-cookie"),
    readyToSubmit: false,
  });
  expect(state.queue.list("account1")).toMatchObject([{
    id: replacementId,
    readyToSubmit: false,
  }]);
  let submitted = 0;
  expect(await retryPendingSync(state.queue, {
    async closeOpen() { submitted++; return { ok: true, status: "accepted", version: 3 }; },
  }, "account1")).toEqual({ accepted: 0, conflicts: 0, failed: 0 });
  expect(submitted).toBe(0);

  expect(state.queue.markReady(replacementId, "account1")).toBe(true);
  expect(await retryPendingSync(state.queue, {
    async closeOpen(registrationId, request) {
      submitted++;
      expect(registrationId).toBe("registration1");
      expect(request.payload.session.cookies[0]?.value).toBe("latest-cookie");
      return { ok: true, status: "accepted", version: 3 };
    },
  }, "account1")).toEqual({ accepted: 1, conflicts: 0, failed: 0 });
  expect(state.queue.list("account1")).toEqual([]);
  state.queue.close();
});

test("pending sync encrypts durable Cloud open registrations", () => {
  const state = queue();
  state.queue.recordOpen({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration-secret",
    expectedVersion: 4,
  });
  expect(state.queue.getOpen("profile1", "account1")).toMatchObject({
    registrationId: "registration-secret",
    expectedVersion: 4,
    phase: "opening",
    debugPort: null,
  });
  expect(state.queue.updateOpen("profile1", "account1", "running", {
    debugPort: 9222,
    startedAt: 1234,
  })).toBe(true);
  expect(state.queue.listOpens("account1")).toMatchObject([{
    profileId: "profile1",
    phase: "running",
    debugPort: 9222,
    startedAt: 1234,
  }]);
  expect(state.queue.getOpen("profile1", "another-account")).toBeNull();
  state.queue.close();
  expect(readFileSync(state.path).toString("utf8")).not.toContain("registration-secret");
});

test("pending open removal can be fenced to its registration", () => {
  const state = queue();
  state.queue.recordOpen({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 1,
  });

  expect(state.queue.removeOpenRegistration("profile1", "account1", "replacement")).toBe(false);
  expect(state.queue.getOpen("profile1", "account1")?.registrationId).toBe("registration1");
  expect(state.queue.removeOpenRegistration("profile1", "account1", "registration1")).toBe(true);
  expect(state.queue.getOpen("profile1", "account1")).toBeNull();
  state.queue.close();
});

test("pending open checkpoint finalization is atomic and registration-fenced", () => {
  const state = queue();
  state.queue.recordOpen({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 1,
  });
  const checkpointId = state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 1,
    payload: payload(),
    readyToSubmit: false,
  });

  expect(state.queue.finalizeOpenCheckpoint("profile1", "account1", "replacement")).toBe(false);
  expect(state.queue.getOpen("profile1", "account1")?.registrationId).toBe("registration1");
  expect(state.queue.get(checkpointId, "account1")?.readyToSubmit).toBe(false);

  expect(state.queue.finalizeOpenCheckpoint("profile1", "account1", "registration1")).toBe(true);
  expect(state.queue.getOpen("profile1", "account1")).toBeNull();
  expect(state.queue.get(checkpointId, "account1")?.readyToSubmit).toBe(true);
  state.queue.close();
});

test("pending opens encrypt cleanup intent and fence updates to the registration", () => {
  const state = queue();
  state.queue.recordOpen({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration-secret",
    expectedVersion: 1,
  });

  expect(state.queue.setOpenCleanup("profile1", "account1", "replacement", "discard")).toBe(false);
  expect(state.queue.setOpenCleanup(
    "profile1",
    "account1",
    "registration-secret",
    "discard",
  )).toBe(true);
  expect(state.queue.getOpen("profile1", "account1")?.cleanupMode).toBe("discard");
  state.queue.close();
  expect(readFileSync(state.path).toString("utf8")).not.toContain("discard");
});

test("pending checkpoint removal is registration-fenced", () => {
  const state = queue();
  state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 1,
    payload: payload("checkpoint"),
    readyToSubmit: false,
  });

  expect(state.queue.removeUnreadyCaptures("profile1", "account1", "replacement")).toBe(0);
  expect(state.queue.list("account1")).toHaveLength(1);
  expect(state.queue.removeUnreadyCaptures("profile1", "account1", "registration1")).toBe(1);
  expect(state.queue.list("account1")).toEqual([]);
  state.queue.close();
});

test("pending sync queue requires an AES-256 key", () => {
  const path = join(mkdtempSync(join(tmpdir(), "aliasmode-pending-")), "pending.sqlite");
  expect(() => new PendingSyncQueue(path, new Uint8Array(16))).toThrow("32 bytes");
});

function lapsedCloud(options: {
  resaveBaseVersion?: number;
  openError?: CloudApiError;
  seen?: string[];
} = {}) {
  const seen = options.seen ?? [];
  return {
    seen,
    async closeOpen(registrationId: string, request: { expectedVersion: number }) {
      seen.push(`close:${registrationId}:${request.expectedVersion}`);
      if (registrationId === "lapsed-registration") {
        return {
          ok: false as const,
          error: { code: "version_conflict" as const, message: "expired", currentVersion: 2 },
        };
      }
      return { ok: true as const, status: "accepted" as const, version: request.expectedVersion + 1 };
    },
    async openProfile(profileId: string, request: { deviceId: string }) {
      seen.push(`open:${profileId}:${request.deviceId}`);
      if (options.openError) throw options.openError;
      return {
        ok: true as const,
        registrationId: "fresh-registration",
        baseVersion: options.resaveBaseVersion ?? 2,
        payload: payload("cloud-copy"),
        activeOpens: [],
      };
    },
    async abandon(registrationId: string) {
      seen.push(`abandon:${registrationId}`);
      return { ok: true as const };
    },
  };
}

function enqueueLapsed(state: ReturnType<typeof queue>) {
  return state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "lapsed-registration",
    expectedVersion: 2,
    payload: payload("device-session"),
  });
}

test("a close rejected only because its lease expired is saved through a fresh registration", async () => {
  const state = queue();
  const id = enqueueLapsed(state);
  const cloud = lapsedCloud();

  expect(await retryPendingSync(state.queue, cloud, "account1", () => true, "device1"))
    .toEqual({ accepted: 1, conflicts: 0, failed: 0 });

  expect(cloud.seen).toEqual([
    "close:lapsed-registration:2",
    "open:profile1:device1",
    "close:fresh-registration:2",
  ]);
  expect(state.queue.get(id, "account1")).toBeNull();
  state.queue.close();
});

test("a lapsed close stays a conflict when Cloud changed before the resave", async () => {
  const state = queue();
  const id = enqueueLapsed(state);
  const cloud = lapsedCloud({ resaveBaseVersion: 3 });

  expect(await retryPendingSync(state.queue, cloud, "account1", () => true, "device1"))
    .toEqual({ accepted: 0, conflicts: 1, failed: 0 });
  expect(cloud.seen).toEqual([
    "close:lapsed-registration:2",
    "open:profile1:device1",
    "abandon:fresh-registration",
  ]);
  expect(state.queue.get(id, "account1")).toMatchObject({
    status: "conflict",
    error: "version conflict (current version 3)",
    payload: { session: { cookies: [{ value: "device-session" }] } },
  });

  cloud.seen.length = 0;
  await retryPendingSync(state.queue, cloud, "account1", () => true, "device1");
  expect(cloud.seen).toEqual([]);
  state.queue.close();
});

test("an existing lease-expired conflict is resaved once the device can write", async () => {
  const state = queue();
  const id = enqueueLapsed(state);
  expect(state.queue.markConflict(id, "account1", "version conflict (current version 2)")).toBe(true);
  const cloud = lapsedCloud();

  expect(await retryPendingSync(state.queue, cloud, "account1", () => true, "device1"))
    .toEqual({ accepted: 1, conflicts: 0, failed: 0 });
  expect(cloud.seen).toEqual(["open:profile1:device1", "close:fresh-registration:2"]);
  expect(state.queue.get(id, "account1")).toBeNull();
  state.queue.close();
});

test("a lapsed close waits while another device holds the profile", async () => {
  const state = queue();
  const id = enqueueLapsed(state);
  const blocked = lapsedCloud({
    openError: new CloudApiError("open elsewhere", "profile_open", 409),
  });

  expect(await retryPendingSync(state.queue, blocked, "account1", () => true, "device1"))
    .toEqual({ accepted: 0, conflicts: 0, failed: 1 });
  expect(state.queue.get(id, "account1")).toMatchObject({ status: "conflict", error: "lease_expired" });
  expect(isResavableConflict(state.queue.list("account1")[0]!)).toBe(true);

  const cloud = lapsedCloud();
  expect(await retryPendingSync(state.queue, cloud, "account1", () => true, "device1"))
    .toEqual({ accepted: 1, conflicts: 0, failed: 0 });
  expect(state.queue.get(id, "account1")).toBeNull();
  state.queue.close();
});

test("a lapsed close is never resaved while this device has the profile open", async () => {
  const state = queue();
  const id = enqueueLapsed(state);
  state.queue.recordOpen({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "live-registration",
    expectedVersion: 2,
  });
  const cloud = lapsedCloud();

  await retryPendingSync(state.queue, cloud, "account1", () => true, "device1");
  expect(cloud.seen).toEqual(["close:lapsed-registration:2"]);
  expect(state.queue.get(id, "account1")).toMatchObject({ status: "conflict", error: "lease_expired" });
  state.queue.close();
});

test("a lapsed close without a device keeps the resavable conflict", async () => {
  const state = queue();
  const id = enqueueLapsed(state);
  const cloud = lapsedCloud();

  await retryPendingSync(state.queue, cloud, "account1");
  expect(cloud.seen).toEqual(["close:lapsed-registration:2"]);
  expect(state.queue.get(id, "account1")).toMatchObject({ status: "conflict", error: "lease_expired" });
  state.queue.close();
});

test("an unreadable lease-expired capture stops blocking its profile", async () => {
  const state = queue();
  const id = enqueueLapsed(state);
  expect(state.queue.markConflict(id, "account1", "version conflict (current version 2)")).toBe(true);
  const read = spyOn(state.queue, "get").mockImplementation(() => {
    throw new Error("unreadable");
  });
  const cloud = lapsedCloud();

  expect(await retryPendingSync(state.queue, cloud, "account1", () => true, "device1"))
    .toEqual({ accepted: 0, conflicts: 0, failed: 1 });
  read.mockRestore();
  expect(cloud.seen).toEqual([]);
  const summary = state.queue.list("account1")[0]!;
  expect(summary).toMatchObject({ status: "conflict", error: "local_read_failed" });
  expect(isResavableConflict(summary)).toBe(false);
  state.queue.close();
});

test("a live checkpoint moves the open and its checkpoint to the version Cloud saved", () => {
  const state = queue();
  state.queue.recordOpen({ accountId: "account1", profileId: "profile1", registrationId: "registration1", expectedVersion: 4 });
  const id = state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 4,
    payload: payload("checkpoint"),
    readyToSubmit: false,
  });
  expect(state.queue.advanceOpenVersion("profile1", "account1", "registration2", 4, 5, id)).toBe(false);
  expect(state.queue.advanceOpenVersion("profile1", "account1", "registration1", 3, 5, id)).toBe(false);
  expect(() => state.queue.advanceOpenVersion("profile1", "account1", "registration1", 4, 3)).toThrow();

  expect(state.queue.advanceOpenVersion("profile1", "account1", "registration1", 4, 5, id)).toBe(true);
  expect(state.queue.getOpen("profile1", "account1")).toMatchObject({ registrationId: "registration1", expectedVersion: 5 });
  const checkpoint = () => state.queue.get(state.queue.list("account1")[0]!.id, "account1");
  expect(state.queue.list("account1")).toHaveLength(1);
  expect(checkpoint()).toMatchObject({
    registrationId: "registration1",
    expectedVersion: 5,
    cloudVersion: 5,
    readyToSubmit: false,
    payload: { session: { cookies: [{ value: "checkpoint" }] } },
  });

  // An adopted version from a lost reply does not claim Cloud holds this exact checkpoint there.
  expect(state.queue.advanceOpenVersion("profile1", "account1", "registration1", 5, 7)).toBe(true);
  expect(checkpoint()).toMatchObject({ expectedVersion: 7, cloudVersion: 5 });
  expect(state.queue.finalizeOpenCheckpoint("profile1", "account1", "registration1")).toBe(true);
  expect(checkpoint()).toMatchObject({ readyToSubmit: true, expectedVersion: 7, cloudVersion: 5 });
  state.queue.close();
});

test.each([
  ["another device continued from it", 6],
  ["only its lease lapsed", 5],
])("a close whose exact session a live checkpoint saved is dropped, not parked, when %s", async (_case, currentVersion) => {
  const state = queue();
  const id = state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 5,
    payload: payload("saved-live"),
    cloudVersion: 5,
  });
  const seen: string[] = [];
  const cloud = {
    async closeOpen(registrationId: string, request: { expectedVersion: number }) {
      seen.push(`close:${registrationId}:${request.expectedVersion}`);
      return { ok: false as const, error: { code: "version_conflict" as const, message: "stale", currentVersion } };
    },
    async openProfile(): Promise<never> {
      seen.push("open");
      throw new Error("a saved session must not be resaved");
    },
    async abandon() {
      seen.push("abandon");
      return { ok: true as const };
    },
  };

  expect(await retryPendingSync(state.queue, cloud, "account1", () => true, "device1"))
    .toEqual({ accepted: 1, conflicts: 0, failed: 0 });
  expect(seen).toEqual(["close:registration1:5"]);
  expect(state.queue.get(id, "account1")).toBeNull();
  state.queue.close();
});

test("a queued close renews its lease while a slow upload runs", async () => {
  const state = queue();
  state.queue.enqueue({
    accountId: "account1",
    profileId: "profile1",
    registrationId: "registration1",
    expectedVersion: 2,
    payload: payload(),
  });
  const beats: string[] = [];
  let beatsDuringClose = 0;
  const cloud = {
    async heartbeat(registrationId: string) {
      beats.push(registrationId);
      return {};
    },
    async closeOpen(_registrationId: string, request: { expectedVersion: number }) {
      await Bun.sleep(80);
      beatsDuringClose = beats.length;
      return { ok: true as const, status: "accepted" as const, version: request.expectedVersion + 1 };
    },
  };

  expect(await retryPendingSync(state.queue, cloud, "account1", () => true, "device1", 15))
    .toEqual({ accepted: 1, conflicts: 0, failed: 0 });
  expect(beatsDuringClose).toBeGreaterThanOrEqual(2);
  expect(new Set(beats)).toEqual(new Set(["registration1"]));
  const afterClose = beats.length;
  await Bun.sleep(50);
  expect(beats).toHaveLength(afterClose);
  state.queue.close();
});
