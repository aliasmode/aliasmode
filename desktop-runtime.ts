import type { LifecycleAdmissionController } from "./lifecycle-admission.ts";

export const DESKTOP_PROTOCOL = "aliasmode-desktop-v1";
const NONCE_RE = /^[a-f0-9]{64}$/;

export interface DesktopHealthMetadata {
  version: string;
  root: string;
  instance: string;
}

export interface DesktopReadyRecord {
  protocol: typeof DESKTOP_PROTOCOL;
  event: "ready";
  nonce: string;
  pid: number;
  port: number;
}

interface DesktopCredentialResult {
  protocol: typeof DESKTOP_PROTOCOL;
  event: "credential-result";
  nonce: string;
  request: number;
  ok: boolean;
}

interface PendingCredentialRequest {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  failure: string;
}

interface ManagedServer {
  stop(closeActiveConnections?: boolean): void | Promise<void>;
  stopScripts?(): Promise<void>;
}

interface ManagedStore {
  listLaunches(): Array<{ profileId: string }>;
  close(): void;
}

interface ManagedLauncher {
  stop(profileId: string): Promise<boolean>;
}

export interface ManagedDesktopRuntimeOptions {
  server: ManagedServer;
  automationServer?: ManagedServer;
  admission: LifecycleAdmissionController;
  store: ManagedStore;
  launcher: ManagedLauncher;
  /** Ends profile opens in progress first, so quitting does not wait for them. */
  cancelOpens?: () => void;
  remoteShutdown?: (remainingMs: number) => Promise<void>;
  stopInbox?: () => void | Promise<void>;
  wait?: (ms: number) => Promise<void>;
  shutdownTimeoutMs?: number;
  /** How long open requests, then running scripts, get to end before the browsers are closed. */
  settleMs?: { requests: number; scripts: number };
}

export function agentControlNonce(
  env: Record<string, string | undefined>,
): string | null {
  const nonce = env.ALIASMODE_AGENT_NONCE;
  if (nonce === undefined) return null;
  if (!NONCE_RE.test(nonce)) {
    throw new Error("ALIASMODE_AGENT_NONCE must be 64 lowercase hexadecimal characters");
  }
  return nonce;
}

export function desktopHealthMetadata(
  env: Record<string, string | undefined>,
  root: string | undefined,
): DesktopHealthMetadata | null {
  const desktop = env.ALIASMODE_DESKTOP_NONCE !== undefined || root !== undefined;
  if (!desktop) return null;
  const instance = env.ALIASMODE_DESKTOP_NONCE ?? "";
  const version = env.ALIASMODE_DESKTOP_VERSION ?? "";
  if (!NONCE_RE.test(instance)) throw new Error("ALIASMODE_DESKTOP_NONCE must be 64 lowercase hexadecimal characters");
  if (!version.trim()) throw new Error("ALIASMODE_DESKTOP_VERSION is required in desktop mode");
  if (!root) throw new Error("--desktop-root is required in desktop mode");
  return { instance, version: version.trim(), root };
}

export function desktopReadyRecord(nonce: string, port: number, pid = process.pid): DesktopReadyRecord {
  if (!NONCE_RE.test(nonce)) throw new Error("desktop readiness nonce is invalid");
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("desktop readiness port is invalid");
  if (!Number.isInteger(pid) || pid < 1) throw new Error("desktop readiness pid is invalid");
  return { protocol: DESKTOP_PROTOCOL, event: "ready", nonce, pid, port };
}

export function isDesktopShutdownCommand(line: string, nonce: string): boolean {
  if (!NONCE_RE.test(nonce)) return false;
  try {
    const value = JSON.parse(line) as Record<string, unknown>;
    return value.protocol === DESKTOP_PROTOCOL && value.command === "shutdown" && value.nonce === nonce;
  } catch {
    return false;
  }
}

export class DesktopCredentialBridge {
  private request = 0;
  private readonly pending = new Map<number, PendingCredentialRequest>();

  constructor(
    private readonly nonce: string,
    private readonly write: (line: string) => void = (line) => { process.stdout.write(line); },
    private readonly timeoutMs = 10_000,
  ) {
    if (!NONCE_RE.test(nonce)) throw new Error("desktop credential nonce is invalid");
  }

  persistRefreshToken(secret: string): Promise<void> {
    return this.send("credential-set", "refresh_token", secret);
  }

  async clearCloudSessionCredentials(): Promise<void> {
    // Keep the queue key. Signed-out captures remain encrypted and must survive
    // until the same account authenticates and can retry them.
    const results = await Promise.allSettled([
      this.send("credential-delete", "refresh_token"),
      this.send("credential-delete", "device_credential"),
    ]);
    if (results.some((result) => result.status === "rejected")) {
      throw new Error("Windows Credential Manager could not clear Cloud credentials");
    }
  }

