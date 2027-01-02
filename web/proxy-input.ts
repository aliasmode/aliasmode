import type { NewProfileInput, ProxyCheckInput, ProxyCheckResult } from "./api.ts";

export type ParsedProxyType = "http" | "https" | "socks5";
export type ProxyKind = "http" | "socks5";

export interface ParsedProxyInput {
  type: ParsedProxyType;
  host: string;
  port: string;
  user: string;
  pass: string;
  /** True when the pasted text named a protocol explicitly (e.g. socks5://, http ...); false when fallbackType was used. */
  explicitType: boolean;
}

export interface ParsedProxyListEntry {
  /** 1-based line number in the pasted text. */
  line: number;
  proxy: ParsedProxyInput;
}

export interface ParsedProxyListError {
  /** 1-based line number in the pasted text. */
  line: number;
  error: string;
}

export interface ParsedProxyListResult {
  valid: ParsedProxyListEntry[];
  errors: ParsedProxyListError[];
  /** Non-empty, non-comment lines examined. */
  totalLines: number;
  /** Duplicate entries omitted when deduplicate is enabled. */
  duplicates: number;
}

function stripWrappingQuotes(value: string): string {
  let raw = value;
  while (raw.length >= 2) {
    const first = raw[0];
    const last = raw[raw.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'") || (first === "`" && last === "`")) {
      raw = raw.slice(1, -1).trim();
    } else {
      break;
    }
  }
  return raw;
}

function proxyType(value: string, fallback: ParsedProxyType): ParsedProxyType {
  const normalized = value.trim().toLowerCase().replace(/:$/, "");
  if (!normalized) return fallback;
  if (normalized === "socks" || normalized === "socks5" || normalized === "socks5h") return "socks5";
  if (normalized === "http") return "http";
  if (normalized === "https") return "https";
  if (normalized === "socks4" || normalized === "socks4a") {
    throw new Error(`unsupported proxy type “${normalized}” (SOCKS4 is not supported; use http, https, or socks5)`);
  }
  throw new Error(`unsupported proxy type “${normalized}” (use http, https, or socks5)`);
}

function decoded(value: string, label: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new Error(`proxy ${label} has invalid percent-encoding`);
  }
}

function isIpv6(value: string): boolean {
  try {
    return new URL(`http://[${value}]/`).hostname.length > 2;
  } catch {
    return false;
  }
}

function validate(result: ParsedProxyInput): ParsedProxyInput {
  const host = result.host.trim();
  if (!host) throw new Error("proxy host is empty");
  if (/[\[\]\\/@?#%\s\u0000-\u001f\u007f]/.test(host)) {
    throw new Error("proxy host contains invalid characters");
  }
  const port = Number(result.port);
  if (!/^\d+$/.test(result.port) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`invalid proxy port: ${result.port || "(empty)"}`);
  }
  const user = result.user.trim();
  if (!user && result.pass) throw new Error("proxy password requires a username");
  return { ...result, host, port: String(port), user };
}

function parseUrlProxy(raw: string, scheme: string, rest: string, fallbackType: ParsedProxyType): ParsedProxyInput {
  const type = proxyType(scheme, fallbackType);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    // Support provider-style `socks5://host:port:user:pass` pastes when standard URL parsing rejects them.
    try {
      return parseUnschemed(rest, type, true);
    } catch {
      throw new Error("invalid proxy URL");
    }
  }
  if ((url.pathname && url.pathname !== "/") || url.search || url.hash) {
    throw new Error("proxy URL must not contain a path, query, or fragment");
  }
  let port = url.port;
  if (!port) {
    // WHATWG URL drops default ports (:80 for http, :443 for https) from url.port.
    const authority = rest.replace(/\/$/, "");
    const hostPortPart = authority.includes("@") ? authority.slice(authority.lastIndexOf("@") + 1) : authority;
    const explicitDefault = hostPortPart.match(/:(\d+)$/)?.[1];
    if (explicitDefault) port = explicitDefault;
  }
  return validate({
    type,
    host: url.hostname.replace(/^\[|\]$/g, ""),
    port,
    user: decoded(url.username, "username"),
    pass: decoded(url.password, "password"),
    explicitType: true,
  });
}

