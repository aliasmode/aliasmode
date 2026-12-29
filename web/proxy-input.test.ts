import { expect, test } from "bun:test";
import type { ProxyCheckInput, ProxyCheckResult } from "./api.ts";
import {
  buildBatchProfileInputs,
  formatProxyDisplay,
  formatProxyLegacy,
  parsePastedProxy,
  parseProxyList,
  proxyPreflight,
  withProxyType,
} from "./proxy-input.ts";

test("proxy paste splits host:port:username:password and preserves password colons", () => {
  expect(parsePastedProxy("1.2.3.4:1080:user:pa:ss", "socks5")).toEqual({
    type: "socks5",
    host: "1.2.3.4",
    port: "1080",
    user: "user",
    pass: "pa:ss",
    explicitType: false,
  });
});

test("an explicit proxy URL selects its type, decodes credentials, and handles default ports", () => {
  expect(parsePastedProxy("socks5://user:p%40ss@proxy.example:1080", "http")).toEqual({
    type: "socks5",
    host: "proxy.example",
    port: "1080",
    user: "user",
    pass: "p@ss",
    explicitType: true,
  });
  expect(parsePastedProxy("socks://u:p@proxy.example:1080", "http")).toEqual({
    type: "socks5",
    host: "proxy.example",
    port: "1080",
    user: "u",
    pass: "p",
    explicitType: true,
  });
  expect(parsePastedProxy("socks5h://u:p@proxy.example:1080", "http")).toEqual({
    type: "socks5",
    host: "proxy.example",
    port: "1080",
    user: "u",
    pass: "p",
    explicitType: true,
  });
  expect(parsePastedProxy("https://u:p@proxy.example:8443", "http")).toEqual({
    type: "https",
    host: "proxy.example",
    port: "8443",
    user: "u",
    pass: "p",
    explicitType: true,
  });
  expect(parsePastedProxy("http://1.2.3.4:80", "socks5")).toEqual({
    type: "http",
    host: "1.2.3.4",
    port: "80",
    user: "",
    pass: "",
    explicitType: true,
  });
  expect(parsePastedProxy("https://u:p@1.2.3.4:443", "http")).toEqual({
    type: "https",
    host: "1.2.3.4",
    port: "443",
    user: "u",
    pass: "p",
    explicitType: true,
  });
  // Provider-style scheme://host:port:user:pass
  expect(parsePastedProxy("socks5://1.2.3.4:1080:user:pa:ss", "http")).toEqual({
    type: "socks5",
    host: "1.2.3.4",
    port: "1080",
    user: "user",
    pass: "pa:ss",
    explicitType: true,
  });
});

test("proxy paste supports bracketed/unbracketed IPv6, surrounding quotes, and clear socks4/malformed errors", () => {
  expect(parsePastedProxy("[::1]:8080", "http")).toEqual({
    type: "http",
    host: "::1",
    port: "8080",
    user: "",
    pass: "",
    explicitType: false,
  });
  expect(parsePastedProxy("[2001:db8::1]:1080:user:pass", "socks5")).toMatchObject({
    type: "socks5",
    host: "2001:db8::1",
    port: "1080",
    user: "user",
    pass: "pass",
    explicitType: false,
  });
  expect(parsePastedProxy("2a01:4f8::2:1080:user:pass", "http")).toMatchObject({
    host: "2a01:4f8::2",
    port: "1080",
    user: "user",
    pass: "pass",
  });
  expect(parsePastedProxy("2001:db8::1:2:1080", "http")).toMatchObject({ host: "2001:db8::1:2", port: "1080" });
  expect(parsePastedProxy('"socks5://user:pass@[::1]:1080"', "http")).toEqual({
    type: "socks5",
    host: "::1",
    port: "1080",
    user: "user",
    pass: "pass",
    explicitType: true,
  });
  expect(parsePastedProxy("  '1.2.3.4:8080:u:p'  ", "http")).toEqual({
    type: "http",
    host: "1.2.3.4",
    port: "8080",
    user: "u",
    pass: "p",
    explicitType: false,
  });
  expect(() => parsePastedProxy("not-a-proxy", "http")).toThrow("host:port");
  expect(() => parsePastedProxy("proxy.example:not-a-port:user:pass", "http")).toThrow("invalid proxy port");
  expect(() => parsePastedProxy("socks4://1.2.3.4:1080", "http")).toThrow(/SOCKS4 is not supported/i);
  expect(() => parsePastedProxy("socks4a 1.2.3.4:1080", "http")).toThrow(/SOCKS4 is not supported/i);
  expect(() => parsePastedProxy("ftp://1.2.3.4:21", "http")).toThrow("unsupported proxy type");
});

