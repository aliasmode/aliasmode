import { execFileSync } from "node:child_process";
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
  // A fixed proxy that is switched on is used also when a PAC address is set beside it.
  if (!settings.enabled || !settings.proxy) return settings.pac ? "pac" : null;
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

let cachedSystemProxy: SystemProxy | null = null;
let lastReadAt = -Infinity;
let recheck = false;

/** A found proxy is kept until a request through it fails (recheckSystemProxy):
 *  proxy software can quit or change its port while the app is open. A miss is
 *  looked up again after a few seconds, because proxy software is often started
 *  after the app. The pause matters: on Windows detection shells out to
 *  `reg query`, and the relay asks per connection. */
export function detectSystemProxy(read: () => SystemProxy | null = getSystemProxy, now = Date.now()): SystemProxy | null {
  if ((cachedSystemProxy && !recheck) || now - lastReadAt < 5000) return cachedSystemProxy;
  cachedSystemProxy = read();
  lastReadAt = now;
  recheck = false;
  return cachedSystemProxy;
}

/** The found proxy did not work: read the setting again at the next detection. */
export function recheckSystemProxy(): void {
  recheck = true;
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
 * responses such as large uploads are not cut off. A remembered route flips to
 * the other one only when a request fails at the connection level. When no proxy is detected — or for bypassed and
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
    if (route === "proxy") {
      try {
        return await baseFetch(url, proxyInit);
      } catch (error) {
        if (init?.signal?.aborted) throw error;
        // The proxy software quit or moved to another port: try direct, and read the setting again.
        recheckSystemProxy();
        routes.delete(origin);
        const response = await attemptDirect(baseFetch, url, init).catch(() => { throw error; });
        routes.set(origin, "direct");
        return response;
      }
    }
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
      recheckSystemProxy();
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
