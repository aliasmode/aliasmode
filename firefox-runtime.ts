import { randomBytes, randomInt, createHash } from "node:crypto";
import { closeSync, createReadStream, openSync, readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import {
  PLAYWRIGHT_MAX_MESSAGE_BYTES,
  PLAYWRIGHT_PROTOCOL_VERSION,
  playwrightWorkerEnvironment,
  resolvePlaywrightRuntime,
} from "./playwright-runtime.ts";

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export interface FirefoxOwner {
  endpoint: string;
  token: string;
  pid: number;
  browserPid: number;
  generation: string;
  binaryPath?: string;
}

export interface FirefoxReservation {
  endpoint: string;
  token: string;
  generation: string;
}

export interface StartFirefoxOwnerInput {
  profileId: string;
  executablePath: string;
  executableSha256: string;
  userDataDir: string;
  sessionGeneration?: string;
  config: Record<string, JsonValue>;
  /** Preferences the engine applies at startup (CAMOU_PREFS_n). */
  prefs?: Record<string, JsonValue>;
  /** The browser's FONTCONFIG_FILE on Linux: the profile's text bucket (real-variation.ts). */
  fontconfigFile?: string;
  /** The browser's TZ on Linux and macOS: the profile's zone (launcher.ts browserTimezone). */
  timezone?: string;
  /** On a Mac, the name of the profile's folders for compiled shaders (launcher.ts macShaderCacheName). They must exist. */
  shaderCache?: string;
  proxy?: { server: string; username?: string; password?: string; bypass?: string };
  headless?: boolean;
  args?: string[];
  timeoutMs?: number;
}

export interface FirefoxOwnerCallbacks {
  reservation?: FirefoxReservation;
  /** Ends a start that is not ready yet. */
  signal?: AbortSignal;
  onSpawn?: (owner: FirefoxOwner) => void | Promise<void>;
  onReady?: (owner: FirefoxOwner) => void | Promise<void>;
  /** The worker ended on its own or was stopped: exit code, signal and the last lines it wrote to stderr. */
  onExit?: (info: { code: number | null; signal: string | null; stderrTail: string }) => void;
}

/** One log line for an ended worker. The tail is the worker's own error text, never page data. */
export function firefoxOwnerExitLine(info: { code: number | null; signal: string | null; stderrTail: string }): string {
  const tail = info.stderrTail.trim().split(/\r?\n/).slice(-6).join(" | ").slice(-600);
  return `Firefox owner exited code=${info.code ?? "none"} signal=${info.signal ?? "none"}${tail ? ` stderr: ${tail}` : ""}`;
}

export interface FirefoxOwnerErrorDetails {
  operation?: string;
  outcome?: string;
}

export class FirefoxOwnerError extends Error {
  constructor(
    readonly code: "invalid_request" | "invalid_response" | "operation_failed" | "runtime_unavailable" | "timeout",
    message: string,
    readonly details?: FirefoxOwnerErrorDetails,
  ) {
    super(message);
    this.name = "FirefoxOwnerError";
  }
}

const owners = new Map<string, FirefoxOwner>();

function endpointUrl(endpoint: string): URL {
  let parsed: URL;
  try { parsed = new URL(endpoint); } catch { throw new FirefoxOwnerError("invalid_request", "Firefox owner endpoint is invalid"); }
  if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1" || !parsed.port || parsed.pathname !== "/") {
    throw new FirefoxOwnerError("invalid_request", "Firefox owner endpoint is invalid");
  }
  return parsed;
}

function endpointKey(endpoint: string, generation: string): string {
  const parsed = endpointUrl(endpoint);
  return `firefox://127.0.0.1:${parsed.port}/${encodeURIComponent(generation)}`;
}

function responseError(code: string, message: string, details?: FirefoxOwnerErrorDetails): FirefoxOwnerError {
  const valid = ["invalid_request", "invalid_response", "operation_failed", "runtime_unavailable", "timeout"] as const;
  return new FirefoxOwnerError(valid.includes(code as typeof valid[number]) ? code as typeof valid[number] : "operation_failed", message, details);
}

function requestSignal(options: { signal?: AbortSignal; timeoutMs?: number }) {
  if (options.timeoutMs !== undefined && (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1)) {
    throw new FirefoxOwnerError("invalid_request", "Firefox owner timeout is invalid");
  }
  if (!options.signal && options.timeoutMs === undefined) return { signal: undefined, dispose() {}, timedOut: () => false };
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  if (options.signal?.aborted) abort();
  else options.signal?.addEventListener("abort", abort, { once: true });
  const timer = options.timeoutMs === undefined ? undefined : setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs);
  return {
    signal: controller.signal,
    dispose() {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
    },
    timedOut: () => timedOut,
  };
}

