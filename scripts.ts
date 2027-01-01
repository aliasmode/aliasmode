import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { AgentControlSession, AGENT_CONTROL_PROTOCOL, type AgentControlDeps } from "./agent-control.ts";
import { callFirefoxOwner, type FirefoxOwner } from "./firefox-runtime.ts";
import type { CloudConnectionRuntime } from "./cloud-connection.ts";
import { CloudClient } from "./cloud-client.ts";
import { systemProxyFetch } from "./system-proxy.ts";
import type { ScriptInput, ScriptLanguage, ScriptRecord, ScriptSummary, PublishedScript, PublishScriptInput, PublishedScriptsQuery, ListPublishedScriptsResponse } from "./contracts/cloud-v1.ts";
import { resolvePlaywrightRuntime, type PlaywrightRuntimeLayout } from "./playwright-runtime.ts";
import { PYTHON_RUNTIME_FAILED, type PythonRuntime } from "./python-runtime.ts";
import { CREDENTIAL_FIELDS, LOG_READ_BYTES } from "./script-secrets.ts";

export class ScriptError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function scriptInput(value: any): ScriptInput {
  if (!value || typeof value.name !== "string" || !value.name.trim()
    || typeof value.description !== "string" || typeof value.source !== "string" || !value.source.trim()
    || !["javascript", "python"].includes(value.language)) {
    throw new ScriptError("A name, description, source, and supported language are required");
  }
  return { name: value.name.trim(), description: value.description, language: value.language, source: value.source };
}

function revision(value: unknown): asserts value is number {
  if (!Number.isSafeInteger(value) || Number(value) < 1) throw new ScriptError("A valid expected revision is required");
}

export class ScriptLibrary {
  readonly directory: string;
  private readonly catalog?: CloudClient;
  constructor(root: string, readonly cloudMode: boolean, private readonly cloud?: CloudConnectionRuntime, catalogUrl?: string) {
    this.directory = join(root, "custom-scripts");
    this.catalog = cloud?.client ?? (catalogUrl ? new CloudClient({ baseUrl: catalogUrl, accessToken: () => undefined, fetchFn: systemProxyFetch }) : undefined);
  }

  scope(): string {
    if (!this.cloudMode) return "local";
    const account = this.cloud?.accountId();
    if (!account) throw new ScriptError("Sign in to AliasMode Cloud first", 401);
    return `account-${createHash("sha256").update(account).digest("hex")}`;
  }

  assertScope(scope: string): void {
    if (this.scope() !== scope) throw new ScriptError("The signed-in account changed", 409);
  }

  private cached(scope: string): ScriptRecord[] {
    const path = join(this.directory, `${scope}.json`);
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : [];
  }