test("proxy paste accepts user@host, host:port@user:pass, colon-prefixed, and space/tab formats", () => {
  const implicit = { type: "http" as const, host: "1.2.3.4", port: "8080", user: "user", pass: "pa:ss", explicitType: false };
  const explicit = { ...implicit, explicitType: true };
  expect(parsePastedProxy("user:pa:ss@1.2.3.4:8080", "http")).toEqual(implicit);
  expect(parsePastedProxy("1.2.3.4:8080@user:pa:ss", "http")).toEqual(implicit);
  expect(parsePastedProxy("user@1.2.3.4:8080", "http")).toEqual({ ...implicit, pass: "" });
  expect(parsePastedProxy("1.2.3.4 8080 user pa:ss", "http")).toEqual(implicit);
  expect(parsePastedProxy("1.2.3.4:8080\tuser:pa:ss", "http")).toEqual(implicit);
  expect(parsePastedProxy("1.2.3.4\t8080\tuser\tpa:ss", "http")).toEqual(implicit);
  expect(parsePastedProxy("​http 1.2.3.4:8080:user:pa:ss ", "socks5")).toEqual(explicit);
  expect(parsePastedProxy("socks5 1.2.3.4 1080 user pa:ss", "http")).toEqual({
    type: "socks5", host: "1.2.3.4", port: "1080", user: "user", pass: "pa:ss", explicitType: true,
  });
  expect(parsePastedProxy("socks5:1.2.3.4:1080:user:pa:ss", "http")).toEqual({
    type: "socks5", host: "1.2.3.4", port: "1080", user: "user", pass: "pa:ss", explicitType: true,
  });
  expect(parsePastedProxy("socks5 1.2.3.4:1080", "http")).toEqual({
    type: "socks5", host: "1.2.3.4", port: "1080", user: "", pass: "", explicitType: true,
  });
  expect(() => parsePastedProxy("example.com", "http")).toThrow("host:port");
});

test("formatProxyLegacy and formatProxyDisplay round-trip IPv4, IPv6, and blank fields", () => {
  expect(formatProxyLegacy({ host: "", port: "", user: "", pass: "" })).toBe("");
  expect(formatProxyLegacy({ host: "1.2.3.4", port: "8080", user: "", pass: "" })).toBe("1.2.3.4:8080");
  expect(formatProxyLegacy({ host: "1.2.3.4", port: "8080", user: "u", pass: "p:w" })).toBe("1.2.3.4:8080:u:p:w");
  expect(formatProxyLegacy({ host: "::1", port: "1080", user: "u", pass: "p" })).toBe("[::1]:1080:u:p");
  expect(formatProxyDisplay({ host: "::1", port: "1080" })).toBe("[::1]:1080");
  expect(formatProxyDisplay({ host: "1.2.3.4", port: "8080" })).toBe("1.2.3.4:8080");
});

test("parseProxyList skips blanks/comments, tracks line numbers, auto-detects types, and optionally deduplicates", () => {
  const input = [
    "# Residential batch",
    "",
    "socks5://u1:p1@1.1.1.1:1080",
    "2.2.2.2:8080:u2:p2",
    "bad-line-here",
    "// ignored comment",
    "socks5://u1:p1@1.1.1.1:1080",
    "https://u3:p3@3.3.3.3:8443",
    "socks4://4.4.4.4:1080",
  ].join("\n");

  const withDups = parseProxyList(input, "http");
  expect(withDups.totalLines).toBe(6);
  expect(withDups.duplicates).toBe(0);
  expect(withDups.valid.map((entry) => [entry.line, entry.proxy.type, entry.proxy.host, entry.proxy.port, entry.proxy.user])).toEqual([
    [3, "socks5", "1.1.1.1", "1080", "u1"],
    [4, "http", "2.2.2.2", "8080", "u2"],
    [7, "socks5", "1.1.1.1", "1080", "u1"],
    [8, "https", "3.3.3.3", "8443", "u3"],
  ]);
  expect(withDups.errors.map((err) => err.line)).toEqual([5, 9]);
  expect(withDups.errors[1]!.error).toMatch(/SOCKS4/i);

  const deduped = parseProxyList(input, "socks5", { deduplicate: true });
  expect(deduped.totalLines).toBe(6);
  expect(deduped.duplicates).toBe(1);
  expect(deduped.valid.map((entry) => [entry.line, entry.proxy.type, entry.proxy.host])).toEqual([
    [3, "socks5", "1.1.1.1"],
    [4, "socks5", "2.2.2.2"],
    [8, "https", "3.3.3.3"],
  ]);
});