  private send(event: "credential-set" | "credential-delete", key: string, secret?: string): Promise<void> {
    const request = ++this.request;
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(request);
        reject(new Error("desktop credential operation timed out"));
      }, this.timeoutMs);
      this.pending.set(request, {
        resolve,
        reject,
        timer,
        failure: event === "credential-set"
          ? "Windows Credential Manager rejected the rotated refresh token"
          : "Windows Credential Manager could not clear Cloud credentials",
      });
      try {
        this.write(`${JSON.stringify({
          protocol: DESKTOP_PROTOCOL,
          event,
          nonce: this.nonce,
          request,
          key,
          ...(secret === undefined ? {} : { secret }),
        })}\n`);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(request);
        reject(error instanceof Error ? error : new Error("desktop credential request failed"));
      }
    });
  }

  handleLine(line: string): boolean {
    let result: DesktopCredentialResult;
    try {
      result = JSON.parse(line) as DesktopCredentialResult;
    } catch {
      return false;
    }
    if (
      result.protocol !== DESKTOP_PROTOCOL
      || result.event !== "credential-result"
      || result.nonce !== this.nonce
      || !Number.isSafeInteger(result.request)
      || typeof result.ok !== "boolean"
    ) return false;
    const pending = this.pending.get(result.request);
    if (!pending) return false;
    this.pending.delete(result.request);
    clearTimeout(pending.timer);
    if (result.ok) pending.resolve();
    else pending.reject(new Error(pending.failure));
    return true;
  }
}

async function beforeDeadline<T>(pending: Promise<T>, deadline: number): Promise<T> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error("desktop shutdown deadline expired");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("desktop shutdown deadline expired")), remaining);
  });
  try {
    return await Promise.race([pending, expired]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Wait for `pending`, but no longer than `ms`. One request that never ends (a stuck Cloud call, an
 * open stream) used to take the whole shutdown time, so no browser was closed and an update failed.
 * Bun cannot cut a connection after a graceful stop began; the process exit ends it.
 */
async function settleOrGoOn(pending: Promise<void>, ms: number, what: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<true>((resolve) => { timer = setTimeout(() => resolve(true), ms); });
  try {
    if (await Promise.race([pending.then(() => false), late])) {
      pending.catch(() => {});
      console.error(`desktop shutdown: ${what} did not end in ${ms} ms; closing the browsers now`);
    }
  } finally {
    clearTimeout(timer);
  }
}

async function stopServers(servers: ManagedServer[]): Promise<void> {
  const results = await Promise.allSettled(
    servers.map((server) => Promise.resolve().then(() => server.stop(false))),
  );
  const failure = results.find((result) => result.status === "rejected");
  if (failure?.status === "rejected") throw failure.reason;
}

export class ManagedDesktopRuntime {
  private shutdownInFlight: Promise<void> | null = null;

  constructor(private readonly options: ManagedDesktopRuntimeOptions) {}

  shutdown(): Promise<void> {
    if (!this.shutdownInFlight) this.shutdownInFlight = this.runShutdown();
    return this.shutdownInFlight;
  }

  private async runShutdown(): Promise<void> {
    const {
      server,
      automationServer,
      admission,
      store,
      launcher,
      cancelOpens,
      remoteShutdown,
      stopInbox = () => {},
      wait = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
      shutdownTimeoutMs = 7 * 60_000,
      settleMs = { requests: 10_000, scripts: 30_000 },
    } = this.options;

    const deadline = Date.now() + shutdownTimeoutMs;
    let failure: unknown;
    try {
      cancelOpens?.();
      await settleOrGoOn(stopServers([
        server,
        ...(automationServer ? [automationServer] : []),
      ]), settleMs.requests, "an open request");
      await settleOrGoOn(server.stopScripts?.() ?? Promise.resolve(), settleMs.scripts, "a script or agent run");
      try {
        await beforeDeadline(Promise.resolve(stopInbox()), deadline);
      } catch (error) {
        failure ??= error;
      }
      while (admission.stats().inFlight > 0 || admission.stats().queued > 0) {
        if (Date.now() >= deadline) throw new Error("lifecycle requests did not settle before desktop shutdown");
        await wait(25);
      }

      if (remoteShutdown) {
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) throw new Error("desktop shutdown deadline expired before remote cleanup");
        await beforeDeadline(remoteShutdown(remainingMs), deadline);
      } else {
        const failed: string[] = [];
        for (const { profileId } of store.listLaunches()) {
          try {
            if (await beforeDeadline(launcher.stop(profileId), deadline) !== true) failed.push(profileId);
          } catch {
            failed.push(profileId);
          }
        }
        if (failed.length) {
          throw new Error(`browser teardown was not confirmed for ${failed.length} profile(s)`);
        }
      }
    } catch (error) {
      failure ??= error;
    } finally {
      try {
        store.close();
      } catch (error) {
        failure ??= error;
      }
    }

    if (failure) throw failure;
  }
}
