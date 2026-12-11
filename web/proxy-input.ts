export interface ParsedProxyInput {
  type: "http" | "socks5";
  host: string;
  port: string;
  user: string;
  pass: string;
}

function proxyType(value: string, fallback: "http" | "socks5"): "http" | "socks5" {
  const normalized = value.trim().toLowerCase().replace(/:$/, "");
  if (!normalized) return fallback;
  if (normalized === "socks" || normalized === "socks5") return "socks5";
  if (normalized === "http") return "http";
  throw new Error(`unsupported proxy type “${normalized}” (use http or socks5)`);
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
  if (!result.host.trim()) throw new Error("proxy host is empty");
  const port = Number(result.port);
  if (!/^\d+$/.test(result.port) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`invalid proxy port: ${result.port || "(empty)"}`);
  }
  if (!result.user && result.pass) throw new Error("proxy password requires a username");
  return { ...result, host: result.host.trim(), port: String(port) };
}

/**
 * Browser-side convenience parser; the API performs authoritative validation again.
 * Accepts the same common pastes as the server (proxy.ts): a URL, host:port:user:pass,
 * a type word in front, user:pass@host:port, and spaces or tabs instead of colons.
 */
export function parsePastedProxy(
  value: string,
  fallbackType: "http" | "socks5" = "http",
): ParsedProxyInput {
  // Copied text often carries invisible marks or no-break spaces.
  const raw = value.replace(/[\u200b-\u200d\u2060\ufeff]/g, "").replace(/\u00a0/g, " ").trim();
  if (!raw) throw new Error("paste a proxy first");
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) return parseStructured(raw, fallbackType);
  const typed = raw.match(/^(https?|socks5?)\s+(\S.*)$/i);
  if (typed) return parsePastedProxy(typed[2]!, proxyType(typed[1]!, fallbackType));
  try {
    return parseStructured(raw, fallbackType);
  } catch (error) {
    const at = raw.lastIndexOf("@");
    if (at > 0 && !/\s/.test(raw)) {
      try {
        const [user, ...pass] = raw.slice(0, at).split(":");
        const target = parseStructured(raw.slice(at + 1), fallbackType);
        if (user && !target.user) return { ...target, user, pass: pass.join(":") };
      } catch {}
    }
    const words = raw.split(/\s+/);
    if (words.length > 1) {
      try {
        return parseStructured(words.join(":"), fallbackType);
      } catch {}
    }
    throw error;
  }
}

function parseStructured(raw: string, fallbackType: "http" | "socks5"): ParsedProxyInput {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new Error("invalid proxy URL");
    }
    if ((url.pathname && url.pathname !== "/") || url.search || url.hash) {
      throw new Error("proxy URL must not contain a path, query, or fragment");
    }
    return validate({
      type: proxyType(url.protocol, fallbackType),
      host: url.hostname.replace(/^\[|\]$/g, ""),
      port: url.port,
      user: decoded(url.username, "username"),
      pass: decoded(url.password, "password"),
    });
  }

  const ipv6 = raw.match(/^\[([^\]]+)]:(\d+)(?::([^:]*)(?::(.*))?)?$/);
  if (ipv6) {
    return validate({
      type: fallbackType,
      host: ipv6[1]!,
      port: ipv6[2]!,
      user: ipv6[3] ?? "",
      pass: ipv6[4] ?? "",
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
    type: fallbackType,
    host: parts.slice(0, portIndex).join(":"),
    port: parts[portIndex]!,
    user: parts[portIndex + 1] ?? "",
    // Passwords can contain colons; everything after the username belongs to it.
    pass: parts.slice(portIndex + 2).join(":"),
  });
}
