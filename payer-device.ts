import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { defaultOperatorName } from "./operator.ts";

/** The operating system's own id of this computer. It stays the same across sign-outs, new accounts and reinstalls. */
export async function osMachineId(platform: NodeJS.Platform = process.platform): Promise<string | null> {
  if (platform === "linux") {
    for (const path of ["/etc/machine-id", "/var/lib/dbus/machine-id"]) {
      const id = (await readFile(path, "utf8").catch(() => "")).trim();
      if (id) return id;
    }
    return null;
  }
  const query: [string, string[], RegExp] | null = platform === "win32"
    ? ["reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"], /MachineGuid\s+REG_SZ\s+(\S+)/]
    : platform === "darwin" ? ["ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], /"IOPlatformUUID" = "([^"]+)"/]
    : null;
  if (!query) return null;
  const [command, args, pattern] = query;
  const output = await new Promise<string>((done) =>
    execFile(command, args, { timeout: 5000, windowsHide: true }, (error, stdout) => done(error ? "" : String(stdout))));
  return pattern.exec(output)?.[1] ?? null;
}

/** Only this hash leaves the computer, never the raw id. */
export const payerDeviceHash = (raw: string) => `app:${createHash("sha256").update(`aliasmode-payer:${raw}`).digest("hex")}`;

let cached: Promise<string | undefined> | undefined;

/**
 * Sent with every deposit and card or crypto support payment, so NobleProxy can block card testing on this
 * computer across new accounts. Without an operating-system id it falls back to the install's own saved id.
 */
export function payerDeviceId(databasePath?: string): Promise<string | undefined> {
  cached ??= osMachineId().catch(() => null).then((id) => {
    const raw = id ?? (databasePath ? defaultOperatorName(databasePath) : null);
    return raw ? payerDeviceHash(raw) : undefined;
  });
  return cached;
}
