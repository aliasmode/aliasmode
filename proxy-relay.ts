/**
 * Local auth-injecting proxy relay.
 *
 * aliasmode launches the CloakBrowser binary as a raw process with `--proxy-server`, but Chromium
 * ignores credentials on that flag. The previous fix — a generated MV3 extension answering
 * `chrome.webRequest.onAuthRequired` — is unreliable: the service worker can't answer the proxy
 * challenge fast enough during a page-load burst, so some requests fail proxy auth
 * (ERR_INVALID_AUTH_CREDENTIALS) and a SPA like LinkedIn drops the session a few seconds after it
 * loads.
 *
 * Instead the browser points at this loopback HTTP relay with NO auth. For an HTTP upstream, the
 * relay injects `Proxy-Authorization` when credentials are configured. For SOCKS5, it performs RFC 1928/1929 itself and carries the
 * browser's HTTP/CONNECT traffic through that tunnel. The latter is important for packaged kernels
 * older than CloakBrowser 0.3.24, where inline SOCKS credentials are ignored by Chromium.
 */

import net from "node:net";
import { openSocks5OverSocket, Socks5ProtocolError } from "./geoip.ts";
import {
  detectSystemProxy,
  runUpstreamAttempt,
  type DialedUpstream,
  type RelaySystemProxyMode,
  type SystemProxy,
  type UpstreamConnectionRoute,
  type UpstreamDialContext,
} from "./system-proxy.ts";
import type { ProxySpec } from "./types.ts";

export interface UpstreamProxy {
  /** Omitted for backward-compatible HTTP relay callers. */
  type?: "http" | "socks5";
  host: string;
  port: number;
  user: string;
  pass: string;
}

export interface ProxyRelay {
  /** Loopback port the browser's `--proxy-server` points at. */
  port: number;
  close(): void;
}

export interface RelayOptions {
  /** Bind to this exact loopback port (omitted/0 = ephemeral). Used to re-bind a survivor after a
   *  manager restart, since the running browser's `--proxy-server` still points at the old port. */
  port?: number;
  log?: (msg: string) => void;
  /** How the relay reaches the upstream proxy. "automatic" (the default)
   *  tries a direct connection first and chains through the detected system
   *  proxy when the upstream cannot be reached directly; "force" always
   *  chains and fails when no system proxy is available; "off" never chains. */
  systemProxyMode?: RelaySystemProxyMode;
  /** Injectable system-proxy detection for tests. */
  detectSystemProxy?: () => SystemProxy | null;
  /** Called with the route ("direct" | "system") of each upstream
   *  connection once it has been established. */
  onUpstreamRoute?: (route: UpstreamConnectionRoute) => void;
}

const MAX_HEAD = 64 * 1024; // cap a request/response head so a never-terminating head can't grow unbounded

type TrackSocket = (socket: net.Socket) => net.Socket;

/** Start a loopback relay that forwards to `up`, injecting its credentials. Resolves once listening. */
export function startProxyRelay(up: UpstreamProxy, opts: RelayOptions = {}): Promise<ProxyRelay> {
  const auth = up.user ? "Basic " + Buffer.from(`${up.user}:${up.pass}`).toString("base64") : null;
  const log = opts.log ?? (() => {});
  // server.close() only stops accepting new clients; it deliberately waits for
  // existing sockets and does not destroy them. Track both sides of every relay
  // connection so closing a profile cannot leave a stalled CONNECT/upstream
  // socket keeping the Bun process and its buffers alive indefinitely.
  const sockets = new Set<net.Socket>();
  const track: TrackSocket = (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    return socket;
  };
  const dialCtx: UpstreamDialContext = {
    mode: opts.systemProxyMode ?? "automatic",
    detect: opts.detectSystemProxy ?? detectSystemProxy,
    log,
    onRoute: opts.onUpstreamRoute,
    // relayPort is filled in once listening, before any client is accepted:
    // the anti-loop check needs to recognise this relay as the "system
    // proxy" a misconfigured machine might point at itself.
  };
  const server = net.createServer((client) => handleClient(track(client), up, auth, log, track, dialCtx));
  server.on("error", (e) => log(`proxy relay server error: ${e.message}`));
  return new Promise((resolve, reject) => {
    const onErr = (e: Error) => reject(e);
    server.once("error", onErr);
    server.listen(opts.port ?? 0, "127.0.0.1", () => {
      server.removeListener("error", onErr);
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      dialCtx.relayPort = port;
      let closed = false;
      resolve({
        port,
        close: () => {
          if (closed) return;
          closed = true;
          for (const socket of sockets) socket.destroy();
          sockets.clear();
          server.close();
        },
      });
    });
  });
}

