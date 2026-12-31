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
import { openSocks5Tunnel } from "./geoip.ts";
import { detectSystemProxy, isLoopbackHost, matchesBypass, recheckSystemProxy, type SystemProxy } from "./system-proxy.ts";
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
  /** Finds this computer's proxy software; tests inject it. */
  detectSystemProxy?: () => SystemProxy | null;
}

const MAX_HEAD = 64 * 1024; // cap a request/response head so a never-terminating head can't grow unbounded

type TrackSocket = (socket: net.Socket) => net.Socket;
/** Gives a connected socket to the upstream proxy; the socket closes with `client`. */
type DialUpstream = (client: net.Socket, timeoutMs?: number) => Promise<net.Socket>;

/** How long a direct connection to the upstream proxy may take when proxy software can be used instead. */
const DIRECT_DIAL_TIMEOUT_MS = 3000;
const HOP_TIMEOUT_MS = 10_000;
/** Upstream proxies that last needed the proxy software, so later connections skip the direct wait. */
const chained = new Set<string>();

function tcpConnect(host: string, port: number, onSocket: (socket: net.Socket) => void, timeoutMs?: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    onSocket(socket);
    const timer = timeoutMs ? setTimeout(() => fail(new Error(`connection to ${host}:${port} timed out`)), timeoutMs) : undefined;
    const fail = (error: Error) => { clearTimeout(timer); socket.destroy(); reject(error); };
    const onClose = () => fail(new Error(`connection to ${host}:${port} closed`));
    socket.once("error", fail);
    socket.once("close", onClose);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.off("error", fail);
      socket.off("close", onClose);
      socket.setKeepAlive(true, 45_000); // as Chrome sets it on its own sockets
      resolve(socket);
    });
  });
}

