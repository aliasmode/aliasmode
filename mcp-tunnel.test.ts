import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { expect, test } from "bun:test";
import { WebSocket } from "ws";
import { MCP_TUNNEL_PROTOCOL } from "./contracts/cloud-v1.ts";
import { McpTunnelRuntime, type TunnelSocket } from "./mcp-tunnel.ts";

class FakeSocket extends EventEmitter {
  readyState: number = WebSocket.CONNECTING;
  sent: string[] = [];
  pings = 0;
  terminated = 0;

  open(): void {
    this.readyState = WebSocket.OPEN;
    this.emit("open");
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    if (this.readyState === WebSocket.CLOSED) return;
    this.readyState = WebSocket.CLOSED;
    this.emit("close");
  }

  terminate(): void {
    this.terminated++;
    this.close();
  }
}

class PingableSocket extends FakeSocket {
  autoPong = true;
  ping(_data?: unknown, _mask?: boolean, cb?: (err: Error) => void): void {
    this.pings++;
    if (this.autoPong) queueMicrotask(() => this.emit("pong"));
    void cb;
  }
}

class FakeChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  input = "";
  kills: string[] = [];

  constructor() {
    super();
    this.stdin.on("data", (chunk) => { this.input += chunk.toString("utf8"); });
  }

  output(value: unknown): void {
    this.stdout.write(`${JSON.stringify(value)}\n`);
  }

  kill(signal: string = "SIGTERM"): boolean {
    this.kills.push(signal);
    return true;
  }

  finish(code = 0): void {
    this.stdout.end();
    this.emit("close", code);
  }
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("timed out waiting for tunnel event");
    await Bun.sleep(5);
  }
}

test("remote MCP tunnel owns one safely-closing child per Cloud session", async () => {
  const sockets: FakeSocket[] = [];
  const children: FakeChild[] = [];
  const logs: string[] = [];
  const runtime = new McpTunnelRuntime({
    baseUrl: "https://cloud.example.test",
    accessToken: () => "access-token",
    deviceId: () => "device-id",
    deviceCredential: () => "device-credential",
    reconnectDelayMs: 1,
    log: (message) => logs.push(message),
    connect: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as any;
    },
    spawnChild: () => {
      const child = new FakeChild();
      children.push(child);
      return child as any;
    },
  });

  runtime.start();
  await waitFor(() => sockets.length === 1);
  const socket = sockets[0]!;
  socket.open();
  socket.emit("message", Buffer.from(JSON.stringify({
    protocol: MCP_TUNNEL_PROTOCOL,
    type: "open",
    sessionId: "session-1",
  })));
  socket.emit("message", Buffer.from(JSON.stringify({
    protocol: MCP_TUNNEL_PROTOCOL,
    type: "open",
    sessionId: "session-2",
  })));
  expect(children).toHaveLength(2);
  children[0]!.stderr.write("AliasMode MCP could not reach AliasMode: reason\n");
  await waitFor(() => logs.includes("remote MCP host: AliasMode MCP could not reach AliasMode: reason"));

  socket.emit("message", Buffer.from(JSON.stringify({
    protocol: MCP_TUNNEL_PROTOCOL,
    type: "message",
    sessionId: "session-1",
    payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
  })));
  await waitFor(() => children[0]!.input.includes("tools/list"));

  children[0]!.output({ jsonrpc: "2.0", id: 1, result: { tools: [] } });
  await waitFor(() => socket.sent.some((line) => line.includes('"type":"message"')));

  socket.emit("message", Buffer.from(JSON.stringify({
    protocol: MCP_TUNNEL_PROTOCOL,
    type: "close",
    sessionId: "session-1",
  })));
  expect(children[0]!.stdin.writableEnded).toBe(true);
  expect(socket.sent.some((line) => line.includes('"type":"closed"') && line.includes("session-1"))).toBe(false);
  children[0]!.finish();
  await waitFor(() => socket.sent.some((line) => line.includes('"type":"closed"') && line.includes("session-1")));

  socket.close();
  await waitFor(() => children[1]!.stdin.writableEnded);
  let stopped = false;
  const stopping = runtime.stop().then(() => { stopped = true; });
  await Bun.sleep(10);
  expect(stopped).toBe(false);
  children[1]!.finish();
  await stopping;
  expect(stopped).toBe(true);
});

test("disconnect prevents a late authentication refresh from reconnecting", async () => {
  const sockets: FakeSocket[] = [];
  let tokenRequested = false;
  let resolveToken!: (token: string) => void;
  const token = new Promise<string>((resolve) => { resolveToken = resolve; });
  const runtime = new McpTunnelRuntime({
    baseUrl: "https://cloud.example.test",
    accessToken: () => {
      tokenRequested = true;
      return token;
    },
    deviceId: () => "device-id",
    deviceCredential: () => "device-credential",
    reconnectDelayMs: 1,
    connect: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as any;
    },
    spawnChild: () => new FakeChild() as any,
  });

  runtime.start();
  await waitFor(() => tokenRequested);
  await runtime.disconnect();
  resolveToken("access-token");
  await Bun.sleep(10);
  expect(sockets).toHaveLength(0);
  await runtime.stop();
});