function parseUnschemed(raw: string, type: ParsedProxyType, explicitType: boolean): ParsedProxyInput {
  try {
    return parseStructured(raw, type, explicitType);
  } catch (error) {
    const at = raw.lastIndexOf("@");
    if (at > 0 && !/\s/.test(raw)) {
      try {
        const [user, ...pass] = raw.slice(0, at).split(":");
        const target = parseStructured(raw.slice(at + 1), type, explicitType);
        if (user && !target.user) return validate({ ...target, user, pass: pass.join(":") });
      } catch {}
      // Also accept host:port@user:pass when left is host:port and right is credentials.
      try {
        const firstAt = raw.indexOf("@");
        const target = parseStructured(raw.slice(0, firstAt), type, explicitType);
        const [user, ...pass] = raw.slice(firstAt + 1).split(":");
        if (user && !target.user) return validate({ ...target, user, pass: pass.join(":") });
      } catch {}
    }
    const words = raw.split(/\s+/);
    if (words.length > 1) {
      try {
        return parseStructured(words.join(":"), type, explicitType);
      } catch {}
    }
    throw error;
  }
}

/**
 * Browser-side convenience parser; the API performs authoritative validation again.
 * Accepts common clipboard proxy formats: URLs (http/https/socks5/socks/socks5h),
 * host:port[:user:pass], type-prefixed forms, user:pass@host:port, host:port@user:pass,
 * IPv6, surrounding quotes, and space/tab-separated fields.
 */
export function parsePastedProxy(
  value: string,
  fallbackType: ParsedProxyType = "http",
): ParsedProxyInput {
  // Copied text often carries invisible marks, no-break spaces, or surrounding quotes.
  const raw = stripWrappingQuotes(
    value.replace(/[\u200b-\u200d\u2060\ufeff]/g, "").replace(/\u00a0/g, " ").trim(),
  );
  if (!raw) throw new Error("paste a proxy first");
  const urlScheme = raw.match(/^([a-z][a-z0-9+.-]*):\/\/(.*)$/i);
  if (urlScheme) return parseUrlProxy(raw, urlScheme[1]!, urlScheme[2]!, fallbackType);
  const typedSpace = raw.match(/^(https?|socks5h?|socks4a?|socks)\s+(\S.*)$/i);
  if (typedSpace) return parseUnschemed(typedSpace[2]!, proxyType(typedSpace[1]!, fallbackType), true);
  const typedColon = raw.match(/^(https?|socks5h?|socks4a?|socks):([^/].*)$/i);
  if (typedColon && !/^\d+$/.test(typedColon[2]!) && /[:@\s]/.test(typedColon[2]!)) {
    return parseUnschemed(typedColon[2]!, proxyType(typedColon[1]!, fallbackType), true);
  }
  return parseUnschemed(raw, fallbackType, false);
}

function parseStructured(raw: string, type: ParsedProxyType, explicitType: boolean): ParsedProxyInput {
  const ipv6 = raw.match(/^\[([^\]]+)]:(\d+)(?::([^:]*)(?::(.*))?)?$/);
  if (ipv6) {
    return validate({
      type,
      host: ipv6[1]!,
      port: ipv6[2]!,
      user: ipv6[3] ?? "",
      pass: ipv6[4] ?? "",
      explicitType,
    });
  }

  const parts = raw.split(":");
  if (parts.length < 2) throw new Error("proxy must be host:port:username:password or a proxy URL");
  // Unbracketed IPv6 host: the port sits before user:pass or at the end.
  let portIndex = 1;
  for (const index of [parts.length - 3, parts.length - 1]) {
    if (index >= 2 && /^\d+$/.test(parts[index]!) && isIpv6(parts.slice(0, index).join(":"))) {
      portIndex = index;
      break;
    }
  }
  return validate({
    type,
    host: parts.slice(0, portIndex).join(":"),
    port: parts[portIndex]!,
    user: parts[portIndex + 1] ?? "",
    // Passwords can contain colons; everything after the username belongs to it.
    pass: parts.slice(portIndex + 2).join(":"),
    explicitType,
  });
}

/** Render separated proxy fields as host:port[:user:pass] (matching server proxyLegacyString). */
export function formatProxyLegacy(proxy: Pick<ParsedProxyInput, "host" | "port" | "user" | "pass">): string {
  const host = proxy.host.trim();
  const port = proxy.port.trim();
  const user = proxy.user.trim();
  const pass = proxy.pass;
  if (!host && !port && !user && !pass) return "";
  const formattedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  const base = port ? `${formattedHost}:${port}` : formattedHost;
  return user || pass ? `${base}:${user}:${pass}` : base;
}

/** Redacted host:port display string for previews and labels (never includes credentials). */
export function formatProxyDisplay(proxy: Pick<ParsedProxyInput, "host" | "port">): string {
  const host = proxy.host.trim();
  const formattedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `${formattedHost}:${proxy.port.trim()}`;
}