/** Reach the upstream proxy through the proxy software on this computer: one HTTP CONNECT hop. */
async function connectThroughHop(
  hop: SystemProxy,
  up: UpstreamProxy,
  onSocket: (socket: net.Socket) => void,
): Promise<net.Socket> {
  const socket = await tcpConnect(hop.host, hop.port, onSocket, HOP_TIMEOUT_MS);
  const target = `${up.host.includes(":") ? `[${up.host}]` : up.host}:${up.port}`;
  // SystemProxy.auth is the URL-encoded `user:password` of a proxy URL.
  const auth = hop.auth ? Buffer.from(hop.auth.split(":").map(decodeURIComponent).join(":")).toString("base64") : null;
  socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${auth ? `Proxy-Authorization: Basic ${auth}\r\n` : ""}\r\n`);
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const done = (error?: Error) => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", done);
      socket.off("close", onClose);
      if (error) { socket.destroy(); reject(error); } else resolve(socket);
    };
    const timer = setTimeout(() => done(new Error("the system proxy timed out")), HOP_TIMEOUT_MS);
    const onClose = () => done(new Error("the system proxy closed the connection"));
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const end = buf.indexOf("\r\n\r\n");
      if (end === -1) {
        if (buf.length > MAX_HEAD) done(new Error("the system proxy sent an oversized answer"));
        return;
      }
      // The status code stays out of the message: the proxy check reads a 407 in a log line as
      // the upstream proxy's own login failure.
      if (!/^HTTP\/1\.\d 2\d\d/.test(buf.toString("latin1", 0, end))) return done(new Error("the system proxy did not open the tunnel"));
      // Bytes past the answer belong to the upstream proxy; the next reader gets them first.
      socket.pause();
      if (buf.length > end + 4) socket.unshift(buf.subarray(end + 4));
      done();
    };
    socket.on("data", onData);
    socket.once("error", done);
    socket.once("close", onClose);
  });
}

/**
 * Connect to the upstream proxy. Without proxy software on this computer (or for a loopback or
 * bypass-listed upstream) this is one direct connection, as before. With it, a direct connection
 * that fails or gets no answer makes this and later connections go through the proxy software.
 * Either way the browser's traffic leaves only through the upstream proxy.
 */
async function dialUpstream(
  up: UpstreamProxy,
  detect: () => SystemProxy | null,
  track: TrackSocket,
  client: net.Socket,
  timeoutMs?: number,
): Promise<net.Socket> {
  const onSocket = (socket: net.Socket) => {
    track(socket);
    // Covers a browser that gives up before the upstream proxy is reached.
    const abandon = () => socket.destroy();
    client.once("close", abandon);
    socket.once("close", () => client.off("close", abandon));
  };
  const hop = detect();
  if (!hop || isLoopbackHost(up.host) || matchesBypass(up.host, hop.bypass)) return tcpConnect(up.host, up.port, onSocket, timeoutMs);
  const key = `${up.host.toLowerCase()}:${up.port}`;
  if (!chained.has(key)) {
    try {
      const socket = await tcpConnect(up.host, up.port, onSocket, DIRECT_DIAL_TIMEOUT_MS);
      // A reset or a close before the first answer byte is how a filtered network often fails.
      const unanswered = () => { if (socket.bytesRead === 0) chained.add(key); };
      socket.once("error", unanswered);
      socket.once("end", unanswered);
      return socket;
    } catch (error) {
      if (client.destroyed) throw error;
    }
  }
  try {
    const socket = await connectThroughHop(hop, up, onSocket);
    chained.add(key);
    return socket;
  } catch (error) {
    chained.delete(key); // try direct first again next time
    recheckSystemProxy();
    throw error;
  }
}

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
  const detect = opts.detectSystemProxy ?? detectSystemProxy;
  const dial: DialUpstream = (client, timeoutMs) => dialUpstream(up, detect, track, client, timeoutMs);
  const server = net.createServer((client) => handleClient(track(client), up, auth, log, dial));
  server.on("error", (e) => log(`proxy relay server error: ${e.message}`));
  return new Promise((resolve, reject) => {
    const onErr = (e: Error) => reject(e);
    server.once("error", onErr);
    server.listen(opts.port ?? 0, "127.0.0.1", () => {
      server.removeListener("error", onErr);
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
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
  dial: DialUpstream,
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
    const firstLine = buf.toString("latin1", 0, buf.indexOf("\r\n"));
    if (/^CONNECT\s/i.test(firstLine)) connectTunnel(client, up, auth, firstLine, buf.subarray(headEnd + 4), log, dial);
    else void plainHttp(client, up, auth, buf, log, dial);
  };
  client.on("data", onData);
}

/** Tell the browser that the host was not reached. Without an answer Firefox asks ten times, and
 *  a proxy's 407 to CONNECT would open a login window. (Its answers to plain requests pass unchanged.) */
function refuse(client: net.Socket): void {
  client.removeAllListeners("data");
  client.resume(); // drop what is left of the request, and notice the browser closing
  client.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
}

/** HTTPS: open the upstream tunnel with auth, then pipe raw bytes (TLS is opaque). */
function connectTunnel(
  client: net.Socket,
  up: UpstreamProxy,
  auth: string | null,
  firstLine: string,
  rest: Buffer,
  log: (m: string) => void,
  dial: DialUpstream,
): void {
  const target = firstLine.split(/\s+/)[1] ?? ""; // "host:port"
  if (up.type === "socks5") {
    void connectSocksTunnel(client, up, target, rest, log, dial);
    return;
  }
  // dial() also covers a browser abandoning CONNECT before the upstream has
  // replied: the streams are not piped yet, so normal pipe end-propagation does
  // not exist and the upstream socket otherwise survives the client.
  dial(client).then((upSock) => httpConnectTunnel(client, upSock, auth, target, rest, log), (e) => {
    log(`upstream CONNECT error for ${target}: ${e.message}`);
    refuse(client);
  });
}

function httpConnectTunnel(
  client: net.Socket,
  upSock: net.Socket,
  auth: string | null,
  target: string,
  rest: Buffer,
  log: (m: string) => void,
): void {
  upSock.on("error", (e) => { log(`upstream CONNECT error for ${target}: ${e.message}`); client.destroy(); });
  upSock.write([
    `CONNECT ${target} HTTP/1.1`,
    `Host: ${target}`,
    ...(auth ? [`Proxy-Authorization: ${auth}`] : []),
    "",
    "",
  ].join("\r\n"));
  const onUpClose = () => client.destroy();
  let rbuf = Buffer.alloc(0);
  const onUpData = (chunk: Buffer) => {
    rbuf = Buffer.concat([rbuf, chunk]);
    const end = rbuf.indexOf("\r\n\r\n");
    if (end === -1) {
      if (rbuf.length > MAX_HEAD) { client.destroy(); upSock.destroy(); }
      return;
    }
    upSock.removeListener("data", onUpData);
    const status = (rbuf.subarray(0, end).toString("latin1").split("\r\n")[0] ?? "");
    if (!/\s2\d\d\s/.test(status)) { // not 2xx (e.g. 407) → auth/connect failed
      log(`upstream refused CONNECT ${target}: ${status}`);
      upSock.off("close", onUpClose);
      upSock.destroy();
      refuse(client);
      return;
    }
    client.write("HTTP/1.1 200 Connection established\r\n\r\n");
    const extra = rbuf.subarray(end + 4); // any tunnel bytes that arrived with the response
    if (extra.length) client.write(extra);
    if (rest.length) upSock.write(rest);
    upSock.pipe(client);
    client.pipe(upSock);
  };
  upSock.on("data", onUpData);
  upSock.resume(); // a socket that came through the proxy software arrives paused
  upSock.on("close", onUpClose);
}

function parseAuthority(raw: string, defaultPort: number): { host: string; port: number } {
  let url: URL;
  try {
    url = new URL(`http://${raw}`);
  } catch {
    throw new Error("invalid proxy target authority");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  // URL drops a written ":80", the port of http.
  const port = Number(/:(\d+)$/.exec(raw)?.[1] ?? defaultPort);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || url.username || url.password) {
    throw new Error("invalid proxy target authority");
  }
  return { host, port };
}