test("buildBatchProfileInputs creates numbered NewProfileInput payloads for each proxy", () => {
  const parsed = parseProxyList("socks5://u:p@1.1.1.1:1080\n2.2.2.2:8080", "http");
  expect(buildBatchProfileInputs(parsed.valid, {
    namePrefix: "Warmup",
    group: "Sales",
    engine: "firefox",
    chromiumRuntime: "aliasmode",
  })).toEqual([
    {
      name: "Warmup 1",
      engine: "firefox",
      group: "Sales",
      proxy: { type: "socks5", host: "1.1.1.1", port: "1080", user: "u", pass: "p" },
    },
    {
      name: "Warmup 2",
      engine: "firefox",
      group: "Sales",
      proxy: { type: "http", host: "2.2.2.2", port: "8080", user: "", pass: "" },
    },
  ]);

  expect(buildBatchProfileInputs(parsed.valid, {
    namePrefix: "",
    engine: "chromium",
    chromiumRuntime: "aliasmode",
  })[0]).toEqual({
    name: "",
    engine: "chromium",
    chromiumRuntime: "aliasmode",
    proxy: { type: "socks5", host: "1.1.1.1", port: "1080", user: "u", pass: "p" },
  });
});

const proxy = { type: "socks5", host: "us.example", port: "8000", user: "u", pass: "p" };
const checker = (answers: Record<string, ProxyCheckResult | Error>) => {
  const asked: string[] = [];
  const check = async (input: ProxyCheckInput) => {
    asked.push(input.type ?? "");
    const answer = answers[input.type ?? ""]!;
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { asked, check };
};
const working: ProxyCheckResult = { status: "working", attempts: 3, successes: 3, ip: "203.0.113.5", city: "Los Angeles" };
const failed: ProxyCheckResult = { status: "failed", attempts: 3, successes: 0, reason: "connection_failed" };

test("a proxy that fails as SOCKS5 but works as HTTP stops the save and offers HTTP", async () => {
  const { asked, check } = checker({ socks5: failed, http: working });
  expect(await proxyPreflight(proxy, check)).toEqual({ ok: false, type: "socks5", result: failed, alternative: { type: "http", result: working } });
  expect(asked).toEqual(["socks5", "http"]);
});

test("a proxy that fails as both types stops the save without an offer", async () => {
  const { check } = checker({ http: failed, socks5: failed });
  expect(await proxyPreflight({ ...proxy, type: "http" }, check)).toEqual({ ok: false, type: "http", result: failed });
});

test("a refused login is the reason that Save shows, also when only the other type gives it", async () => {
  const refused: ProxyCheckResult = { ...failed, reason: "authentication_failed" };
  expect(await proxyPreflight({ ...proxy, type: "http" }, checker({ http: refused, socks5: failed }).check)).toEqual({ ok: false, type: "http", result: refused });
  expect(await proxyPreflight({ ...proxy, type: "http" }, checker({ http: failed, socks5: refused }).check)).toEqual({ ok: false, type: "http", result: refused });
});

test("a working proxy, a check that cannot run, or an unresolvable host behave as before", async () => {
  expect(await proxyPreflight(proxy, checker({ socks5: working }).check)).toEqual({ ok: true });
  expect(await proxyPreflight(proxy, checker({ socks5: new Error("unavailable") }).check)).toEqual({ ok: true });
  const dns = { ...failed, reason: "dns_failed" as const };
  const { asked, check } = checker({ socks5: dns, http: working });
  expect(await proxyPreflight(proxy, check)).toEqual({ ok: false, type: "socks5", result: dns });
  expect(asked).toEqual(["socks5"]);
});

test("switching the type rewrites a type written in the proxy text", () => {
  expect(withProxyType("socks5://u:p@us.example:8000", "http")).toBe("http://u:p@us.example:8000");
  expect(withProxyType("socks5 us.example:8000:u:p", "http")).toBe("http us.example:8000:u:p");
  expect(withProxyType("us.example:8000:u:p", "socks5")).toBe("us.example:8000:u:p");
});