/**
 * Parse a multi-line clipboard list of proxies for bulk profile creation.
 * Skips blank lines and `#` / `//` comments, auto-identifies explicit protocols per line,
 * falls back to `defaultType` when omitted, and reports 1-based line numbers for every entry and error.
 */
export function parseProxyList(
  text: string,
  defaultType: ParsedProxyType = "http",
  options: { deduplicate?: boolean } = {},
): ParsedProxyListResult {
  const valid: ParsedProxyListEntry[] = [];
  const errors: ParsedProxyListError[] = [];
  const seen = options.deduplicate ? new Set<string>() : null;
  let totalLines = 0;
  let duplicates = 0;

  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index]!.replace(/[\u200b-\u200d\u2060\ufeff]/g, "").trim();
    if (!raw || raw.startsWith("#") || raw.startsWith("//")) continue;
    totalLines++;
    const line = index + 1;
    try {
      const parsed = parsePastedProxy(raw, defaultType);
      if (seen) {
        const key = JSON.stringify([parsed.type, parsed.host.toLowerCase(), parsed.port, parsed.user, parsed.pass]);
        if (seen.has(key)) {
          duplicates++;
          continue;
        }
        seen.add(key);
      }
      valid.push({ line, proxy: parsed });
    } catch (error) {
      errors.push({ line, error: error instanceof Error ? error.message : String(error) });
    }
  }

  return { valid, errors, totalLines, duplicates };
}

export interface BatchProfileOptions {
  namePrefix?: string;
  group?: string;
  engine?: "chromium" | "firefox";
  chromiumRuntime?: "aliasmode" | "cloakbrowser";
}

/** Build `NewProfileInput` payloads for bulk profile creation from parsed proxy entries. */
export function buildBatchProfileInputs(
  entries: readonly ParsedProxyListEntry[],
  options: BatchProfileOptions = {},
): NewProfileInput[] {
  const prefix = (options.namePrefix ?? "").trim();
  const group = (options.group ?? "").trim();
  return entries.map((entry, index) => ({
    name: prefix ? `${prefix} ${index + 1}` : "",
    ...(options.engine ? { engine: options.engine } : {}),
    ...(options.engine === "chromium" && options.chromiumRuntime ? { chromiumRuntime: options.chromiumRuntime } : {}),
    ...(group ? { group } : {}),
    proxy: {
      type: entry.proxy.type,
      host: entry.proxy.host,
      port: entry.proxy.port,
      user: entry.proxy.user,
      pass: entry.proxy.pass,
    },
  }));
}

/** What a save learns from checking a new or changed proxy. */
export type ProxyPreflight =
  | { ok: true }
  | { ok: false; type: string; result: ProxyCheckResult; alternative?: { type: ProxyKind; result: ProxyCheckResult } };

/**
 * Checks a new or changed proxy before it is saved. A profile whose proxy does not connect keeps this
 * computer's timezone and language, so a failed check stops the save. A wrong type is a common cause:
 * a failed HTTP or SOCKS5 proxy is also tried as the other type. A check that cannot run never stops it.
 */
export async function proxyPreflight(
  proxy: ProxyCheckInput,
  check: (proxy: ProxyCheckInput) => Promise<ProxyCheckResult>,
): Promise<ProxyPreflight> {
  let result: ProxyCheckResult;
  try { result = await check(proxy); } catch { return { ok: true }; }
  if (result.status !== "failed") return { ok: true };
  const type = proxy.type ?? "http";
  const other: ProxyKind | null = type === "http" ? "socks5" : type === "socks5" ? "http" : null;
  // A host that does not resolve fails as any type.
  if (!other || result.reason === "dns_failed") return { ok: false, type, result };
  const second = await check({ ...proxy, type: other }).catch(() => null);
  if (second?.status === "working" || second?.status === "unstable") return { ok: false, type, result, alternative: { type: other, result: second } };
  // Only a server that speaks a type can refuse the login in it, so that answer says more than the first one.
  return { ok: false, type, result: second?.reason === "authentication_failed" ? second : result };
}

export const proxyTypeLabel = (type: string) => (type === "socks5" ? "SOCKS5" : type.toUpperCase());

/** The proxy text with its type changed, for text that names the type itself (`socks5://…`, `socks5 host:port`). */
export function withProxyType(value: string, type: ProxyKind): string {
  return value.replace(/^(\s*)(?:socks5h?|socks4a?|socks|https?)(:\/\/|\s+)/i, (_, space: string, separator: string) => `${space}${type}${separator}`);
}
