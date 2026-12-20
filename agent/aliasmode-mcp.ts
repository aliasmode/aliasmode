import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { discoverRuntime } from "./runtime-client.mjs";
import { configureClients, type SetupClient } from "./setup.ts";
import { ALIASMODE_VERSION } from "../version.ts";

const VERSION = ALIASMODE_VERSION;
// Tauri keeps Linux resources in lib/<productName> beside bin.
const LINUX_RESOURCE_DIR = "AliasMode";

class SetupFailure extends Error {
  constructor(readonly result: unknown) {
    super("one or more installed MCP clients could not be configured");
  }
}

function value(args: string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

function values(args: string[], name: string): string[] {
  const result: string[] = [];
  for (let index = 0; index < args.length; index++) {
    if (args[index] === `--${name}` && args[index + 1]) result.push(args[++index]!);
  }
  return result;
}

function has(args: string[], name: string): boolean {
  return args.includes(`--${name}`);
}

function runtimeRoot(): string {
  if (process.env.ALIASMODE_PLAYWRIGHT_RUNTIME) return resolve(process.env.ALIASMODE_PLAYWRIGHT_RUNTIME);
  // The macOS bundle keeps resources in Contents/Resources, next to Contents/MacOS;
  // the Linux folder keeps them in lib/<app>, next to bin.
  if (process.platform === "darwin") return join(dirname(process.execPath), "..", "Resources", "playwright");
  if (process.platform === "linux") return join(dirname(process.execPath), "..", "lib", LINUX_RESOURCE_DIR, "playwright");
  return join(dirname(process.execPath), "playwright");
}

/** The aliasmode-mcp launcher next to the sidecar program; client configurations keep this path. */
function helperExecutable(): string {
  return join(dirname(process.execPath), process.platform === "win32" ? "aliasmode-mcp.exe" : "aliasmode-mcp");
}

function desktopExecutable(): string {
  return process.env.ALIASMODE_DESKTOP_EXE
    || join(dirname(process.execPath), process.platform === "win32" ? "AliasMode.exe" : "aliasmode");
}

function nodeExecutable(root: string): string {
  return join(root, "node", process.platform === "win32" ? "node.exe" : "node");
}

function childEnvironment(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const keys = [
    "ALIASMODE_MCP_DIAGNOSTICS",
    "APPDATA",
    "HOME",
    "HOMEDRIVE",
    "HOMEPATH",
    "LOCALAPPDATA",
    "PATH",
    "SYSTEMDRIVE",
    "SYSTEMROOT",
    "TEMP",
    "TMP",
    "USERPROFILE",
    // Linux: the app that the host may start needs the desktop session, and the data folder.
    "DBUS_SESSION_BUS_ADDRESS",
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XAUTHORITY",
    "XDG_DATA_HOME",
    "XDG_RUNTIME_DIR",
  ];
  const env: NodeJS.ProcessEnv = {};
  for (const key of keys) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return { ...env, ...extra };
}

function diagnose(message: string): void {
  if (process.env.ALIASMODE_MCP_DIAGNOSTICS === "1") {
    process.stderr.write(`[aliasmode-mcp] ${message}\n`);
  }
}

async function runProcess(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const { promise, resolve: resolveCode, reject } = Promise.withResolvers<number>();
  const child = spawn(command, args, {
    stdio: ["pipe", "inherit", "inherit"],
    windowsHide: true,
    env,
  });
  diagnose(`child started pid=${child.pid ?? 0}`);
  const childInput = child.stdin!;
  let childInputEnded = false;
  const endChildInput = (event: string) => {
    diagnose(`stdin ${event}`);
    if (childInputEnded) return;
    childInputEnded = true;
    try { childInput.end(); } catch {}
  };
  const onEnd = () => endChildInput("end");
  const onClose = () => endChildInput("close");
  const forwardSigint = () => {
    diagnose("forwarding SIGINT to child");
    endChildInput("SIGINT");
    try { child.kill("SIGINT"); } catch {}
  };
  const forwardSigterm = () => {
    diagnose("forwarding SIGTERM to child");
    endChildInput("SIGTERM");
    try { child.kill("SIGTERM"); } catch {}
  };
  const cleanup = () => {
    process.stdin.unpipe(childInput);
    process.stdin.off("end", onEnd);
    process.stdin.off("close", onClose);
    process.off("SIGINT", forwardSigint);
    process.off("SIGTERM", forwardSigterm);
  };
  childInput.on("error", () => {});
  process.stdin.pipe(childInput, { end: false });
  process.stdin.once("end", onEnd);
  process.stdin.once("close", onClose);
  process.once("SIGINT", forwardSigint);
  process.once("SIGTERM", forwardSigterm);
  childInput.once("finish", () => diagnose("child stdin finish"));
  child.once("error", (error) => {
    cleanup();
    reject(error);
  });
  child.once("exit", (code, signal) => {
    cleanup();
    diagnose(`child exited code=${code ?? 1} signal=${signal ?? "none"}`);
    resolveCode(code ?? (signal ? 0 : 1));
  });
  return promise;
}

async function serve(): Promise<never> {
  const root = runtimeRoot();
  const node = nodeExecutable(root);
  const host = join(root, "agent", "mcp-host.mjs");
  if (!existsSync(node) || !existsSync(host)) throw new Error("packaged AliasMode MCP runtime is incomplete");
  const code = await runProcess(node, [host], childEnvironment({
    ALIASMODE_APP_VERSION: VERSION,
    ALIASMODE_DESKTOP_EXE: desktopExecutable(),
  }));
  process.exit(code);
}

async function withRuntime<T>(operation: (client: any) => Promise<T>): Promise<T> {
  const { client } = await discoverRuntime({
    desktopExecutable: desktopExecutable(),
    version: VERSION,
  });
  try {
    return await operation(client);
  } finally {
    client.close();
  }
}

function requireProfile(args: string[]): string {
  const profileId = value(args, "profile");
  if (!profileId) throw new Error("--profile is required");
  return profileId;
}

async function profiles(args: string[]): Promise<unknown> {
  const [action, ...rest] = args;
  if (action === "list") return await withRuntime((client) => client.call("profiles.list"));
  if (action === "create") {
    const input = {
      ...(value(rest, "name") ? { name: value(rest, "name") } : {}),
      ...(value(rest, "group") ? { group: value(rest, "group") } : {}),
      ...(value(rest, "platform") ? { platform: value(rest, "platform") } : {}),
      ...(value(rest, "engine") ? { engine: value(rest, "engine") } : {}),
      ...(value(rest, "chromium-runtime") ? { chromiumRuntime: value(rest, "chromium-runtime") } : {}),
      ...(value(rest, "screen") ? { screen: value(rest, "screen") } : {}),
    };
    return await withRuntime((client) => client.call("profiles.create", {
      input,
      temporary: has(rest, "temporary"),
    }));
  }
  if (action === "delete") {
    const profileId = requireProfile(rest);
    return await withRuntime((client) => client.call("profiles.delete", { profileId }));
  }
  throw new Error("profiles requires list, create, or delete");
}

async function browser(args: string[]): Promise<unknown> {
  const [action, ...rest] = args;
  const profileId = requireProfile(rest);
  if (action === "status") {
    return await withRuntime(async (client) => {
      const value = await client.call("browser.status", { profileId });
      if (value.engine === "firefox") {
        const { ws: _ws, port: _port, debugPort: _debugPort, firefoxOwner: _firefoxOwner, ...status } = value;
        return status;
      }
      const { ws: _ws, ...status } = value;
      return status;
    });
  }
  if (action === "close") {
    return await withRuntime((client) => client.call("browser.close", { profileId }));
  }
  if (action === "open") {
    return await withRuntime(async (client) => {
      const opened = await client.call("browser.open", {
        profileId,
        ...(has(rest, "headless") ? { headless: true } : {}),
        ...(values(rest, "url").length ? { startupUrls: values(rest, "url") } : {}),
      });
      await client.call("browser.detach", { profileId });
      return {
        profileId: opened.profileId,
        ...(opened.engine === "firefox"
          ? { engine: "firefox", capabilities: opened.capabilities }
          : { port: opened.port }),
        headless: opened.headless,
        alreadyOpen: opened.alreadyOpen,
      };
    });
  }
  throw new Error("browser requires open, status, or close");
}

async function playwright(args: string[]): Promise<unknown> {
  const [action, ...rest] = args;
  if (action !== "run") throw new Error("playwright requires run");
  const profileId = requireProfile(rest);
  const file = value(rest, "file");
  if (!file) throw new Error("--file is required");
  const root = runtimeRoot();
  const node = nodeExecutable(root);
  const runner = join(root, "agent", "playwright-runner.mjs");
  return await withRuntime(async (client) => {
    const opened = await client.call("browser.open", {
      profileId,
      headless: has(rest, "headless"),
    });
    try {
      // Firefox has no CDP; its owner serves a private Playwright endpoint instead.
      const env = opened.engine === "firefox"
        ? { ALIASMODE_PLAYWRIGHT_ENDPOINT: (await client.call("firefox.playwrightEndpoint", { profileId })).endpoint }
        : { ALIASMODE_CDP_ENDPOINT: opened.ws };
      const output = await new Promise<string>((resolveOutput, reject) => {
        const child = spawn(node, [runner, resolve(file)], {
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
          env: childEnvironment(env),
        });
        let stdout = "";
        child.stdout.on("data", (chunk) => { stdout += chunk.toString("utf8"); });
        child.stderr.on("data", () => {});
        child.once("error", reject);
        child.once("exit", (code) => {
          if (code !== 0) reject(new Error("Playwright script failed"));
          else resolveOutput(stdout);
        });
      });
      return JSON.parse(output);
    } finally {
      if (opened.ownedByConnection) {
        await client.call("browser.close", { profileId });
      }
    }
  });
}

async function remoteMcp(args: string[]): Promise<unknown> {
  const [action, ...rest] = args;
  if (action === "create") {
    const label = value(rest, "name");
    if (!label) throw new Error("remote-mcp create requires --name");
    return await withRuntime((client) => client.call("mcp.connectors.create", { label }));
  }
  if (action === "list") {
    return await withRuntime((client) => client.call("mcp.connectors.list"));
  }
  if (action === "revoke") {
    const connectorId = value(rest, "id");
    if (!connectorId) throw new Error("remote-mcp revoke requires --id");
    return await withRuntime((client) => client.call("mcp.connectors.revoke", { connectorId }));
  }
  throw new Error("remote-mcp requires create, list, or revoke");
}

async function setup(args: string[]): Promise<unknown> {
  if (!has(args, "yes")) throw new Error("setup requires --yes for noninteractive configuration");
  const requested = value(args, "client") ?? "auto";
  const supported: SetupClient[] = ["claude", "codex", "openclaw", "hermes"];
  let clients: SetupClient[];
  if (requested === "auto") clients = supported;
  else if (requested === "generic") clients = [];
  else if (supported.includes(requested as SetupClient)) clients = [requested as SetupClient];
  else throw new Error("--client must be auto, claude, codex, openclaw, hermes, or generic");
  const result = await configureClients({
    helper: helperExecutable(),
    clients,
  });
  if (result.clients.some((client) => client.status === "failed")) {
    throw new SetupFailure(result);
  }
  return result;
}

async function main(argv: string[]): Promise<void> {
  const [command = "serve", ...args] = argv;
  if (command === "serve") return await serve();
  if (command === "version") {
    process.stdout.write(`${JSON.stringify({ ok: true, result: { version: VERSION } })}\n`);
    return;
  }
  let result: unknown;
  if (command === "setup") result = await setup(args);
  else if (command === "profiles") result = await profiles(args);
  else if (command === "browser") result = await browser(args);
  else if (command === "playwright") result = await playwright(args);
  else if (command === "remote-mcp") result = await remoteMcp(args);
  else throw new Error(`unknown AliasMode MCP command: ${command}`);
  process.stdout.write(`${JSON.stringify({ ok: true, result })}\n`);
}

/** Runs one helper command; the sidecar program calls it in MCP mode. */
export async function runAgentHelper(argv: string[]): Promise<void> {
  try {
    await main(argv);
  } catch (error) {
    const raw = error instanceof Error ? error.message : "AliasMode command failed";
    const message = raw.replace(/wss?:\/\/\S+/gi, "CDP endpoint").slice(0, 500);
    process.stdout.write(`${JSON.stringify({
      ok: false,
      error: message,
      ...(error instanceof SetupFailure ? { result: error.result } : {}),
    })}\n`);
    process.exitCode = 1;
  }
}

if (import.meta.main) void runAgentHelper(process.argv.slice(2));