/** Only reaching the proxy and its login have a limit; the browser decides how long to wait for a host. */
function openSocksTunnel(
  client: net.Socket,
  up: UpstreamProxy,
  destination: { host: string; port: number },
  dial: DialUpstream,
): Promise<net.Socket> {
  const spec: ProxySpec = { type: "socks5", host: up.host, port: String(up.port), user: up.user, pass: up.pass };
  return openSocks5Tunnel(spec, destination.host, destination.port, 10_000, () => dial(client, 10_000));
}

async function connectSocksTunnel(
  client: net.Socket,
  up: UpstreamProxy,
  target: string,
  rest: Buffer,
  log: (m: string) => void,
  dial: DialUpstream,
): Promise<void> {
  try {
    const upSock = await openSocksTunnel(client, up, parseAuthority(target, 443), dial);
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
    refuse(client);
  }
}

/** The host of a request line, and the same line as a site gets it without a proxy. */
function originForm(line: string): { destination: { host: string; port: number }; line: string } {
  const match = /^(\S+) http:\/\/([^/?\s]+)(\S*) (HTTP\/1\.\d)$/i.exec(line);
  if (!match) throw new Error("invalid HTTP proxy request line");
  const [, method, authority, path, version] = match;
  return { destination: parseAuthority(authority!, 80), line: `${method} ${path!.startsWith("/") ? "" : "/"}${path} ${version}` };
}

/**
 * Plain HTTP: the browser may send requests for several sites one after another on one connection.
 * An HTTP proxy gets them all on one connection, each with the login. Through a SOCKS5 proxy each
 * site has its own tunnel, and each request the form that a site gets without a proxy.
 */
