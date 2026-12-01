import { execFileSync } from "node:child_process";
import net from "node:net";
import { win32 } from "node:path";

export interface SystemProxy {
  host: string;
  port: number;
  /** URL-encoded `user:password` from an environment proxy URL. */
  auth?: string;
  bypass: string[];
}

export function normalizeProxyAddress(raw: string): { host: string; port: number; auth?: string } | null {
  let value = raw.trim();
  if (!value) return null;
  const entries = value.split(";").map((entry) => entry.trim()).filter(Boolean);
  if (entries.some((entry) => entry.includes("="))) {
    value = entries.find((entry) => /^https\s*=/i.test(entry))?.split("=").slice(1).join("=")?.trim()
      ?? entries.find((entry) => /^http\s*=/i.test(entry))?.split("=").slice(1).join("=")?.trim()
      ?? "";
  }
  if (!value) return null;
  try {
    const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(value);
    const parsed = new URL(hasScheme ? value : `http://${value}`);
    if (!hasScheme && !parsed.port) return null;
    const port = Number(parsed.port || 80);
    if (!parsed.hostname || !Number.isInteger(port) || port < 1 || port > 65535) return null;
    const host = parsed.hostname.replace(/^\[|\]$/g, "");
    const auth = parsed.username ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ""}` : undefined;
    return auth ? { host, port, auth } : { host, port };
  } catch {
    return null;
  }
}

export function matchesBypass(host: string, bypass: string[]): boolean {
  const name = host.trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (!name) return false;
  return bypass.some((raw) => {
    const pattern = raw.trim().toLowerCase();
    if (!pattern) return false;
    if (pattern === "<local>") return !name.includes(".");
    const normalized = pattern.replace(/^\*\.?/, "");
    return pattern.startsWith("*.") ? (name === normalized || name.endsWith(`.${normalized}`)) : name === pattern;
  });
}

export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().replace(/^\[|\]$/g, "").toLowerCase();
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "::1";
}

export function parseWindowsProxySettings(output: string): {
  enabled: boolean;
  proxy: string | null;
  bypass: string[];
  pac: boolean;
} {
  const read = (name: string): string | undefined =>
    output.match(new RegExp(`^\\s*${name}\\s+REG_\\w+\\s+(.+)$`, "im"))?.[1]?.trim();
  const proxyEnable = read("ProxyEnable");
  const proxy = read("ProxyServer") ?? null;
  const bypass = (read("ProxyOverride") ?? "").split(";").map((value) => value.trim()).filter(Boolean);
  const pac = Boolean(read("AutoConfigURL"));
  return { enabled: proxyEnable === "0x1" || proxyEnable === "1", proxy, bypass, pac };
}

function readWindowsProxy(): SystemProxy | null | "pac" {
  if (process.platform !== "win32") return null;
  let output: string;
  try {
    output = execFileSync(win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "reg.exe"), [
      "query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings",
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  } catch {
    return null;
  }
  const settings = parseWindowsProxySettings(output);
  if (settings.pac) return "pac";
  if (!settings.enabled || !settings.proxy) return null;
  const proxy = normalizeProxyAddress(settings.proxy);
  return proxy ? { ...proxy, bypass: settings.bypass } : null;
}

export function getSystemProxy(): SystemProxy | null {
  const windows = readWindowsProxy();
  if (windows === "pac") return null;
  if (windows) return windows;
  const proxy = normalizeProxyAddress(
    process.env.HTTPS_PROXY ?? process.env.https_proxy
      ?? process.env.HTTP_PROXY ?? process.env.http_proxy ?? "",
  );
  if (!proxy) return null;
  return {
    ...proxy,
    bypass: (process.env.NO_PROXY ?? process.env.no_proxy ?? "")
      .split(",").map((value) => value.trim()).filter(Boolean),
  };
}

export type SystemProxyFetch = (url: string, init?: RequestInit) => Promise<Response>;

let cachedSystemProxy: SystemProxy | null | undefined;

/** Cache a successful detection for the rest of the session: the setting
 *  rarely changes once present, and on Windows detection shells out to
 *  `reg query`. A miss is not cached — proxy software is often started
 *  after the app, and a cached "none" would hide it until the app restarts. */
export function detectSystemProxy(): SystemProxy | null {
  if (cachedSystemProxy) return cachedSystemProxy;
  cachedSystemProxy = getSystemProxy();
  return cachedSystemProxy;
}

function proxyAppliesTo(url: string, proxy: SystemProxy): boolean {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return !isLoopbackHost(host) && !matchesBypass(host, proxy.bypass);
}

/** How long a direct attempt gets to produce response headers before the
 *  request is retried through the system proxy instead. The timer stops the
 *  moment fetch settles, so it never cuts into a body already streaming. */
const DIRECT_ATTEMPT_TIMEOUT_MS = 3000;

type OriginRoute = "direct" | "proxy";

function systemProxyUrl(proxy: SystemProxy): string {
  const host = proxy.host.includes(":") ? `[${proxy.host}]` : proxy.host;
  return `http://${proxy.auth ? `${proxy.auth}@` : ""}${host}:${proxy.port}`;
}