function handleClient(
  client: net.Socket,
  up: UpstreamProxy,
  auth: string | null,
  log: (m: string) => void,
  track: TrackSocket,
  dialCtx: UpstreamDialContext,
): void {
  client.on("error", () => client.destroy());
  let buf = Buffer.alloc(0);
  const onData = (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    const headEnd = buf.indexOf("\r\n\r\n");
    if (headEnd === -1) {
      if (buf.length > MAX_HEAD) client.destroy();
      return;
    }
    client.removeListener("data", onData);
    const head = buf.subarray(0, headEnd + 4).toString("latin1");
    const rest = buf.subarray(headEnd + 4); // bytes already past the head (a plain-HTTP body, usually empty)
    const firstLine = head.split("\r\n")[0] ?? "";
    if (/^CONNECT\s/i.test(firstLine)) connectTunnel(client, up, auth, firstLine, rest, log, track, dialCtx);
    else plainHttp(client, up, auth, head, rest, log, track, dialCtx);
  };
  client.on("data", onData);
}

/** Read one HTTP head from the upstream, seeded with any bytes the
 *  system-proxy hop already delivered past its own response head. Resolves
 *  with the head text and the bytes past it (tunnel bytes that arrived with
 *  the response). */
function readUpstreamHead(
  dialed: DialedUpstream,
  timeoutMs: number | undefined,
): Promise<{ head: string; extra: Buffer }> {
  return new Promise((resolve, reject) => {
    const socket = dialed.socket;
    let buf = dialed.pending;
    let settled = false;
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
      finish(new Error("upstream proxy response timed out"));
    }, timeoutMs);
    const finish = (error?: Error, result?: { head: string; extra: Buffer }) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      socket.pause();
      if (error) reject(error);
      else resolve(result!);
    };
    const onError = (error: Error) => finish(error);
    const onClose = () => finish(new Error("upstream proxy closed the connection before answering"));
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      check();
    };
    const check = () => {
      const end = buf.indexOf("\r\n\r\n");
      if (end === -1) {
        if (buf.length > MAX_HEAD) finish(new Error("upstream proxy response head is too large"));
        return;
      }
      finish(undefined, { head: buf.subarray(0, end).toString("latin1"), extra: buf.subarray(end + 4) });
    };
    if (buf.length) check();
    if (!settled) {
      socket.on("data", onData);
      socket.once("error", onError);
      socket.once("close", onClose);
      // A chained socket arrives paused (its CONNECT exchange is done);
      // attaching a listener alone does not restart the flow everywhere.
      socket.resume();
    }
  });
}

/** Wait for the first response byte, so an automatic-mode probe can tell a
 *  live upstream from one that accepts TCP and never answers. */
function awaitFirstResponseByte(socket: net.Socket, timeoutMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => finish(new Error("upstream proxy response timed out")), timeoutMs);
    const finish = (error?: Error, chunk?: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      socket.pause();
      if (error) reject(error);
      else resolve(chunk!);
    };
    const onData = (chunk: Buffer) => finish(undefined, chunk);
    const onError = (error: Error) => finish(error);
    const onClose = () => finish(new Error("upstream proxy closed the connection before answering"));
    socket.once("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);
    socket.resume(); // a chained socket arrives paused; see readUpstreamHead
  });
}