test("disconnect pauses the tunnel until authentication refresh", async () => {
  const sockets: FakeSocket[] = [];
  const runtime = new McpTunnelRuntime({
    baseUrl: "https://cloud.example.test",
    accessToken: () => "access-token",
    deviceId: () => "device-id",
    deviceCredential: () => "device-credential",
    reconnectDelayMs: 1,
    connect: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as any;
    },
    spawnChild: () => new FakeChild() as any,
  });
  runtime.start();
  await waitFor(() => sockets.length === 1);
  sockets[0]!.open();
  await runtime.disconnect();
  await Bun.sleep(10);
  expect(sockets).toHaveLength(1);
  runtime.refresh();
  await waitFor(() => sockets.length === 2);
  await runtime.stop();
});

test("an authentication refresh keeps a live tunnel and its MCP sessions", async () => {
  const sockets: FakeSocket[] = [];
  const children: FakeChild[] = [];
  const runtime = new McpTunnelRuntime({
    baseUrl: "https://cloud.example.test",
    accessToken: () => "access-token",
    deviceId: () => "device-id",
    deviceCredential: () => "device-credential",
    reconnectDelayMs: 1,
    connect: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as any;
    },
    spawnChild: () => {
      const child = new FakeChild();
      children.push(child);
      return child as any;
    },
  });
  runtime.start();
  await waitFor(() => sockets.length === 1);
  sockets[0]!.open();
  sockets[0]!.emit("message", Buffer.from(JSON.stringify({ protocol: MCP_TUNNEL_PROTOCOL, type: "open", sessionId: "s1" })));
  await waitFor(() => children.length === 1);
  let childClosed = false;
  children[0]!.stdin.once("finish", () => { childClosed = true; });

  runtime.refresh();
  await Bun.sleep(20);

  expect(sockets).toHaveLength(1);
  expect(sockets[0]!.readyState).toBe(WebSocket.OPEN);
  expect(childClosed).toBe(false);
  children[0]!.finish();
  await runtime.stop();
});

test("heartbeat pings keep a healthy tunnel alive and reconnect a zombie socket that stops replying to pong", async () => {
  const sockets: PingableSocket[] = [];
  const logs: string[] = [];
  const runtime = new McpTunnelRuntime({
    baseUrl: "https://cloud.example.test",
    accessToken: () => "access-token",
    deviceId: () => "device-id",
    deviceCredential: () => "device-credential",
    reconnectDelayMs: 5,
    heartbeatIntervalMs: 15,
    pongTimeoutMs: 25,
    log: (message) => logs.push(message),
    connect: () => {
      const socket = new PingableSocket();
      sockets.push(socket);
      return socket as unknown as TunnelSocket;
    },
    spawnChild: () => new FakeChild() as unknown as ReturnType<NonNullable<ConstructorParameters<typeof McpTunnelRuntime>[0]["spawnChild"]>>,
  });

  runtime.start();
  await waitFor(() => sockets.length === 1);
  const first = sockets[0]!;
  first.open();

  // Healthy socket answers pongs and stays connected across multiple heartbeat intervals.
  await waitFor(() => first.pings >= 2);
  expect(sockets).toHaveLength(1);
  expect(first.readyState).toBe(WebSocket.OPEN);

  // Simulate silent NAT drop or laptop sleep: socket stays OPEN locally but never replies to ping.
  first.autoPong = false;
  await waitFor(() => sockets.length === 2);
  expect(first.terminated).toBeGreaterThanOrEqual(1);
  expect(logs.some((line) => line.includes("heartbeat timed out"))).toBe(true);

  sockets[1]!.open();
  await waitFor(() => sockets[1]!.pings >= 1);
  expect(sockets).toHaveLength(2);
  await runtime.stop();
});

test("refresh probes an apparently-open zombie socket without disrupting a healthy one", async () => {
  const sockets: PingableSocket[] = [];
  const runtime = new McpTunnelRuntime({
    baseUrl: "https://cloud.example.test",
    accessToken: () => "access-token",
    deviceId: () => "device-id",
    deviceCredential: () => "device-credential",
    reconnectDelayMs: 5,
    heartbeatIntervalMs: 60_000,
    pongTimeoutMs: 20,
    connect: () => {
      const socket = new PingableSocket();
      sockets.push(socket);
      return socket as unknown as TunnelSocket;
    },
    spawnChild: () => new FakeChild() as unknown as ReturnType<NonNullable<ConstructorParameters<typeof McpTunnelRuntime>[0]["spawnChild"]>>,
  });

  runtime.start();
  await waitFor(() => sockets.length === 1);
  const first = sockets[0]!;
  first.open();

  // Healthy socket replies to the refresh probe and stays connected.
  runtime.refresh();
  await waitFor(() => first.pings === 1);
  await Bun.sleep(35);
  expect(sockets).toHaveLength(1);

  // Zombie socket ignores the refresh probe and is terminated + reconnected.
  first.autoPong = false;
  runtime.refresh();
  await waitFor(() => sockets.length === 2);
  expect(first.terminated).toBeGreaterThanOrEqual(1);
  await runtime.stop();
});