  private write(scope: string, scripts: ScriptRecord[]): void {
    this.assertScope(scope);
    mkdirSync(this.directory, { recursive: true });
    const path = join(this.directory, `${scope}.json`);
    const temporary = `${path}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(scripts), { mode: 0o600 });
    try { renameSync(temporary, path); } finally { rmSync(temporary, { force: true }); }
  }

  private cache(scope: string, script: ScriptRecord): ScriptRecord {
    this.write(scope, [...this.cached(scope).filter((item) => item.id !== script.id), script]);
    return script;
  }

  async list(): Promise<ScriptSummary[]> {
    return (await this.info()).scripts;
  }

  async info(): Promise<{ scripts: ScriptSummary[]; canPublish: boolean; publicationDefaults?: { authorName: string } }> {
    const scope = this.scope();
    const response = this.cloudMode ? await this.cloud!.client.listScripts() : { scripts: this.cached(scope), publicationDefaults: undefined };
    this.assertScope(scope);
    return {
      scripts: response.scripts.map(({ source: _source, ...summary }: ScriptRecord | (ScriptSummary & { source?: string })) => summary),
      canPublish: this.cloudMode && !!this.cloud?.accountId(),
      ...(response.publicationDefaults ? { publicationDefaults: response.publicationDefaults } : {}),
    };
  }

  async browse(query: PublishedScriptsQuery = {}): Promise<ListPublishedScriptsResponse> {
    if (!this.catalog) throw new ScriptError("The public library URL is unavailable", 503);
    return this.catalog.listPublishedScripts(query);
  }

  async viewPublished(id: string): Promise<PublishedScript> {
    if (!this.catalog) throw new ScriptError("The public library URL is unavailable", 503);
    return (await this.catalog.getPublishedScript(id)).script;
  }

  async importPublished(id: string): Promise<ScriptRecord> {
    const scope = this.scope();
    const script = await this.viewPublished(id);
    this.assertScope(scope);
    return this.save(scriptInput(script));
  }

  async publish(id: string, input: PublishScriptInput): Promise<PublishedScript> {
    if (!this.cloudMode) throw new ScriptError("Sign in using Cloud mode to publish scripts", 403);
    const scope = this.scope();
    const response = await this.cloud!.client.publishScript(id, input);
    this.assertScope(scope);
    return response.script;
  }

  async unpublish(id: string): Promise<void> {
    if (!this.cloudMode) throw new ScriptError("Sign in using Cloud mode to publish scripts", 403);
    const scope = this.scope();
    await this.cloud!.client.unpublishScript(id);
    this.assertScope(scope);
  }

  async get(id: string): Promise<ScriptRecord> {
    const scope = this.scope();
    if (this.cloudMode) return this.cache(scope, (await this.cloud!.client.getScript(id)).script);
    const script = this.cached(scope).find((item) => item.id === id);
    if (!script) throw new ScriptError("Script not found", 404);
    return script;
  }

  async save(value: ScriptInput, id?: string, expectedRevision?: number): Promise<ScriptRecord> {
    const input = scriptInput(value);
    const scope = this.scope();
    if (id) revision(expectedRevision);
    if (this.cloudMode) {
      const response = id
        ? await this.cloud!.client.updateScript(id, { ...input, expectedRevision: expectedRevision! })
        : await this.cloud!.client.createScript(input);
      return this.cache(scope, response.script);
    }
    const previous = id ? this.cached(scope).find((item) => item.id === id) : undefined;
    if (id && !previous) throw new ScriptError("Script not found", 404);
    if (previous && previous.revision !== expectedRevision) throw new ScriptError("Script changed; reload before saving", 409);
    const now = new Date().toISOString();
    return this.cache(scope, { ...input, id: id ?? randomUUID(), revision: (previous?.revision ?? 0) + 1, createdAt: previous?.createdAt ?? now, updatedAt: now });
  }

  async delete(id: string, expectedRevision: number): Promise<void> {
    revision(expectedRevision);
    const scope = this.scope();
    if (this.cloudMode) await this.cloud!.client.deleteScript(id, expectedRevision);
    else {
      const script = this.cached(scope).find((item) => item.id === id);
      if (!script) throw new ScriptError("Script not found", 404);
      if (script.revision !== expectedRevision) throw new ScriptError("Script changed; reload before deleting", 409);
    }
    this.write(scope, this.cached(scope).filter((script) => script.id !== id));
  }
}

export interface ScriptRun {
  id: string;
  scriptId: string;
  scriptName: string;
  useCredentials: boolean;
  status: "running" | "stopping" | "finished";
  profiles: Array<{ id: string; name: string; status: "queued" | "running" | "succeeded" | "failed" | "cancelled"; error?: string; warning?: string }>;
}

interface RunRequest { scriptId: string; profileIds: string[]; inputs: Record<string, unknown>; useCredentials: boolean; headless?: boolean; concurrency?: number; /** Per profile, the time it starts at (ms since 1970). */ startAt?: Record<string, number> }
interface RunnerInput {
  endpoint: string;
  engine?: "firefox";
  profile: { id: string; name: string; group: string; platform: string };
  inputs: Record<string, unknown>;
  credentials: Record<string, string> | null;
}
export type ScriptExecution = (options: {
  scriptPath: string; language: ScriptLanguage; input: RunnerInput; logFd: number; signal: AbortSignal;
  /** The interpreter of the downloaded Python runtime; packaged Python scripts need it. */
  python?: string;
}) => Promise<void>;

interface ScriptRunner {
  executable: string;
  runner: string;
}

export interface ScriptRuntimeVerificationOptions {
  runtime?: PlaywrightRuntimeLayout;
  env?: NodeJS.ProcessEnv;
  python?: string;
}

function scriptRunnerEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ["APPDATA", "HOME", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "PATH", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "TMP", "USERPROFILE"]) {
    if (source[key] !== undefined) env[key] = source[key];
  }
  return env;
}

function supportsSourceScripts(): boolean {
  return process.platform === "darwin" || (process.platform === "linux" && process.arch === "x64");
}

/** Start the Python runtime download in the background when one of these scripts is Python. */
export function prefetchPythonFor(python: PythonRuntime | undefined, scripts: ReadonlyArray<{ language: ScriptLanguage }>): void {
  if (python && scripts.some((script) => script.language === "python")) python.prefetch();
}

const PYTHON_NOT_READY = "The Python runtime is not ready. Run the script again to download it.";

/** The desktop app runs Python scripts on the downloaded runtime (`python`), a source checkout on python3. */
export function resolveScriptRunner(language: ScriptLanguage, runtime = resolvePlaywrightRuntime(), python?: string): ScriptRunner {
  if (runtime.kind === "source" && !supportsSourceScripts()) {
    throw new ScriptError("Scripts require the packaged desktop runtime", 503);
  }
  if (runtime.kind === "packaged" && language === "python" && !python) throw new ScriptError(PYTHON_NOT_READY, 503);
  return {
    executable: runtime.kind === "source"
      ? language === "python" ? "python3" : runtime.nodeExecutable
      : language === "python" ? python! : runtime.nodeExecutable,
    runner: join(runtime.root, "agent", language === "python" ? "script-runner.py" : "script-runner.mjs"),
  };
}

async function sourceCommandAvailable(executable: string, args: string[], runtime: PlaywrightRuntimeLayout, env: NodeJS.ProcessEnv): Promise<boolean> {
  try {
    const child = Bun.spawn([executable, ...args], { cwd: runtime.root, env, stdout: "ignore", stderr: "ignore" });
    return await child.exited === 0;
  } catch {
    return false;
  }
}

export async function verifyScriptRuntime(language: ScriptLanguage, options: ScriptRuntimeVerificationOptions = {}): Promise<ScriptRunner> {
  const runtime = options.runtime ?? resolvePlaywrightRuntime();
  const resolved = resolveScriptRunner(language, runtime, options.python);
  if (!existsSync(resolved.executable) && runtime.kind === "packaged") {
    throw new ScriptError(language === "python" ? PYTHON_NOT_READY : "The script runtime is missing; update AliasMode", 503);
  }
  if (!existsSync(resolved.runner)) {
    throw new ScriptError(runtime.kind === "source"
      ? "The source script runner is missing; restore the AliasMode source checkout"
      : "The script runtime is missing; update AliasMode", 503);
  }
  if (runtime.kind !== "source") return resolved;

  const env = scriptRunnerEnvironment(options.env);
  const available = language === "javascript"
    ? await sourceCommandAvailable(resolved.executable, ["-e", "const p = require('playwright-core/package.json'); if (+process.versions.node.split('.')[0] < 18 || p.version !== '1.58.2') process.exit(1)"], runtime, env)
    : await sourceCommandAvailable(resolved.executable, ["-c", "from playwright.async_api import async_playwright\nfrom playwright._repo_version import version\nraise SystemExit(not version.startswith('1.58.'))"], runtime, env);
  if (!available) {
    throw new ScriptError(language === "javascript"
      ? "Source JavaScript scripts require Node.js 18 or newer and compatible Playwright 1.58.2 installed"
      : "Source Python scripts require Python 3 with compatible Playwright 1.58.x installed", 503);
  }
  return resolved;
}

export const executeScript: ScriptExecution = async ({ scriptPath, language, input, logFd, signal, python }) => {
  signal.throwIfAborted();
  const { executable, runner } = await verifyScriptRuntime(language, { python });
  signal.throwIfAborted();
  const pythonArgs = ["-u", "-X", "utf8"];
  const child = spawn(executable, [...(language === "python" ? pythonArgs : []), runner, scriptPath], {
    windowsHide: true, detached: process.platform !== "win32", env: scriptRunnerEnvironment(), stdio: ["pipe", logFd, logFd],
  });
  let termination: Promise<void> | undefined;
  const stop = () => {
    termination ??= (async () => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
      if (process.platform === "win32") {
        const kill = Bun.spawn(["taskkill", "/PID", String(child.pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore", windowsHide: true });
        if (await kill.exited !== 0 && child.exitCode === null && child.signalCode === null) throw new Error("Script process termination was not confirmed");
      } else {
        try { process.kill(-child.pid, "SIGKILL"); } catch (error: any) { if (error.code !== "ESRCH") throw error; }
      }
    })().catch((error) => {
      // Keep waiting for exit; browser cleanup must not race a live script.
      writeFileSync(logFd, `\nCould not stop script: ${error instanceof Error ? error.message : String(error)}\n`);
    });
  };
  signal.addEventListener("abort", stop, { once: true });
  const exited = new Promise<number | null>((resolve, reject) => { child.once("error", reject); child.once("exit", resolve); });
  // EOF is reserved for parent death; the runner reads its input from the first line.
  child.stdin!.on("error", () => {});
  child.stdin!.write(`${JSON.stringify(input)}\n`);
  if (signal.aborted) stop();
  try {
    const code = await exited;
    await termination;
    signal.throwIfAborted();
    if (code !== 0) throw new Error(`Script exited with code ${code ?? "unknown"}; see its log`);
  } finally {
    signal.removeEventListener("abort", stop);
    child.stdin!.destroy();
  }
};

interface ActiveRun {
  view: ScriptRun;
  scope: string;
  directory: string;
  logPath: string;
  abort: AbortController;
  done: Promise<void>;
  /** Saved login values of the profiles the run reached; AI clients get the log and errors with these masked. */
  secrets: Set<string>;
}

const MAX_RETAINED_FINISHED_RUNS = 20;

export class ScriptSupervisor {
  private readonly runs = new Map<string, ActiveRun>();
  private latestRunId?: string;
  /** Profile IDs currently owned by an executing profile worker across all concurrent runs. */
  private readonly busyProfiles = new Set<string>();
  private readonly profileWaiters = new Set<() => void>();
  private closing = false;
  private pauses = 0;
  constructor(private readonly options: AgentControlDeps & {
    root: string; library: ScriptLibrary; execute?: ScriptExecution;
    /** The downloaded Python runtime of the desktop app; a source checkout runs python3. */
    python?: PythonRuntime;
  }) {}

  pause(): () => void {
    this.pauses++;
    return () => { this.pauses--; };
  }

  private currentScope(): string | null {
    try {
      return this.options.library.scope();
    } catch (error) {
      if (error instanceof ScriptError && error.status === 401) return null;
      throw error;
    }
  }

  /** Lookup a specific run by id within the current account scope. */
  getRun(id: string): ScriptRun | null {
    const scope = this.currentScope();
    if (!scope) return null;
    const run = this.runs.get(id);
    return run && run.scope === scope ? structuredClone(run.view) : null;
  }

  /** All active (running or stopping) runs in the current account scope, newest first. */
  activeRuns(): ScriptRun[] {
    const scope = this.currentScope();
    if (!scope) return [];
    const result: ScriptRun[] = [];
    for (const run of this.runs.values()) {
      if (run.scope === scope && run.view.status !== "finished") result.push(structuredClone(run.view));
    }
    return result.reverse();
  }

  /** All retained runs (active first, then recently finished) in the current account scope, newest first within each group. */
  listRuns(): ScriptRun[] {
    const scope = this.currentScope();
    if (!scope) return [];
    const active: ScriptRun[] = [];
    const finished: ScriptRun[] = [];
    for (const run of this.runs.values()) {
      if (run.scope !== scope) continue;
      if (run.view.status !== "finished") active.push(structuredClone(run.view));
      else finished.push(structuredClone(run.view));
    }
    return [...active.reverse(), ...finished.reverse()];
  }

  /** Backwards-compatible alias for the latest run (or a specific run by id) in the current account scope. */
  activeRun(): ScriptRun | null {
    return this.status();
  }

  status(id?: string): ScriptRun | null {
    if (id !== undefined) return this.getRun(id);
    const scope = this.currentScope();
    if (!scope) return null;
    const latest = this.latestRunId ? this.runs.get(this.latestRunId) : undefined;
    if (latest && latest.scope === scope) return structuredClone(latest.view);
    let fallback: ActiveRun | undefined;
    for (const run of this.runs.values()) {
      if (run.scope === scope) fallback = run;
    }
    return fallback ? structuredClone(fallback.view) : null;
  }

  start(request: RunRequest): ScriptRun {
    if (this.closing || this.pauses) throw new ScriptError("Script execution is paused while AliasMode changes accounts or shuts down", 409);
    if (!request || typeof request.scriptId !== "string" || !request.scriptId
      || !Array.isArray(request.profileIds) || !request.profileIds.length || !request.profileIds.every((id) => typeof id === "string" && id)
      || !request.inputs || typeof request.inputs !== "object" || Array.isArray(request.inputs) || typeof request.useCredentials !== "boolean"
      || (request.headless !== undefined && typeof request.headless !== "boolean")) {
      throw new ScriptError("Choose a script, profiles, and a JSON object for inputs");
    }
    const concurrency = request.concurrency === undefined ? 10 : request.concurrency;
    if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new ScriptError("Parallel browsers must be a positive whole number");
    const scope = this.options.library.scope();
    this.pruneFinishedRuns();
    mkdirSync(this.options.library.directory, { recursive: true });
    const directory = mkdtempSync(join(this.options.library.directory, "run-"));
    const run: ActiveRun = {
      view: { id: randomUUID(), scriptId: request.scriptId, scriptName: "Script", useCredentials: request.useCredentials, status: "running", profiles: [...new Set(request.profileIds)].map((id) => ({ id, name: id, status: "queued" })) },
      scope, directory, logPath: join(directory, "output.log"), abort: new AbortController(), done: Promise.resolve(), secrets: new Set(),
    };
    writeFileSync(run.logPath, "", { mode: 0o600 });
    this.runs.set(run.view.id, run);
    this.latestRunId = run.view.id;
    run.done = this.run(run, { ...request, concurrency }).finally(() => {
      this.pruneFinishedRuns();
    });
    return structuredClone(run.view);
  }

  async stop(id?: string): Promise<ScriptRun | null> {
    if (id !== undefined) {
      const scope = this.options.library.scope();
      const run = this.runs.get(id);
      if (!run || run.scope !== scope) throw new ScriptError("Run not found", 404);
      if (run.view.status !== "finished") {
        run.view.status = "stopping";
        run.abort.abort();
        await run.done;
      }
      return this.getRun(id);
    }
    const targets = [...this.runs.values()].filter((run) => run.view.status !== "finished");
    for (const run of targets) {
      run.view.status = "stopping";
      run.abort.abort();
    }
    await Promise.all(targets.map((run) => run.done));
    return this.status();
  }

  settled(id?: string): Promise<void> {
    if (id !== undefined) return this.runs.get(id)?.done ?? Promise.resolve();
    const pending = [...this.runs.values()].map((run) => run.done);
    return pending.length ? Promise.all(pending).then(() => undefined) : Promise.resolve();
  }

  /** Up to `length` raw bytes of a run's log from `start`; for finding saved login values around an offset. */
  logBytes(id: string, start: number, length: number): Buffer {
    const fd = openSync(this.logRun(id, start).logPath, "r");
    try {
      const buffer = Buffer.alloc(Math.max(0, length));
      return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, start));
    } finally { closeSync(fd); }
  }

  /** The saved login values of the run's profiles; empty for an unknown run. */
  secrets(id: string): string[] {
    const run = this.runs.get(id);
    return run ? [...run.secrets] : [];
  }

  /** True while any active run has this profile queued or running, in any account. */
  usesProfile(profileId: string): boolean {
    if (this.busyProfiles.has(profileId)) return true;
    for (const { view } of this.runs.values()) {
      if (view.status !== "finished"
        && view.profiles.some((item) => item.id === profileId && (item.status === "queued" || item.status === "running"))) {
        return true;
      }
    }
    return false;
  }

  async shutdown(): Promise<void> {
    this.closing = true;
    const all = [...this.runs.values()];
    for (const run of all) run.abort.abort();
    await Promise.all(all.map((run) => run.done));
    for (const run of all) rmSync(run.directory, { recursive: true, force: true });
  }

  private pruneFinishedRuns(): void {
    const finished = [...this.runs.values()].filter((run) => run.view.status === "finished" && run.view.id !== this.latestRunId);
    while (finished.length > MAX_RETAINED_FINISHED_RUNS) {
      const oldest = finished.shift()!;
      this.runs.delete(oldest.view.id);
      rmSync(oldest.directory, { recursive: true, force: true });
    }
  }

  private notifyProfileRelease(): void {
    const waiters = [...this.profileWaiters];
    this.profileWaiters.clear();
    for (const wake of waiters) wake();
  }

  private waitForProfileRelease(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.resolve();
    const { promise, resolve } = Promise.withResolvers<void>();
    const done = () => {
      this.profileWaiters.delete(done);
      signal.removeEventListener("abort", done);
      resolve();
    };
    this.profileWaiters.add(done);
    signal.addEventListener("abort", done, { once: true });
    return promise;
  }

  private logRun(id: string, offset: number): ActiveRun {
    const run = this.runs.get(id);
    if (!run || run.scope !== this.options.library.scope()) throw new ScriptError("Run not found", 404);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new ScriptError("Invalid log offset");
    return run;
  }

  log(id: string, offset: number): { text: string; nextOffset: number } {
    const run = this.logRun(id, offset);
    const fd = openSync(run.logPath, "r");
    try {
      const buffer = Buffer.alloc(LOG_READ_BYTES);
      const length = readSync(fd, buffer, 0, buffer.length, offset);
      // Keep an incomplete UTF-8 character for the next poll.
      let end = length;
      let start = length - 1;
      while (start >= 0 && (buffer[start]! & 0xc0) === 0x80) start--;
      const lead = buffer[start] ?? 0;
      const width = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
      if (start >= 0 && length - start < width && (length === buffer.length || run.view.status !== "finished")) end = start;
      return { text: buffer.subarray(0, end).toString("utf8"), nextOffset: offset + end };
    } finally { closeSync(fd); }
  }

  /**
   * Wait for the downloaded Python runtime before a Python script opens any profile. The
   * first run downloads it and writes the progress to the run log; Stop ends the wait.
   */
  private async preparePython(fd: number, signal: AbortSignal): Promise<string | undefined> {
    const python = this.options.python;
    if (!python) return undefined;
    if (python.installed()) return python.executable;
    writeFileSync(fd, `Downloading the Python runtime for Python scripts (${Math.round(python.totalBytes / 1e6)} MB, once)\n`);
    let reported = -1;
    const unsubscribe = python.onProgress(({ receivedBytes, totalBytes }) => {
      const percent = Math.floor(receivedBytes * 10 / totalBytes) * 10;
      if (percent <= reported) return;
      reported = percent;
      writeFileSync(fd, `Python runtime download: ${percent}%\n`);
    });
    let abort = () => {};
    try {
      const executable = await Promise.race([
        python.ensure(),
        new Promise<never>((_, reject) => {
          abort = () => reject(signal.reason);
          signal.addEventListener("abort", abort, { once: true });
        }),
      ]);
      writeFileSync(fd, "Python runtime ready\n");
      return executable;
    } catch (error) {
      signal.throwIfAborted();
      writeFileSync(fd, `Python runtime download failed: ${error instanceof Error ? error.message : String(error)}\n`);
      throw new ScriptError(PYTHON_RUNTIME_FAILED, 503);
    } finally {
      unsubscribe();
      signal.removeEventListener("abort", abort);
    }
  }

  private async run(run: ActiveRun, request: RunRequest & { concurrency: number }): Promise<void> {
    const signal = run.abort.signal;
    const fd = openSync(run.logPath, "a");
    try {
      const script = await this.options.library.get(request.scriptId);
      this.options.library.assertScope(run.scope);
      run.view.scriptName = script.name;
      const python = script.language === "python" ? await this.preparePython(fd, signal) : undefined;
      if (!this.options.execute) await verifyScriptRuntime(script.language, { python });
      const path = join(run.directory, script.language === "python" ? "script.py" : "script.mjs");
      writeFileSync(path, script.source, { mode: 0o600 });
      const runProfile = async (item: ScriptRun["profiles"][number]) => {
        if (signal.aborted) { item.status = "cancelled"; return; }
        const session = new AgentControlSession(this.options, signal);
        const warn = (text: string) => { item.warning = item.warning ? `${item.warning}; ${text}` : text; };
        let owned = false;
        let endpoint: string | undefined;
        const call = async (method: string) => {
          const response = await session.enqueue(JSON.stringify({
            protocol: AGENT_CONTROL_PROTOCOL, id: 1, method,
            params: {
              profileId: item.id,
              ...(method === "browser.close" ? { expectedEndpoint: endpoint } : {}),
              ...(method === "browser.open" && request.headless !== undefined ? { headless: request.headless } : {}),
            },
          }));
          if (!response.ok) throw new Error(response.error?.message ?? "Browser operation failed");
          return response.result as { ws: string; ownedByConnection: boolean; sync?: string };
        };
        try {
          this.options.library.assertScope(run.scope);
          let cloudProfile;
          if (this.options.library.cloudMode) {
            const response = await this.options.cloudConnection!.client.getProfile(item.id);
            if (response.profile.permission !== "edit") throw new ScriptError("Profile edit access is required", 403);
            cloudProfile = response.payload.profile;
          }
          signal.throwIfAborted();
          this.options.library.assertScope(run.scope);
          item.status = "running";
          const opened = await call("browser.open") as { ws?: string; engine?: string; ownedByConnection: boolean; warning?: string };
          owned = opened.ownedByConnection;
          endpoint = opened.ws;
          // A hidden run shows no window, so the run keeps what the open warned about, such as a failed proxy timezone lookup.
          if (opened.warning) warn(opened.warning);
          signal.throwIfAborted();
          this.options.library.assertScope(run.scope);
          const profile = this.options.store.getProfile(item.id) ?? cloudProfile;
          if (!profile) throw new ScriptError("Profile not found", 404);
          for (const key of CREDENTIAL_FIELDS) {
            const value = (profile as unknown as Record<string, unknown>)[key];
            if (typeof value === "string" && value) run.secrets.add(value);
          }
          item.name = profile.name;
          writeFileSync(fd, `\n--- ${profile.name || item.id} ---\n`);
          if (opened.warning) writeFileSync(fd, `Warning: ${opened.warning}\n`);
          const input = {
            profile: { id: item.id, name: profile.name, group: profile.group, platform: profile.platform ?? "" },
            inputs: request.inputs,
            credentials: request.useCredentials ? Object.fromEntries(CREDENTIAL_FIELDS.map((key) => [key, (profile as unknown as Record<string, string>)[key] ?? ""])) : null,
          };
          if (opened.engine === "firefox") {
            const launch = this.options.store.getLaunch(item.id) as { firefoxOwner?: FirefoxOwner } | null;
            if (!launch?.firefoxOwner) throw new ScriptError("Firefox browser owner is unavailable", 503);
            const { endpoint } = await callFirefoxOwner<{ endpoint?: unknown }>(launch.firefoxOwner, "playwright-endpoint", {}, { signal });
            if (typeof endpoint !== "string" || !endpoint) throw new ScriptError("Firefox browser endpoint is unavailable", 503);
            await (this.options.execute ?? executeScript)({
              scriptPath: path, language: script.language, logFd: fd, signal, python,
              input: { endpoint, engine: "firefox", ...input },
            });
          } else {
            await (this.options.execute ?? executeScript)({
              scriptPath: path, language: script.language, logFd: fd, signal, python,
              input: { endpoint: opened.ws!, ...input },
            });
          }
          item.status = signal.aborted ? "cancelled" : "succeeded";
        } catch (error) {
          item.status = signal.aborted ? "cancelled" : "failed";
          if (!signal.aborted) item.error = error instanceof Error ? error.message : "Script failed";
        } finally {
          if (owned) {
            try {
              const closed = await call("browser.close");
              if (closed.sync && closed.sync !== "complete") warn(`Profile session save: ${closed.sync}`);
            } catch (error) {
              warn(error instanceof Error ? error.message : "Browser cleanup was not confirmed");
              // Durable browser ownership remains with the launcher; do not retry against a replacement browser.
              await call("browser.detach").catch(() => {});
            }
          }
          await session.disconnect();
        }
      };
      const startAt = (id: string) => request.startAt?.[id] ?? 0;
      const pending = [...run.view.profiles].sort((a, b) => startAt(a.id) - startAt(b.id));
      const takeNextProfile = async (): Promise<ScriptRun["profiles"][number] | null> => {
        while (pending.length > 0) {
          if (signal.aborted) {
            for (const item of pending.splice(0)) item.status = "cancelled";
            return null;
          }
          // Pick the first pending profile not currently held by another concurrent run so busy
          // profiles never block unrelated profiles in the same run.
          const index = pending.findIndex((item) => !this.busyProfiles.has(item.id));
          if (index >= 0) {
            const [item] = pending.splice(index, 1);
            this.busyProfiles.add(item!.id);
            return item!;
          }
          await this.waitForProfileRelease(signal);
        }
        return null;
      };
      await Promise.all(Array.from({ length: Math.min(request.concurrency, run.view.profiles.length) }, async () => {
        for (;;) {
          const item = await takeNextProfile();
          if (!item) return;
          try {
            const wait = startAt(item.id) - Date.now();
            // A cancelled run ends the wait, and runProfile then marks the profile.
            if (wait > 0) await sleep(wait, undefined, { signal }).catch(() => {});
            await runProfile(item);
          } finally {
            this.busyProfiles.delete(item.id);
            this.notifyProfileRelease();
          }
        }
      }));
    } catch (error) {
      for (const item of run.view.profiles.filter((item) => item.status === "queued")) {
        item.status = signal.aborted ? "cancelled" : "failed";
        if (!signal.aborted) item.error = error instanceof Error ? error.message : "Script could not start";
      }
    } finally {
      closeSync(fd);
      run.view.status = "finished";
    }
  }
}