/** HTTPS: open the upstream tunnel with auth, then pipe raw bytes (TLS is opaque). */
function connectTunnel(
  client: net.Socket,
  up: UpstreamProxy,
  auth: string | null,
  firstLine: string,
  rest: Buffer,
  log: (m: string) => void,
  track: TrackSocket,
  dialCtx: UpstreamDialContext,
): void {
  const target = firstLine.split(/\s+/)[1] ?? ""; // "host:port"
  if (up.type === "socks5") {
    void connectSocksTunnel(client, up, target, rest, log, track, dialCtx);
    return;
  }
  void (async () => {
    let upSock: net.Socket | undefined;
    const claim = (socket: net.Socket) => { upSock = track(socket); };
    client.on("error", () => upSock?.destroy());
    // In particular, cover a browser abandoning CONNECT before the upstream has
    // replied: the streams are not piped yet, so normal pipe end-propagation does
    // not exist and the upstream socket otherwise survives the client.
    client.once("close", () => upSock?.destroy());
    try {
      // The attempt is the CONNECT handshake itself: it only succeeds once
      // the upstream answers, so an upstream that accepts TCP but never
      // replies still counts as unreachable and can be retried through the
      // system proxy. A received response — even a refusal — is a result,
      // not a failure, and is handled below exactly as before.
      const established = await runUpstreamAttempt({ ...dialCtx, onSocket: claim }, up, async (dialed, handshakeTimeoutMs) => {
        dialed.socket.write([
          `CONNECT ${target} HTTP/1.1`,
          `Host: ${target}`,
          ...(auth ? [`Proxy-Authorization: ${auth}`] : []),
          "",
          "",
        ].join("\r\n"));
        const { head, extra } = await readUpstreamHead(dialed, handshakeTimeoutMs);
        return { socket: dialed.socket, status: head.split("\r\n")[0] ?? "", extra };
      }, () => true);
      const upSocket = established.socket;
      upSocket.on("error", (e) => { log(`upstream CONNECT error for ${target}: ${e.message}`); client.destroy(); });
      upSocket.on("close", () => client.destroy());
      if (!/\s2\d\d\s/.test(established.status)) { // not 2xx (e.g. 407) → auth/connect failed
        log(`upstream refused CONNECT ${target}: ${established.status}`);
        client.destroy();
        upSocket.destroy();
        return;
      }
      client.write("HTTP/1.1 200 Connection established\r\n\r\n");
      if (established.extra.length) client.write(established.extra);
      if (rest.length) upSocket.write(rest);
      upSocket.pipe(client);
      client.pipe(upSocket);
    } catch (error) {
      log(`upstream CONNECT error for ${target}: ${error instanceof Error ? error.message : error}`);
      upSock?.destroy();
      client.destroy();
    }
  })();
}

function parseAuthority(raw: string, defaultPort: number): { host: string; port: number } {
  let url: URL;
  try {
    url = new URL(`http://${raw}`);
  } catch {
    throw new Error("invalid proxy target authority");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const port = Number(url.port || defaultPort);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || url.username || url.password) {
    throw new Error("invalid proxy target authority");
  }
  return { host, port };
}

function socksSpec(up: UpstreamProxy): ProxySpec {
  return {
    type: "socks5",
    host: up.host,
    port: String(up.port),
    user: up.user,
    pass: up.pass,
  };
}

async function connectSocksTunnel(
  client: net.Socket,
  up: UpstreamProxy,
  target: string,
  rest: Buffer,
  log: (m: string) => void,
  track: TrackSocket,
  dialCtx: UpstreamDialContext,
): Promise<void> {
  let upSock: net.Socket | undefined;
  try {
    const destination = parseAuthority(target, 443);
    client.once("close", () => upSock?.destroy());
    client.on("error", () => upSock?.destroy());
    upSock = await runUpstreamAttempt(
      { ...dialCtx, onSocket: (socket) => { upSock = track(socket); } },
      up,
      async (dialed, handshakeTimeoutMs) => openSocks5OverSocket(
        dialed.socket,
        socksSpec(up),
        destination.host,
        destination.port,
        handshakeTimeoutMs ?? 10_000,
        dialed.pending,
      ),
      // A SOCKS refusal means the upstream was reached; chaining would only
      // reach the same refusal. Connection-level failures may reroute.
      (error) => !(error instanceof Socks5ProtocolError),
    );
    if (client.destroyed) {
      upSock.destroy();
      return;
    }
    upSock.on("error", (error) => {
      log(`SOCKS5 tunnel error for ${target}: ${error.message}`);
      client.destroy();
    });
    upSock.on("close", () => client.destroy());
    client.write("HTTP/1.1 200 Connection established\r\n\r\n");
    if (rest.length) upSock.write(rest);
    upSock.pipe(client);
    client.pipe(upSock);
  } catch (error) {
    log(`SOCKS5 CONNECT failed for ${target}: ${error instanceof Error ? error.message : error}`);
    upSock?.destroy();
    client.destroy();
  }
}

/** Plain HTTP: inject auth into the request head and force the connection closed after one response,
 *  so the browser opens a fresh (re-injected) connection for any follow-up request. */