/** One direct attempt under the probe timeout. A caller-provided abort
 *  signal is forwarded into the attempt, so a rejection can still mean "the
 *  caller gave up" rather than "direct is unreachable". */
async function attemptDirect(
  baseFetch: typeof fetch,
  url: string,
  init: RequestInit | undefined,
): Promise<Response> {
  const controller = new AbortController();
  // The caller's signal keeps covering the body after the headers arrive.
  const signal = init?.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(), DIRECT_ATTEMPT_TIMEOUT_MS);
  try {
    return await baseFetch(url, { ...init, signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * fetch that prefers a direct connection and falls back to the detected
 * system proxy, decided per origin: an origin's first request tries direct
 * under a short header timeout, any HTTP response (even an error status)
 * proves the direct route works, and a connection failure retries once
 * through the proxy. The winning route is remembered for the rest of the
 * process. A remembered direct origin gets no header timeout, so slow
 * responses such as large uploads are not cut off, and it flips to the proxy
 * only when a request fails at the connection level. When no proxy is detected — or for bypassed and
 * loopback hosts — requests go direct exactly like plain fetch, and when
 * both routes fail the direct error is the one reported.
 */
export function createSystemProxyFetch(
  baseFetch: typeof fetch = fetch,
  detect: () => SystemProxy | null = detectSystemProxy,
): SystemProxyFetch {
  const routes = new Map<string, OriginRoute>();
  return async (url, init) => {
    const proxy = detect();
    if (!proxy || !proxyAppliesTo(url, proxy)) return baseFetch(url, init);
    const proxyInit = { ...init, proxy: systemProxyUrl(proxy) };
    // proxyAppliesTo only returns true for a URL that parses.
    const origin = new URL(url).origin;
    const route = routes.get(origin);
    if (route === "proxy") return baseFetch(url, proxyInit);
    let directError: unknown;
    try {
      const response = route === "direct" ? await baseFetch(url, init) : await attemptDirect(baseFetch, url, init);
      routes.set(origin, "direct");
      return response;
    } catch (error) {
      // A caller-driven abort is not a connectivity failure: never reroute.
      if (init?.signal?.aborted) throw error;
      directError = error;
    }
    try {
      const response = await baseFetch(url, proxyInit);
      routes.set(origin, "proxy");
      return response;
    } catch {
      throw directError;
    }
  };
}

/** fetch that tries direct first and falls back to the detected system proxy. */
export const systemProxyFetch: SystemProxyFetch = createSystemProxyFetch();

/** Extra curl arguments that route this URL through the system proxy. */
export function systemProxyCurlArgs(
  url: string,
  detect: () => SystemProxy | null = detectSystemProxy,
): string[] {
  const proxy = detect();
  if (!proxy || !proxyAppliesTo(url, proxy)) return [];
  return ["--proxy", systemProxyUrl(proxy)];
}

/** curl exit codes that mean the connection itself failed: 6 could not resolve
 *  the host, 7 could not connect, 28 timed out, 35 TLS handshake failed, 56
 *  connection reset. Any other outcome is a result worth reporting. */
const CURL_CONNECTION_FAILURES: ReadonlySet<number> = new Set([6, 7, 28, 35, 56]);

/** Runs one curl invocation with the given routing arguments spliced into
 *  the command line and resolves with curl's exit code. */
export type CurlAttempt = (routingArgs: string[]) => Promise<number>;

/**
 * Run a curl download direct-first, mirroring createSystemProxyFetch: the
 * direct attempt gets a short connect timeout, and if it fails at the
 * connection stage while a system proxy applies to the URL, the download
 * runs once more through the proxy. Resolves with the final exit code.
 */
export async function runCurlDirectFirst(
  url: string,
  run: CurlAttempt,
  detect: () => SystemProxy | null = detectSystemProxy,
): Promise<number> {
  const proxyArgs = systemProxyCurlArgs(url, detect);
  if (proxyArgs.length === 0) return run([]);
  const directCode = await run(["--connect-timeout", "5"]);
  if (!CURL_CONNECTION_FAILURES.has(directCode)) return directCode;
  return run(proxyArgs);
}

// ---------------------------------------------------------------------------
// Relay upstream dialing. The proxy relay reaches its upstream proxy over a
// raw TCP socket, which the fetch layer above cannot help with. The helpers
// below dial that socket either directly or chained through the detected
// system proxy (one HTTP CONNECT hop), following the mode chosen for the
// relay. The chained hop carries the system proxy's credentials when it has
// any: a credentialled system proxy answers 407 to a bare CONNECT.

/** How the proxy relay reaches its upstream proxy. */
export type RelaySystemProxyMode = "automatic" | "force" | "off";

/** A socket connected to the upstream proxy endpoint. */
export interface DialedUpstream {
  socket: net.Socket;
  /** Bytes that arrived past the system proxy's CONNECT response head. They
   *  belong to the upstream stream and must be consumed before anything read
   *  from the socket (a SOCKS5 handshake unshifts them; an HTTP head reader
   *  seeds its buffer with them). Empty on a direct dial. */
  pending: Buffer;
  /** True when the socket reached the upstream through the system proxy. */
  viaSystemProxy: boolean;
}

export interface UpstreamDialContext {
  /** Defaults to "automatic". */
  mode?: RelaySystemProxyMode;
  /** Injectable detection for tests; defaults to detectSystemProxy. */
  detect?: () => SystemProxy | null;
  log?: (msg: string) => void;
  /** The relay's own loopback port, so a "system proxy" that is this relay
   *  itself is recognised and never chained into (an infinite loop). */
  relayPort?: number;
  /** Called with every socket the moment it is created, before it connects. */
  onSocket?: (socket: net.Socket) => void;
  /** Called once an attempt succeeds, with the route that carried it. */
  onRoute?: (route: UpstreamConnectionRoute) => void;
}

/** How long an automatic-mode direct probe (dial + upstream handshake) may
 *  take before the chained route is tried instead. Mirrors the fetch layer. */
const UPSTREAM_PROBE_TIMEOUT_MS = 3000;
/** Overall budget for one chained dial, and for the upstream handshake that
 *  follows it: the TCP connect plus the system proxy's CONNECT exchange. */
const UPSTREAM_DIAL_TIMEOUT_MS = 10_000;
const MAX_CONNECT_HEAD = 64 * 1024; // same cap the relay puts on request heads

type UpstreamRoute = "direct" | "proxy";
const upstreamRoutes = new Map<string, UpstreamRoute>();

/** The route one upstream connection actually took, reported to callers
 *  that surface it (the proxy check shows it next to its result): "direct"
 *  straight to the upstream proxy, "system" chained through this computer's
 *  system proxy. */
export type UpstreamConnectionRoute = "direct" | "system";

function sameProxyEndpoint(aHost: string, aPort: number, bHost: string, bPort: number): boolean {
  if (aPort !== bPort) return false;
  const a = aHost.trim().replace(/^\[|\]$/g, "").toLowerCase();
  const b = bHost.trim().replace(/^\[|\]$/g, "").toLowerCase();
  return a === b || (isLoopbackHost(a) && isLoopbackHost(b));
}

/** The system proxy to chain through for this upstream, or null when the
 *  connection must go direct: the upstream is loopback or on the proxy's
 *  bypass list, or chaining would loop (the system proxy is the relay
 *  itself, or is the upstream endpoint). */
function systemProxyHop(
  proxy: SystemProxy,
  up: { host: string; port: number },
  ctx: UpstreamDialContext,
): SystemProxy | null {
  if (isLoopbackHost(up.host) || matchesBypass(up.host, proxy.bypass)) return null;
  if (ctx.relayPort !== undefined && isLoopbackHost(proxy.host) && proxy.port === ctx.relayPort) return null;
  if (sameProxyEndpoint(proxy.host, proxy.port, up.host, up.port)) return null;
  return proxy;
}

function dialTcp(
  host: string,
  port: number,
  timeoutMs: number | undefined,
  onSocket?: (socket: net.Socket) => void,
): Promise<DialedUpstream> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    onSocket?.(socket);
    socket.setNoDelay(true);
    let settled = false;
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
      finish(new Error(`connection to ${host}:${port} timed out`));
    }, timeoutMs);
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      socket.off("connect", onConnect);
      socket.off("error", onError);
      socket.off("close", onClose);
      if (error) {
        socket.destroy();
        reject(error);
      } else {
        resolve({ socket, pending: Buffer.alloc(0), viaSystemProxy: false });
      }
    };
    const onConnect = () => finish();
    const onError = (error: Error) => finish(error);
    const onClose = () => finish(new Error(`connection to ${host}:${port} closed before it was established`));
    socket.once("connect", onConnect);
    socket.once("error", onError);
    socket.once("close", onClose);
  });
}