test("a stalled WebSocket handshake times out and reconnects", async () => {
  const sockets: FakeSocket[] = [];
  const logs: string[] = [];
  const runtime = new McpTunnelRuntime({
    baseUrl: "https://cloud.example.test",
    accessToken: () => "access-token",
    deviceId: () => "device-id",
    deviceCredential: () => "device-credential",
    reconnectDelayMs: 5,
    handshakeTimeoutMs: 25,
    log: (message) => logs.push(message),
    connect: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as TunnelSocket;
    },
    spawnChild: () => new FakeChild() as unknown as ReturnType<NonNullable<ConstructorParameters<typeof McpTunnelRuntime>[0]["spawnChild"]>>,
  });

  runtime.start();
  await waitFor(() => sockets.length === 2);
  expect(sockets[0]!.terminated).toBeGreaterThanOrEqual(1);
  expect(logs.some((line) => line.includes("handshake timed out"))).toBe(true);
  sockets[1]!.open();
  await runtime.stop();
});

test("a wedged MCP host child does not block tunnel reconnection and is killed after childCloseTimeoutMs", async () => {
  const sockets: FakeSocket[] = [];
  const children: FakeChild[] = [];
  const runtime = new McpTunnelRuntime({
    baseUrl: "https://cloud.example.test",
    accessToken: () => "access-token",
    deviceId: () => "device-id",
    deviceCredential: () => "device-credential",
    reconnectDelayMs: 5,
    childCloseTimeoutMs: 30,
    connect: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as TunnelSocket;
    },
    spawnChild: () => {
      const child = new FakeChild();
      children.push(child);
      return child as unknown as ReturnType<NonNullable<ConstructorParameters<typeof McpTunnelRuntime>[0]["spawnChild"]>>;
    },
  });

  runtime.start();
  await waitFor(() => sockets.length === 1);
  sockets[0]!.open();
  sockets[0]!.emit("message", Buffer.from(JSON.stringify({ protocol: MCP_TUNNEL_PROTOCOL, type: "open", sessionId: "stuck-session" })));
  await waitFor(() => children.length === 1);

  // Drop the socket while the child ignores stdin.end() and never exits on its own.
  sockets[0]!.close();
  await waitFor(() => children[0]!.stdin.writableEnded);
  // Tunnel reconnects without waiting for the wedged child to finish.
  await waitFor(() => sockets.length === 2);
  sockets[1]!.open();
  // Wedged child is escalated to SIGTERM then SIGKILL, and stop() completes promptly.
  await waitFor(() => children[0]!.kills.includes("SIGTERM"));
  await runtime.stop();
  expect(children[0]!.kills).toContain("SIGTERM");
  expect(children[0]!.kills).toContain("SIGKILL");
});

test("unexpected HTTP rejection and repeated errors back off and recover on refresh", async () => {
  const sockets: FakeSocket[] = [];
  const logs: string[] = [];
  let tokenCalls = 0;
  const runtime = new McpTunnelRuntime({
    baseUrl: "https://cloud.example.test",
    accessToken: () => {
      tokenCalls++;
      return `token-${tokenCalls}`;
    },
    deviceId: () => "device-id",
    deviceCredential: () => "device-credential",
    reconnectDelayMs: 15,
    maxReconnectDelayMs: 120,
    log: (message) => logs.push(message),
    connect: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as TunnelSocket;
    },
    spawnChild: () => new FakeChild() as unknown as ReturnType<NonNullable<ConstructorParameters<typeof McpTunnelRuntime>[0]["spawnChild"]>>,
  });

  runtime.start();
  await waitFor(() => sockets.length === 1);
  sockets[0]!.emit("unexpected-response", {}, { statusCode: 401 });
  // Emitting multiple error events after rejection must not throw unhandled error.
  sockets[0]!.emit("error", new Error("first"));
  sockets[0]!.emit("error", new Error("second"));
  expect(logs.some((line) => line.includes("HTTP 401"))).toBe(true);

  await waitFor(() => sockets.length === 2);
  sockets[1]!.emit("unexpected-response", {}, { statusCode: 503 });
  // Backoff has grown; calling refresh() wakes immediately and resets backoff.
  runtime.refresh();
  await waitFor(() => sockets.length === 3);
  sockets[2]!.open();
  expect(tokenCalls).toBeGreaterThanOrEqual(3);
  await runtime.stop();
});