async function readResponse(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > PLAYWRIGHT_MAX_MESSAGE_BYTES) throw new FirefoxOwnerError("invalid_response", "Firefox owner response exceeded its limit");
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const body = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(body);
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

// Only a number: this process must not open the port to test it. On Windows a browser that started at
// that moment inherited the open port and kept it, so Firefox could not have it. The worker takes
// another port when this one is in use. No system hands out ports in this range by itself.
const OWNER_PORTS = { from: 21_000, count: 11_000 };

export async function reserveFirefoxOwner(): Promise<FirefoxReservation> {
  const port = OWNER_PORTS.from + randomInt(OWNER_PORTS.count);
  return {
    endpoint: `http://127.0.0.1:${port}/`,
    token: randomBytes(32).toString("hex"),
    generation: randomBytes(16).toString("hex"),
  };
}

export function firefoxOwnerReady(response: unknown): FirefoxOwner {
  const value: any = response;
  if (value?.version !== PLAYWRIGHT_PROTOCOL_VERSION) {
    throw new FirefoxOwnerError("invalid_response", "Firefox owner readiness is invalid");
  }
  if (value.ok === false) {
    throw responseError(value.error?.code, "Firefox owner failed before ready");
  }
  if (value.ok !== true
    || typeof value.result?.endpoint !== "string" || typeof value.result?.generation !== "string"
    || !Number.isSafeInteger(value.result?.pid) || !Number.isSafeInteger(value.result?.browserPid)) {
    throw new FirefoxOwnerError("invalid_response", "Firefox owner readiness is invalid");
  }
  return value.result;
}

export function readReady(child: ChildProcess, timeoutMs?: number, signal?: AbortSignal): Promise<FirefoxOwner> {
  return new Promise((resolve, reject) => {
    let output = "";
    let settled = false;
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
      try { child.kill(); } catch {}
      fail(new FirefoxOwnerError("timeout", "Firefox owner readiness timed out"));
    }, timeoutMs);
    const abort = () => {
      try { child.kill(); } catch {}
      fail(new FirefoxOwnerError("operation_failed", "Firefox start was cancelled"));
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(error);
    };
    const succeed = (owner: FirefoxOwner) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      resolve(owner);
    };
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
    child.once("error", () => fail(new FirefoxOwnerError("runtime_unavailable", "Firefox owner could not start")));
    child.once("close", () => fail(new FirefoxOwnerError("runtime_unavailable", "Firefox owner stopped before ready")));
    child.stdout?.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      output += chunk.toString();
      if (Buffer.byteLength(output) > PLAYWRIGHT_MAX_MESSAGE_BYTES) {
        fail(new FirefoxOwnerError("invalid_response", "Firefox owner readiness exceeded its limit"));
        return;
      }
      const newline = output.indexOf("\n");
      if (newline < 0) return;
      let response: any;
      try { response = JSON.parse(output.slice(0, newline)); } catch { fail(new FirefoxOwnerError("invalid_response", "Firefox owner readiness is invalid")); return; }
      try { succeed(firefoxOwnerReady(response)); }
      catch (error) { fail(error instanceof Error ? error : new FirefoxOwnerError("invalid_response", "Firefox owner readiness is invalid")); }
    });
  });
}

interface FirefoxWorker {
  child: ChildProcess;
  generation: string;
  environment: string;
  /** A file, not a pipe: the worker outlives this app on a restart, and a closed stderr pipe would fault it. */
  stderrPath?: string;
}

function spawnFirefoxWorker(generation: string): FirefoxWorker {
  const runtime = resolvePlaywrightRuntime();
  const workerPath = runtime.kind === "source"
    ? join(import.meta.dir, "firefox-worker.mjs")
    : join(runtime.root, "firefox-worker.mjs");
  const env = playwrightWorkerEnvironment();
  let stderrPath: string | undefined;
  let stderrFd: number | "ignore" = "ignore";
  try {
    stderrPath = join(tmpdir(), `aliasmode-firefox-owner-${randomBytes(8).toString("hex")}.log`);
    stderrFd = openSync(stderrPath, "a");
  } catch { stderrPath = undefined; }
  try {
    const child = spawn(runtime.nodeExecutable, [workerPath, `--aliasmode-firefox-owner=${generation}`], {
      detached: true,
      windowsHide: true,
      stdio: ["pipe", "pipe", stderrFd],
      env,
    });
    child.stdin?.on("error", () => {});
    return { child, generation, environment: JSON.stringify(env), stderrPath };
  } finally {
    if (typeof stderrFd === "number") try { closeSync(stderrFd); } catch {}
  }
}