function systemProxyBasicAuth(proxy: SystemProxy): string | null {
  if (!proxy.auth) return null;
  // SystemProxy.auth is the URL-encoded `user:password` from a proxy URL;
  // the Basic header carries the decoded pair.
  const decode = (part: string): string => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  };
  const separator = proxy.auth.indexOf(":");
  const user = decode(separator === -1 ? proxy.auth : proxy.auth.slice(0, separator));
  const pass = separator === -1 ? "" : decode(proxy.auth.slice(separator + 1));
  return "Basic " + Buffer.from(`${user}:${pass}`).toString("base64");
}

/** Dial the upstream through the system proxy: TCP to the proxy, then a
 *  CONNECT for the upstream endpoint. Only a 2xx answer opens the tunnel. */
function dialViaSystemProxy(
  proxy: SystemProxy,
  up: { host: string; port: number },
  timeoutMs: number,
  onSocket?: (socket: net.Socket) => void,
): Promise<DialedUpstream> {
  const target = `${up.host}:${up.port}`;
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: proxy.host, port: proxy.port });
    onSocket?.(socket);
    socket.setNoDelay(true);
    let settled = false;
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => {
      finish(new Error(`system proxy connection to ${target} timed out`));
    }, timeoutMs);
    const finish = (error?: Error, pending?: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.off("connect", onConnect);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      if (error) {
        socket.destroy();
        reject(error);
      } else {
        socket.pause();
        resolve({ socket, pending: pending ?? Buffer.alloc(0), viaSystemProxy: true });
      }
    };
    const onError = (error: Error) => finish(new Error(`system proxy connection failed: ${error.message}`));
    const onClose = () => finish(new Error("system proxy closed the connection before answering CONNECT"));
    const onConnect = () => {
      const auth = systemProxyBasicAuth(proxy);
      socket.write([
        `CONNECT ${target} HTTP/1.1`,
        `Host: ${target}`,
        ...(auth ? [`Proxy-Authorization: ${auth}`] : []),
        "",
        "",
      ].join("\r\n"));
    };
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const end = buf.indexOf("\r\n\r\n");
      if (end === -1) {
        if (buf.length > MAX_CONNECT_HEAD) finish(new Error("system proxy CONNECT response head is too large"));
        return;
      }
      const statusLine = buf.subarray(0, end).toString("latin1").split("\r\n")[0] ?? "";
      if (!/\s2\d\d\s/.test(statusLine)) {
        finish(new Error(`system proxy refused CONNECT to ${target}: ${statusLine}`));
        return;
      }
      finish(undefined, buf.subarray(end + 4));
    };
    socket.once("connect", onConnect);
    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);
  });
}

