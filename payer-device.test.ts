import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { osMachineId, payerDeviceHash, payerDeviceId } from "./payer-device.ts";

test("the payer device id is a stable hash, never the raw machine id", async () => {
  expect(payerDeviceHash("machine-1")).toMatch(/^app:[0-9a-f]{64}$/);
  expect(payerDeviceHash("machine-1")).toBe(payerDeviceHash("machine-1"));
  expect(payerDeviceHash("machine-1")).not.toBe(payerDeviceHash("machine-2"));
  const raw = await osMachineId();
  if (process.platform === "linux" && existsSync("/etc/machine-id")) expect(raw).toBeTruthy();
  const dir = mkdtempSync(join(tmpdir(), "payer-device-"));
  try {
    const id = await payerDeviceId(join(dir, "profiles.sqlite"));
    expect(id).toMatch(/^app:[0-9a-f]{64}$/);
    expect(await payerDeviceId(join(dir, "other.sqlite"))).toBe(id);
    if (raw) expect(id).toBe(payerDeviceHash(raw));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