// Node needs about half a second to load Playwright, which is most of the time between a click on Open and
// the Firefox window. So the app keeps one worker that has loaded it and waits for a profile.
let spare: FirefoxWorker | undefined;
let keepSpare = false;

function prepareSpareWorker(): void {
  if (!keepSpare || spare) return;
  let worker: FirefoxWorker;
  // Without a spare the next open starts its own worker, and reports what is wrong.
  try { worker = spawnFirefoxWorker(randomBytes(16).toString("hex")); } catch { return; }
  spare = worker;
  const gone = () => {
    if (spare !== worker) return;
    spare = undefined;
    if (worker.stderrPath) try { unlinkSync(worker.stderrPath); } catch {}
  };
  worker.child.once("error", gone);
  worker.child.once("exit", gone);
  worker.child.unref();
  (worker.child.stdin as any)?.unref?.();
  (worker.child.stdout as any)?.unref?.();
}

function takeSpareWorker(): FirefoxWorker | undefined {
  const worker = spare;
  if (!worker?.child.pid) return undefined;
  // The browser gets the worker's environment, so a spare from before a change is of no use.
  if (worker.environment !== JSON.stringify(playwrightWorkerEnvironment())) { stopSpareWorker(); return undefined; }
  spare = undefined;
  return worker;
}

function stopSpareWorker(): void {
  const worker = spare;
  spare = undefined;
  if (!worker) return;
  try { worker.child.kill(); } catch {}
  if (worker.stderrPath) try { unlinkSync(worker.stderrPath); } catch {}
}

/**
 * Keep a loaded worker for the next Firefox start while this process runs: from now on, or after the
 * first start. Returns a function that ends this.
 */
export function keepFirefoxWorkerReady(now: boolean): () => void {
  if (!keepSpare) process.once("exit", stopSpareWorker);
  keepSpare = true;
  if (now) prepareSpareWorker();
  return () => {
    keepSpare = false;
    process.off("exit", stopSpareWorker);
    stopSpareWorker();
  };
}

export async function startFirefoxOwner(
  input: StartFirefoxOwnerInput,
  callbacks: FirefoxOwnerCallbacks = {},
): Promise<FirefoxOwner> {
  if (!input || typeof input.profileId !== "string" || !input.profileId
    || typeof input.executablePath !== "string" || !input.executablePath
    || typeof input.executableSha256 !== "string" || !/^[a-f0-9]{64}$/.test(input.executableSha256)
    || typeof input.userDataDir !== "string" || !input.userDataDir
    || !input.config || typeof input.config !== "object" || Array.isArray(input.config)
    || (input.prefs !== undefined && (!input.prefs || typeof input.prefs !== "object" || Array.isArray(input.prefs)))
    || (input.timeoutMs !== undefined && (!Number.isSafeInteger(input.timeoutMs) || input.timeoutMs < 1))) {
    throw new FirefoxOwnerError("invalid_request", "Firefox owner input is invalid");
  }
  try { JSON.stringify([input.config, input.prefs]); } catch { throw new FirefoxOwnerError("invalid_request", "Firefox owner input is invalid"); }
  if (await sha256File(input.executablePath) !== input.executableSha256) {
    throw new FirefoxOwnerError("operation_failed", "Firefox executable changed before launch");
  }
  let reservation = callbacks.reservation ?? await reserveFirefoxOwner();
  endpointUrl(reservation.endpoint);
  if (typeof reservation.token !== "string" || !reservation.token || typeof reservation.generation !== "string" || !reservation.generation) {
    throw new FirefoxOwnerError("invalid_request", "Firefox owner reservation is invalid");
  }
  let worker: FirefoxWorker;
  try { worker = takeSpareWorker() ?? spawnFirefoxWorker(reservation.generation); }
  catch { throw new FirefoxOwnerError("runtime_unavailable", "Firefox owner could not start"); }
  const { child, stderrPath } = worker;
  // A worker is found by the generation on its command line, and a spare has its own.
  reservation = { ...reservation, generation: worker.generation };
  child.once("exit", (code, signal) => {
    let stderrTail = "";
    if (stderrPath) {
      try { stderrTail = readFileSync(stderrPath, "utf8").slice(-2000); } catch {}
      try { unlinkSync(stderrPath); } catch {}
    }
    try { callbacks.onExit?.({ code, signal, stderrTail }); } catch {}
  });
  if (!child.pid || !child.stdin) {
    child.kill();
    throw new FirefoxOwnerError("runtime_unavailable", "Firefox owner could not start");
  }
  const provisional: FirefoxOwner = {
    endpoint: reservation.endpoint,
    token: reservation.token,
    generation: reservation.generation,
    pid: child.pid,
    browserPid: 0,
    binaryPath: child.spawnfile,
  };
  try {
    await callbacks.onSpawn?.(provisional);
  } catch {
    child.kill();
    throw new FirefoxOwnerError("operation_failed", "Firefox owner reservation was not saved");
  }
  const ready = readReady(child, input.timeoutMs, callbacks.signal);
  // The line end ends the request. On Windows a browser that started while a spare waited can hold a copy
  // of this pipe, and the worker would then never see the pipe close.
  child.stdin.end(`${JSON.stringify({ version: PLAYWRIGHT_PROTOCOL_VERSION, ...input, owner: reservation })}\n`);
  let owner: FirefoxOwner;
  try {
    const result = await ready;
    if (result.generation !== reservation.generation || result.pid !== child.pid) {
      throw new FirefoxOwnerError("invalid_response", "Firefox owner readiness is invalid");
    }
    endpointUrl(result.endpoint);
    owner = { ...provisional, endpoint: result.endpoint, browserPid: result.browserPid };
    firefoxEndpoint(owner);
    await callbacks.onReady?.(owner);
  } catch (error) {
    child.kill();
    throw error;
  } finally { prepareSpareWorker(); }
  child.unref();
  (child.stdout as any)?.unref?.();
  return owner;
}

