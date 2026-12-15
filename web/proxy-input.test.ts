import { expect, test } from "bun:test";
import type { ProxyCheckInput, ProxyCheckResult } from "./api.ts";
import { parsePastedProxy, proxyPreflight, withProxyType } from "./proxy-input.ts";

test("proxy paste splits host:port:username:password and preserves password colons", () => {
  expect(parsePastedProxy("1.2.3.4:1080:user:pa:ss", "socks5")).toEqual({
    type: "socks5",
    host: "1.2.3.4",
    port: "1080",
    user: "user",
    pass: "pa:ss",
  });
});

test("an explicit proxy URL selects its type and decodes credentials", () => {
  expect(parsePastedProxy("socks5://user:p%40ss@proxy.example:1080", "http")).toEqual({
    type: "socks5",
    host: "proxy.example",
    port: "1080",
    user: "user",
    pass: "p@ss",
  });
});

test("proxy paste supports bracketed IPv6 and rejects malformed input", () => {
  expect(parsePastedProxy("[2001:db8::1]:1080:user:pass", "socks5")).toMatchObject({
    host: "2001:db8::1",
    port: "1080",
  });
  expect(parsePastedProxy("2a01:4f8::2:1080:user:pass", "http")).toMatchObject({
    host: "2a01:4f8::2",
    port: "1080",
    user: "user",
    pass: "pass",
  });
  expect(parsePastedProxy("2001:db8::1:2:1080", "http")).toMatchObject({ host: "2001:db8::1:2", port: "1080" });
  expect(() => parsePastedProxy("not-a-proxy", "http")).toThrow("host:port");
  expect(() => parsePastedProxy("proxy.example:not-a-port:user:pass", "http")).toThrow("invalid proxy port");
  expect(() => parsePastedProxy("https://u:p@proxy.example:8443", "http")).toThrow("unsupported proxy type");
});

test("proxy paste accepts the other common formats the server accepts", () => {
  const expected = { type: "http" as const, host: "1.2.3.4", port: "8080", user: "user", pass: "pa:ss" };
  expect(parsePastedProxy("user:pa:ss@1.2.3.4:8080", "http")).toEqual(expected);
  expect(parsePastedProxy("1.2.3.4 8080 user pa:ss", "http")).toEqual(expected);
  expect(parsePastedProxy("1.2.3.4:8080\tuser:pa:ss", "http")).toEqual(expected);
  expect(parsePastedProxy("​http 1.2.3.4:8080:user:pa:ss ", "socks5")).toEqual(expected);
  expect(parsePastedProxy("socks5 1.2.3.4:1080", "http")).toEqual({ type: "socks5", host: "1.2.3.4", port: "1080", user: "", pass: "" });
  expect(() => parsePastedProxy("example.com", "http")).toThrow("host:port");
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

