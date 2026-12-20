import { spawn, type ChildProcessByStdio } from "node:child_process";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { WebSocket, type RawData } from "ws";
import { normalizeSecureServiceUrl } from "./app-config.ts";
import {
  MCP_TUNNEL_PROTOCOL,
  type McpTunnelToCloud,
  type McpTunnelToDevice,
} from "./contracts/cloud-v1.ts";

interface TunnelChild extends ChildProcessByStdio<Writable, Readable, Readable> {}

export interface TunnelSocket {
  readonly readyState: number;
  on(event: "message", listener: (data: RawData) => void): unknown;
  on(event: "pong", listener: () => void): unknown;
  on(event: "ping", listener: () => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  once(event: "open", listener: () => void): unknown;
  once(event: "close", listener: () => void): unknown;
  once(event: "error", listener: (error: Error) => void): unknown;
  once(event: "unexpected-response", listener: (request: unknown, response: { statusCode?: number }) => void): unknown;
  ping?: (data?: unknown, mask?: boolean, cb?: (err: Error) => void) => void;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  terminate?: () => void;
}

interface ChildSession {
  child: TunnelChild;
  closing: boolean;
  writeQueue: Promise<void>;
  exited: Promise<void>;
  resolveExit: () => void;
  killTimer?: NodeJS.Timeout;
  forceKillTimer?: NodeJS.Timeout;
}

export interface McpTunnelLifecycle {
  refresh(): void;
  disconnect(): Promise<void>;
}

export interface McpTunnelOptions {
  baseUrl: string;
  accessToken: () => string | undefined | Promise<string | undefined>;
  deviceId: () => string | undefined;
  deviceCredential: () => string | undefined;
  helperPath?: string;
  connect?: (url: string, headers: Record<string, string>) => TunnelSocket;
  spawnChild?: () => TunnelChild;
  reconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
  handshakeTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  pongTimeoutMs?: number;
  childCloseTimeoutMs?: number;
  nowMs?: () => number;
  log?: (message: string) => void;
}

const DEFAULT_RECONNECT_DELAY_MS = 2_000;
const DEFAULT_MAX_RECONNECT_DELAY_MS = 30_000;
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 15_000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 25_000;
const DEFAULT_PONG_TIMEOUT_MS = 10_000;
const DEFAULT_CHILD_CLOSE_TIMEOUT_MS = 10_000;

export function helperEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    "APPDATA", "HOME", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "PATH",
    "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR", "USERPROFILE", "XDG_DATA_HOME",
  ]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return env;
}

function defaultHelperPath(): string {
  return join(dirname(process.execPath), process.platform === "win32" ? "aliasmode-mcp.exe" : "aliasmode-mcp");
}