async function plainHttp(
  client: net.Socket,
  up: UpstreamProxy,
  auth: string | null,
  buf: Buffer, // what the browser sent so far
  log: (m: string) => void,
  dial: DialUpstream,
): Promise<void> {
  let wake = () => {};
  let opening: Buffer[] | undefined; // what the browser sends while a connection opens
  client.on("data", (chunk: Buffer) => {
    if (opening) return void opening.push(chunk);
    buf = Buffer.concat([buf, chunk]);
    if (buf.length > MAX_HEAD) client.pause();
    wake();
  });
  // Stays pending when the browser closes: nothing is left to do then.
  const more = () => new Promise<void>((resolve) => { wake = resolve; client.resume(); });
  const take = (length: number) => {
    const part = buf.subarray(0, length);
    buf = buf.subarray(part.length);
    return part;
  };
  const takeThrough = async (mark: string) => {
    let end: number;
    while ((end = buf.indexOf(mark)) === -1) {
      if (buf.length > MAX_HEAD) throw new Error("oversized HTTP request head");
      await more();
    }
    return take(end + mark.length).toString("latin1");
  };

  let upSock: net.Socket | undefined;
  let site: string | undefined;
  const connect = async (destination: { host: string; port: number } | undefined) => {
    // From here on nothing of the previous site reaches the browser, and nothing reaches that site.
    const previous = upSock;
    upSock = undefined;
    previous?.unpipe(client);
    previous?.destroy();
    // Only a socket that is read shows that the browser closed it, so a large body does not pause it here.
    opening = [];
    client.resume();
    const socket = destination ? await openSocksTunnel(client, up, destination, dial) : await dial(client);
    buf = Buffer.concat([buf, ...opening]);
    opening = undefined;
    upSock = socket;
    socket.on("error", (error) => log(`upstream HTTP error: ${error.message}`));
    socket.on("close", () => { if (upSock === socket) client.end(() => client.destroy()); });
    socket.pipe(client);
  };
  const send = async (data: Buffer | string) => {
    const socket = upSock!;
    if (!socket.write(data as string, "latin1")) await new Promise<void>((resolve) => socket.once("drain", resolve));
  };
  const sendBody = async (length: number) => {
    while (length > 0) {
      if (!buf.length) await more();
      const part = take(length);
      length -= part.length;
      await send(part);
    }
  };

  try {
    for (;;) {
      let [line, ...headers] = (await takeThrough("\r\n\r\n")).slice(0, -4).split("\r\n") as [string, ...string[]];
      headers = headers.filter((header) => !/^proxy-authorization\s*:/i.test(header));
      let destination: { host: string; port: number } | undefined;
      if (up.type === "socks5") {
        ({ destination, line } = originForm(line));
        headers = headers.map((header) => header.replace(/^proxy-(?=connection\s*:)/i, ""));
      } else if (auth) headers.push(`Proxy-Authorization: ${auth}`);
      const wanted = destination ? `${destination.host}:${destination.port}` : "";
      if (!upSock || wanted !== site) await connect(destination);
      site = wanted;
      // The browser asks again elsewhere, so this request must not go out too.
      if (client.destroyed || client.writableEnded) return void upSock?.destroy();
      await send([line, ...headers, "", ""].join("\r\n"));

      const value = (name: string) => headers.find((header) => header.toLowerCase().startsWith(`${name}:`))?.slice(name.length + 1).trim();
      const coding = value("transfer-encoding");
      if (coding && /\bchunked$/i.test(coding)) {
        for (let size = 1; size > 0;) {
          const start = await takeThrough("\r\n");
          size = parseInt(start, 16);
          await send(start);
          if (size > 0) await sendBody(size + 2);
        }
        for (let trailer = ""; trailer !== "\r\n";) await send(trailer = await takeThrough("\r\n"));
      } else {
        // An upgraded connection has no end: this request is its last.
        await sendBody(coding || value("upgrade") ? Infinity : Number(value("content-length") ?? 0));
      }
    }
  } catch (error) {
    log(`${up.type === "socks5" ? "SOCKS5 HTTP request failed" : "upstream HTTP error"}: ${error instanceof Error ? error.message : error}`);
    upSock?.destroy();
    refuse(client);
  }
}