export function firefoxEndpoint(owner: FirefoxOwner): string {
  const endpoint = endpointKey(owner.endpoint, owner.generation);
  owners.set(endpoint, owner);
  return endpoint;
}

export function firefoxOwnerForEndpoint(endpoint: string): FirefoxOwner | undefined {
  return owners.get(endpoint);
}

export function forgetFirefoxOwner(owner: FirefoxOwner): void {
  owners.delete(endpointKey(owner.endpoint, owner.generation));
}

export async function callFirefoxOwner<T>(
  owner: FirefoxOwner,
  operation: string,
  payload: unknown,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<T> {
  if (typeof operation !== "string" || !operation || !payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new FirefoxOwnerError("invalid_request", "Firefox owner request is invalid");
  }
  const request = JSON.stringify({
    version: PLAYWRIGHT_PROTOCOL_VERSION,
    operation,
    payload: { ...(payload as Record<string, unknown>), ownerGeneration: owner.generation },
  });
  if (Buffer.byteLength(request) > PLAYWRIGHT_MAX_MESSAGE_BYTES) {
    throw new FirefoxOwnerError("invalid_request", "Firefox owner request exceeded its limit");
  }
  const abort = requestSignal(options);
  let response: Response;
  try {
    response = await fetch(owner.endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${owner.token}`, "content-type": "application/json" },
      body: request,
      signal: abort.signal,
    });
    const body = await readResponse(response);
    let value: any;
    try { value = JSON.parse(body); } catch { throw new FirefoxOwnerError("invalid_response", "Firefox owner response is invalid"); }
    if (value?.version !== PLAYWRIGHT_PROTOCOL_VERSION || typeof value.ok !== "boolean") {
      throw new FirefoxOwnerError("invalid_response", "Firefox owner response is invalid");
    }
    if (!value.ok) throw responseError(value.error?.code, value.error?.message || "Firefox owner operation failed", value.error?.details);
    if (!response.ok) throw new FirefoxOwnerError("operation_failed", "Firefox owner operation failed");
    return value.result as T;
  } catch (error) {
    if (error instanceof FirefoxOwnerError) throw error;
    if (abort.timedOut()) throw new FirefoxOwnerError("timeout", "Firefox owner operation timed out");
    throw new FirefoxOwnerError("runtime_unavailable", "Firefox owner is unavailable");
  } finally { abort.dispose(); }
}

export async function closeFirefoxOwner(owner: FirefoxOwner, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<void> {
  await callFirefoxOwner(owner, "close", {}, options);
  forgetFirefoxOwner(owner);
}