function tunnelUrl(baseUrl: string): string {
  const url = new URL("/v1/mcp/tunnel", normalizeSecureServiceUrl(baseUrl, "AliasMode Cloud"));
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

export class McpTunnelRuntime implements McpTunnelLifecycle {
  private readonly url: string;
  private readonly reconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;
  private readonly handshakeTimeoutMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly pongTimeoutMs: number;
  private readonly childCloseTimeoutMs: number;
  private readonly nowMs: () => number;
  private readonly sessions = new Map<string, ChildSession>();
  private readonly closingChildren = new Set<Promise<void>>();
  private socket: TunnelSocket | undefined;
  private probeSocket: (() => void) | undefined;
  private loop: Promise<void> | undefined;
  private running = false;
  private paused = true;
  private backoffMs: number;
  private wakeWait: (() => void) | undefined;

  constructor(private readonly options: McpTunnelOptions) {
    this.url = tunnelUrl(options.baseUrl);
    this.reconnectDelayMs = Math.max(1, options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS);
    this.maxReconnectDelayMs = Math.max(this.reconnectDelayMs, options.maxReconnectDelayMs ?? DEFAULT_MAX_RECONNECT_DELAY_MS);
    this.handshakeTimeoutMs = Math.max(1, options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS);
    this.heartbeatIntervalMs = Math.max(1, options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS);
    this.pongTimeoutMs = Math.max(1, options.pongTimeoutMs ?? DEFAULT_PONG_TIMEOUT_MS);
    this.childCloseTimeoutMs = Math.max(1, options.childCloseTimeoutMs ?? DEFAULT_CHILD_CLOSE_TIMEOUT_MS);
    this.nowMs = options.nowMs ?? Date.now;
    this.backoffMs = this.reconnectDelayMs;
  }

  start(): void {
    this.paused = false;
    this.backoffMs = this.reconnectDelayMs;
    if (this.running) {
      this.wake();
      return;
    }
    this.running = true;
    this.loop = this.run();
  }

  refresh(): void {
    this.backoffMs = this.reconnectDelayMs;
    // A token refresh of the same account keeps a live tunnel: the Cloud checks the token only when
    // the tunnel connects, and a reset ends every remote MCP session and closes the browsers it opened.
    // Still probe an apparently-open socket so a half-open zombie reconnects promptly.
    if (!this.paused && this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.probeSocket?.();
      return;
    }
    if (!this.paused && this.socket && this.socket.readyState === WebSocket.CONNECTING) {
      return;
    }
    this.paused = false;
    this.resetSocket();
    this.wake();
  }

  async disconnect(): Promise<void> {
    this.paused = true;
    this.backoffMs = this.reconnectDelayMs;
    this.resetSocket();
    this.wake();
    await this.closeAllChildren();
  }

  async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    this.paused = true;
    this.resetSocket();
    this.wake();
    await this.closeAllChildren();
    await this.loop;
    await this.drainClosingChildren();
    this.loop = undefined;
  }

  private async run(): Promise<void> {
    while (this.running) {
      if (this.paused) {
        await this.wait(this.reconnectDelayMs);
        continue;
      }
      let accessToken: string | undefined;
      try {
        accessToken = await this.options.accessToken();
      } catch {
        this.options.log?.("remote MCP authentication refresh failed");
      }
      if (!this.running || this.paused) continue;
      const deviceId = this.options.deviceId();
      const deviceCredential = this.options.deviceCredential();
      if (!accessToken || !deviceId || !deviceCredential) {
        const delay = this.backoffMs;
        this.backoffMs = Math.min(this.maxReconnectDelayMs, this.backoffMs * 2);
        await this.wait(delay);
        continue;
      }

      let opened = false;
      try {
        opened = await this.connectOnce(accessToken, deviceCredential);
      } catch {
        this.options.log?.("remote MCP tunnel connection failed");
      }
      // Close sessions belonging to the dropped tunnel in the background so a slow browser cleanup
      // cannot stall reconnecting; stop()/disconnect() still wait for all closing children.
      this.detachAndCloseChildren();
      if (opened) this.backoffMs = this.reconnectDelayMs;
      if (this.running && !this.paused) {
        const delay = this.backoffMs;
        if (!opened) this.backoffMs = Math.min(this.maxReconnectDelayMs, this.backoffMs * 2);
        await this.wait(delay);
      }
    }
  }

  private async connectOnce(accessToken: string, deviceCredential: string): Promise<boolean> {
    const socket = (this.options.connect ?? ((url, headers) => new WebSocket(url, {
      headers,
      handshakeTimeout: this.handshakeTimeoutMs,
    })))(this.url, {
      Authorization: `Bearer ${accessToken}`,
      "X-AliasMode-Device": deviceCredential,
    });
    this.socket = socket;
    const { promise, resolve } = Promise.withResolvers<boolean>();
    let opened = false;
    let settled = false;
    let awaitingPong = false;
    let handshakeTimer: NodeJS.Timeout | undefined;
    let heartbeatTimer: NodeJS.Timeout | undefined;
    let pongTimer: NodeJS.Timeout | undefined;
    let lastTickAt = this.nowMs();

    const clearTimers = () => {
      if (handshakeTimer) { clearTimeout(handshakeTimer); handshakeTimer = undefined; }
      if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = undefined; }
      if (pongTimer) { clearTimeout(pongTimer); pongTimer = undefined; }
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimers();
      if (this.socket === socket) this.socket = undefined;
      if (this.probeSocket === probe) this.probeSocket = undefined;
      resolve(opened);
    };

    const drop = (reason: string) => {
      if (settled) return;
      this.options.log?.(reason);
      try {
        if (socket.terminate) socket.terminate();
        else socket.close(1001, "AliasMode tunnel timeout");
      } catch {
        try { socket.terminate?.(); } catch {}
      }
      finish();
    };

    const markAlive = () => {
      awaitingPong = false;
      if (pongTimer) { clearTimeout(pongTimer); pongTimer = undefined; }
    };

    const probe = () => {
      if (settled || !opened || this.socket !== socket || this.paused) return;
      if (socket.readyState !== WebSocket.OPEN) {
        drop("remote MCP tunnel socket is no longer open; reconnecting");
        return;
      }
      if (typeof socket.ping !== "function" || awaitingPong) return;
      awaitingPong = true;
      pongTimer = setTimeout(() => {
        drop("remote MCP tunnel heartbeat timed out; reconnecting");
      }, this.pongTimeoutMs);
      pongTimer.unref?.();
      try {
        socket.ping(undefined, undefined, (error) => {
          if (error) drop("remote MCP tunnel ping failed; reconnecting");
        });
      } catch {
        drop("remote MCP tunnel ping failed; reconnecting");
      }
    };

    this.probeSocket = probe;
    handshakeTimer = setTimeout(() => {
      drop("remote MCP tunnel handshake timed out; reconnecting");
    }, this.handshakeTimeoutMs);
    handshakeTimer.unref?.();

    socket.once("open", () => {
      if (settled) return;
      opened = true;
      if (handshakeTimer) { clearTimeout(handshakeTimer); handshakeTimer = undefined; }
      this.backoffMs = this.reconnectDelayMs;
      this.options.log?.("remote MCP tunnel connected");
      if (typeof socket.ping === "function") {
        lastTickAt = this.nowMs();
        heartbeatTimer = setInterval(() => {
          const now = this.nowMs();
          if (now - lastTickAt > this.heartbeatIntervalMs + this.pongTimeoutMs) {
            this.options.log?.("remote MCP tunnel detected clock jump; verifying connection");
          }
          lastTickAt = now;
          probe();
        }, this.heartbeatIntervalMs);
        heartbeatTimer.unref?.();
      }
    });
    socket.on("message", (data) => {
      markAlive();
      this.receive(socket, data);
    });
    if (typeof socket.on === "function") {
      socket.on("pong", () => markAlive());
      socket.on("ping", () => markAlive());
      // Keep an ongoing error listener so a second error event after close/terminate cannot crash the process.
      socket.on("error", () => finish());
    } else {
      socket.once("error", finish);
    }
    socket.once("unexpected-response", (_request, response) => {
      drop(`remote MCP tunnel rejected (HTTP ${response?.statusCode ?? "unknown"})`);
    });
    socket.once("close", finish);
    return promise;
  }

  private receive(socket: TunnelSocket, data: RawData): void {
    if (socket !== this.socket || this.paused) return;
    let frame: McpTunnelToDevice;
    try {
      frame = JSON.parse(data.toString()) as McpTunnelToDevice;
    } catch {
      this.resetSocket();
      return;
    }
    if (frame.protocol !== MCP_TUNNEL_PROTOCOL || typeof frame.sessionId !== "string") {
      this.resetSocket();
      return;
    }
    if (frame.type === "open") {
      this.openChild(frame.sessionId);
      return;
    }
    if (frame.type === "close") {
      this.closeChild(frame.sessionId);
      return;
    }
    if (frame.type === "message") {
      this.writeChild(frame.sessionId, frame.payload);
      return;
    }
    this.resetSocket();
  }

  private openChild(sessionId: string): void {
    if (this.sessions.has(sessionId)) {
      this.send({
        protocol: MCP_TUNNEL_PROTOCOL,
        type: "error",
        sessionId,
        code: "session_exists",
        message: "The remote MCP session already exists.",
      });
      return;
    }

    const spawnChild = this.options.spawnChild ?? (() => spawn(
      this.options.helperPath ?? defaultHelperPath(),
      ["serve"],
      {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        env: helperEnvironment(),
      },
    ));
    let child: TunnelChild;
    try {
      child = spawnChild();
    } catch {
      this.send({
        protocol: MCP_TUNNEL_PROTOCOL,
        type: "error",
        sessionId,
        code: "host_start_failed",
        message: "The AliasMode MCP host could not start.",
      });
      return;
    }

    const { promise: exited, resolve: resolveExit } = Promise.withResolvers<void>();
    const session: ChildSession = {
      child,
      closing: false,
      writeQueue: Promise.resolve(),
      exited,
      resolveExit,
    };
    this.sessions.set(sessionId, session);
    child.stdin.on("error", () => {});

    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on("line", (line) => {
      if (!line.trim() || this.sessions.get(sessionId) !== session) return;
      try {
        const payload = JSON.parse(line) as unknown;
        this.send({ protocol: MCP_TUNNEL_PROTOCOL, type: "message", sessionId, payload });
      } catch {
        this.closeChild(sessionId);
      }
    });
    // The host reports why it could not start or reach AliasMode on stderr.
    createInterface({ input: child.stderr, crlfDelay: Infinity }).on("line", (line) => {
      if (line.trim()) this.options.log?.(`remote MCP host: ${line}`);
    });
    child.once("error", () => this.finishChild(sessionId, session, false));
    child.once("close", (code) => this.finishChild(sessionId, session, code === 0));
  }

  private writeChild(sessionId: string, payload: unknown): void {
    const session = this.sessions.get(sessionId);
    if (!session || session.closing) return;
    session.writeQueue = session.writeQueue.then(() => {
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      session.child.stdin.write(`${JSON.stringify(payload)}\n`, (error) => {
        if (error) reject(error);
        else resolve();
      });
      return promise;
    }).catch(() => {
      this.closeChild(sessionId);
    });
  }

  private beginCloseSession(sessionId: string, session: ChildSession): Promise<void> {
    if (!session.closing) {
      session.closing = true;
      try {
        session.child.stdin.end();
      } catch {}
      session.killTimer = setTimeout(() => {
        session.killTimer = undefined;
        this.options.log?.("remote MCP host did not exit gracefully; terminating");
        try { session.child.kill?.("SIGTERM"); } catch {}
        const forceDelay = Math.min(2_000, this.childCloseTimeoutMs);
        session.forceKillTimer = setTimeout(() => {
          session.forceKillTimer = undefined;
          try { session.child.kill?.("SIGKILL"); } catch {}
          this.finishChild(sessionId, session, false);
        }, forceDelay);
        session.forceKillTimer.unref?.();
      }, this.childCloseTimeoutMs);
      session.killTimer.unref?.();
    }
    return session.exited;
  }

  private closeChild(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return Promise.resolve();
    return this.beginCloseSession(sessionId, session);
  }

  private finishChild(sessionId: string, session: ChildSession, clean: boolean): void {
    if (session.killTimer) { clearTimeout(session.killTimer); session.killTimer = undefined; }
    if (session.forceKillTimer) { clearTimeout(session.forceKillTimer); session.forceKillTimer = undefined; }
    const attached = this.sessions.get(sessionId) === session;
    if (attached) this.sessions.delete(sessionId);
    session.resolveExit();
    if (!attached) return;
    if (session.closing || clean) {
      this.send({ protocol: MCP_TUNNEL_PROTOCOL, type: "closed", sessionId });
    } else {
      this.send({
        protocol: MCP_TUNNEL_PROTOCOL,
        type: "error",
        sessionId,
        code: "host_exited",
        message: "The AliasMode MCP host exited unexpectedly.",
      });
    }
  }

  private detachAndCloseChildren(): void {
    for (const [sessionId, session] of [...this.sessions.entries()]) {
      this.sessions.delete(sessionId);
      const pending = this.beginCloseSession(sessionId, session).finally(() => {
        this.closingChildren.delete(pending);
      });
      this.closingChildren.add(pending);
    }
  }

  private async drainClosingChildren(): Promise<void> {
    while (this.closingChildren.size > 0) {
      await Promise.all([...this.closingChildren]);
    }
  }

  private async closeAllChildren(): Promise<void> {
    await Promise.all([...this.sessions.keys()].map((sessionId) => this.closeChild(sessionId)));
    await this.drainClosingChildren();
  }

  private send(frame: McpTunnelToCloud): void {
    const socket = this.socket;
    if (socket?.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify(frame));
    } catch {
      this.resetSocket();
    }
  }

  private resetSocket(): void {
    const socket = this.socket;
    this.socket = undefined;
    this.probeSocket = undefined;
    if (!socket) return;
    try {
      socket.close(1000, "AliasMode tunnel reset");
      socket.terminate?.();
    } catch {
      socket.terminate?.();
    }
  }

  private wait(ms: number): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (this.wakeWait === done) this.wakeWait = undefined;
      resolve();
    };
    const timer = setTimeout(done, ms);
    timer.unref?.();
    this.wakeWait = done;
    return promise;
  }

  private wake(): void {
    this.wakeWait?.();
  }
}