function plainHttp(
  client: net.Socket,
  up: UpstreamProxy,
  auth: string | null,
  head: string,
  rest: Buffer,
  log: (m: string) => void,
  track: TrackSocket,
  dialCtx: UpstreamDialContext,
): void {
  if (up.type === "socks5") {
    void plainHttpViaSocks(client, up, head, rest, log, track, dialCtx);
    return;
  }
  const lines = head.split("\r\n");
  const reqLine = lines[0] ?? "";
  const headers = lines
    .slice(1)
    .filter((l) => l !== "" && !/^(proxy-authorization|connection|proxy-connection)\s*:/i.test(l));
  const rebuilt = [
    reqLine,
    ...headers,
    ...(auth ? [`Proxy-Authorization: ${auth}`] : []),
    "Connection: close",
    "Proxy-Connection: close",
    "",
    "",
  ].join("\r\n");

  void (async () => {
    let upSock: net.Socket | undefined;
    const claim = (socket: net.Socket) => { upSock = track(socket); };
    client.on("error", () => upSock?.destroy());
    client.once("close", () => upSock?.destroy());
    try {
      // Plain HTTP has no handshake of its own: the attempt sends the
      // request, and while a route probe is running it also waits for the
      // first response byte, so an upstream that accepts TCP but never
      // answers still counts as unreachable and can be retried through the
      // system proxy. Once the route is settled the request is simply
      // piped, exactly as before.
      const established = await runUpstreamAttempt({ ...dialCtx, onSocket: claim }, up, async (dialed, handshakeTimeoutMs) => {
        dialed.socket.write(rebuilt);
        if (rest.length) dialed.socket.write(rest);
        let first: Buffer | null = dialed.pending.length ? dialed.pending : null;
        if (!first && handshakeTimeoutMs !== undefined) {
          first = await awaitFirstResponseByte(dialed.socket, handshakeTimeoutMs);
        }
        return { socket: dialed.socket, first };
      }, () => true);
      const upSocket = established.socket;
      upSocket.on("error", (e) => { log(`upstream HTTP error: ${e.message}`); client.destroy(); });
      upSocket.on("close", () => client.destroy());
      if (established.first?.length) client.write(established.first);
      upSocket.pipe(client);
      client.pipe(upSocket);
    } catch (error) {
      log(`upstream HTTP error: ${error instanceof Error ? error.message : error}`);
      upSock?.destroy();
      client.destroy();
    }
  })();
}

async function plainHttpViaSocks(
  client: net.Socket,
  up: UpstreamProxy,
  head: string,
  rest: Buffer,
  log: (m: string) => void,
  track: TrackSocket,
  dialCtx: UpstreamDialContext,
): Promise<void> {
  let upSock: net.Socket | undefined;
  try {
    const lines = head.split("\r\n");
    const match = (lines[0] ?? "").match(/^(\S+)\s+(\S+)\s+(HTTP\/\d(?:\.\d)?)$/i);
    if (!match) throw new Error("invalid HTTP proxy request line");
    const [, method, requestTarget, version] = match;
    const hostHeader = lines.slice(1).find((line) => /^host\s*:/i.test(line))?.replace(/^host\s*:\s*/i, "") ?? "";
    let destination: { host: string; port: number };
    let originTarget = requestTarget!;
    if (/^http:\/\//i.test(requestTarget!)) {
      const url = new URL(requestTarget!);
      destination = { host: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port || 80) };
      originTarget = `${url.pathname || "/"}${url.search}`;
    } else {
      destination = parseAuthority(hostHeader, 80);
    }
    const headers = lines
      .slice(1)
      .filter((line) => line !== "" && !/^(proxy-authorization|connection|proxy-connection)\s*:/i.test(line));
    const rebuilt = [
      `${method} ${originTarget} ${version}`,
      ...headers,
      "Connection: close",
      "",
      "",
    ].join("\r\n");
    client.once("close", () => upSock?.destroy());
    client.on("error", () => upSock?.destroy());
    upSock = await runUpstreamAttempt(
      { ...dialCtx, onSocket: (socket) => { upSock = track(socket); } },
      up,
      async (dialed, handshakeTimeoutMs) => openSocks5OverSocket(
        dialed.socket,
        socksSpec(up),
        destination.host,
        destination.port,
        handshakeTimeoutMs ?? 10_000,
        dialed.pending,
      ),
      (error) => !(error instanceof Socks5ProtocolError),
    );
    if (client.destroyed) {
      upSock.destroy();
      return;
    }
    upSock.on("error", (error) => {
      log(`SOCKS5 HTTP tunnel error: ${error.message}`);
      client.destroy();
    });
    upSock.on("close", () => client.destroy());
    upSock.write(rebuilt);
    if (rest.length) upSock.write(rest);
    upSock.pipe(client);
    client.pipe(upSock);
  } catch (error) {
    log(`SOCKS5 HTTP request failed: ${error instanceof Error ? error.message : error}`);
    upSock?.destroy();
    client.destroy();
  }
}