/**
 * Dial the upstream proxy and run `attempt` on the connected socket,
 * following the relay's system-proxy mode:
 *
 * - "off": direct only, exactly like a plain net.connect.
 * - "force": chained through the detected system proxy only. When no system
 *   proxy is detected the attempt fails — it never falls back to a direct
 *   connection. (Loopback and bypass-listed upstreams still go direct: the
 *   bypass list means "never proxy these".)
 * - "automatic": direct first under a short probe deadline; a connection-
 *   level failure retries once through the system proxy, and the winning
 *   route is remembered per upstream endpoint for the rest of the process.
 *
 * `attempt` receives the dialed socket and the handshake budget for the
 * route (undefined = no added timeout, the direct path's long-standing
 * behaviour). It throws on failure; `isConnectionFailure` decides whether a
 * failure justifies the chained retry in automatic mode — a protocol
 * rejection from a reachable upstream does not, because chaining would only
 * reach the same upstream and be rejected the same way.
 */
export async function runUpstreamAttempt<T>(
  ctx: UpstreamDialContext,
  up: { host: string; port: number },
  attempt: (dialed: DialedUpstream, handshakeTimeoutMs: number | undefined) => Promise<T>,
  isConnectionFailure: (error: unknown) => boolean,
): Promise<T> {
  const mode = ctx.mode ?? "automatic";
  const detect = ctx.detect ?? detectSystemProxy;
  const log = ctx.log ?? (() => {});
  const key = `${up.host.toLowerCase()}:${up.port}`;

  const run = async (dialed: DialedUpstream, handshakeTimeoutMs: number | undefined): Promise<T> => {
    try {
      const result = await attempt(dialed, handshakeTimeoutMs);
      ctx.onRoute?.(dialed.viaSystemProxy ? "system" : "direct");
      return result;
    } catch (error) {
      dialed.socket.destroy();
      throw error;
    }
  };
  const dialChained = (hop: SystemProxy) => dialViaSystemProxy(hop, up, UPSTREAM_DIAL_TIMEOUT_MS, ctx.onSocket);
  const dialDirect = (timeoutMs: number | undefined) => dialTcp(up.host, up.port, timeoutMs, ctx.onSocket);

  if (mode === "force") {
    const proxy = detect();
    if (!proxy) throw new Error("system proxy mode requires a system proxy, but none was detected");
    const hop = systemProxyHop(proxy, up, ctx);
    if (!hop) return run(await dialDirect(undefined), undefined);
    return run(await dialChained(hop), UPSTREAM_DIAL_TIMEOUT_MS);
  }

  if (mode === "automatic") {
    const proxy = detect();
    const hop = proxy ? systemProxyHop(proxy, up, ctx) : null;
    if (hop) {
      const latched = upstreamRoutes.get(key);
      if (latched === "proxy") return run(await dialChained(hop), UPSTREAM_DIAL_TIMEOUT_MS);
      if (latched === "direct") {
        try {
          return await run(await dialDirect(undefined), undefined);
        } catch (error) {
          if (!isConnectionFailure(error)) throw error;
          log(`upstream ${key} stopped answering directly; switching to the system proxy`);
          const result = await run(await dialChained(hop), UPSTREAM_DIAL_TIMEOUT_MS);
          upstreamRoutes.set(key, "proxy");
          return result;
        }
      }
      // Unlatched: probe direct under a short deadline, chain on failure.
      const deadline = Date.now() + UPSTREAM_PROBE_TIMEOUT_MS;
      try {
        const dialed = await dialDirect(Math.max(1, deadline - Date.now()));
        const result = await run(dialed, Math.max(1, deadline - Date.now()));
        upstreamRoutes.set(key, "direct");
        return result;
      } catch (error) {
        if (!isConnectionFailure(error)) throw error;
        log(`upstream ${key} is not reachable directly (${error instanceof Error ? error.message : error}); retrying through the system proxy`);
        const result = await run(await dialChained(hop), UPSTREAM_DIAL_TIMEOUT_MS);
        upstreamRoutes.set(key, "proxy");
        return result;
      }
    }
  }

  // "off", or automatic with no usable system proxy: direct, as before.
  return run(await dialDirect(undefined), undefined);
}
