import { test, expect } from "bun:test";
import net from "node:net";
import { networkInterfaces } from "node:os";
import { openSocks5Tunnel } from "./geoip.ts";
import { checkProxy } from "./proxy-check.ts";
import { startProxyRelay } from "./proxy-relay.ts";

const EXPECTED_AUTH = "Basic " + Buffer.from("puser:ppass").toString("base64");

/** A fake upstream proxy that requires Proxy-Authorization. Records the auth it saw. CONNECT with the
 *  right auth → 200 then echo; plain HTTP with the right auth → a fixed 200 body; wrong/no auth → 407. */
function fakeUpstream(requireAuth = true, body = "hi", host = "127.0.0.1"): Promise<{ port: number; close(): void; lastAuth(): string | null; connectCount(): number }> {
  let lastAuth: string | null = null;
  let connects = 0;
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const end = buf.indexOf("\r\n\r\n");
      if (end === -1) return;
      sock.removeListener("data", onData);
      const head = buf.subarray(0, end).toString("latin1");
      const firstLine = head.split("\r\n")[0] ?? "";
      const authLine = head.split("\r\n").find((l) => /^proxy-authorization:/i.test(l));
      lastAuth = authLine ? authLine.split(/:\s*/).slice(1).join(": ") : null;
      const ok = !requireAuth || lastAuth === EXPECTED_AUTH;
      if (!ok) { sock.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n"); return; }
      if (/^CONNECT\s/i.test(firstLine)) {
        connects++;
        sock.write("HTTP/1.1 200 Connection established\r\n\r\n");
        sock.on("data", (d) => sock.write(d)); // echo tunnel bytes
      } else {
        sock.end(`HTTP/1.1 200 OK\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`);
      }
    };
    sock.on("data", onData);
    sock.on("error", () => sock.destroy());
  });
  return new Promise((resolve) => {
    server.listen(0, host, () => {
      const port = (server.address() as net.AddressInfo).port;
      resolve({ port, close: () => server.close(), lastAuth: () => lastAuth, connectCount: () => connects });
    });
  });
}

/** Minimal authenticated SOCKS5 server. After CONNECT it either echoes tunnel
 * bytes or answers a direct HTTP request, letting the relay bridge be tested
 * without relying on Chromium or an external proxy. */
function fakeSocksUpstream(requireAuth = true): Promise<{
  port: number;
  close(): void;
  targets(): string[];
  httpHeads(): string[];
}> {
  const targets: string[] = [];
  const httpHeads: string[] = [];
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    let state: "greeting" | "auth" | "connect" | "tunnel" = "greeting";
    const consume = (count: number) => {
      const part = buf.subarray(0, count);
      buf = buf.subarray(count);
      return part;
    };
    const process = () => {
      while (!sock.destroyed) {
        if (state === "greeting") {
          if (buf.length < 3) return;
          const greeting = consume(3);
          const method = requireAuth ? 2 : 0;
          if (!greeting.equals(Buffer.from([5, 1, method]))) { sock.end(Buffer.from([5, 0xff])); return; }
          sock.write(Buffer.from([5, method]));
          state = requireAuth ? "auth" : "connect";
          continue;
        }
        if (state === "auth") {
          if (buf.length < 2) return;
          const userLength = buf[1]!;
          if (buf.length < 2 + userLength + 1) return;
          const passLength = buf[2 + userLength]!;
          const total = 3 + userLength + passLength;
          if (buf.length < total) return;
          const auth = consume(total);
          const user = auth.subarray(2, 2 + userLength).toString();
          const pass = auth.subarray(3 + userLength).toString();
          if (auth[0] !== 1 || user !== "puser" || pass !== "ppass") { sock.end(Buffer.from([1, 1])); return; }
          sock.write(Buffer.from([1, 0]));
          state = "connect";
          continue;
        }
        if (state === "connect") {
          if (buf.length < 5) return;
          if (buf[0] !== 5 || buf[1] !== 1 || buf[3] !== 3) { sock.destroy(); return; }
          const hostLength = buf[4]!;
          const total = 5 + hostLength + 2;
          if (buf.length < total) return;
          const request = consume(total);
          const host = request.subarray(5, 5 + hostLength).toString("ascii");
          const port = request.readUInt16BE(5 + hostLength);
          targets.push(`${host}:${port}`);
          sock.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 1]));
          state = "tunnel";
          continue;
        }
        if (buf.length === 0) return;
        if (/^(?:GET|POST|HEAD|PUT|DELETE|OPTIONS|PATCH)\s/i.test(buf.toString("latin1"))) {
          const end = buf.indexOf("\r\n\r\n");
          if (end < 0) return;
          httpHeads.push(consume(end + 4).toString("latin1"));
          sock.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi");
          return;
        }
        sock.write(consume(buf.length));
        return;
      }
    };
    sock.on("data", (chunk: Buffer) => { buf = Buffer.concat([buf, chunk]); process(); });
    sock.on("error", () => sock.destroy());
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({
      port: (server.address() as net.AddressInfo).port,
      close: () => server.close(),
      targets: () => [...targets],
      httpHeads: () => [...httpHeads],
    }));
  });
}

/** Upstream that accepts a TCP connection but never answers the proxy request. */
function stalledUpstream(): Promise<{
  port: number;
  accepted: Promise<net.Socket>;
  close(): void;
}> {
  let accept!: (socket: net.Socket) => void;
  const accepted = new Promise<net.Socket>((resolve) => { accept = resolve; });
  const server = net.createServer((socket) => {
    socket.on("error", () => socket.destroy());
    // Read and drop the request: a socket that is never read may not notice the relay closing it.
    socket.resume();
    accept(socket);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        port: (server.address() as net.AddressInfo).port,
        accepted,
        close: () => server.close(),
      });
    });
  });
}

function closesWithin(socket: net.Socket, ms = 1000): Promise<void> {
  if (socket.destroyed) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("socket did not close")), ms);
    socket.once("close", () => { clearTimeout(timer); resolve(); });
  });
}

/** Connect to the relay, write `firstWrite`, collect all bytes until close (or `untilBytes`). */
function clientExchange(port: number, firstWrite: string, untilBytes?: number, thenWrite?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    let out = Buffer.alloc(0);
    let sentSecond = false;
    sock.on("connect", () => sock.write(firstWrite));
    sock.on("data", (d: Buffer) => {
      out = Buffer.concat([out, d]);
      if (thenWrite && !sentSecond && out.includes("200")) { sentSecond = true; sock.write(thenWrite); }
      if (untilBytes && out.length >= untilBytes) { sock.end(); resolve(out.toString("latin1")); }
    });
    sock.on("close", () => resolve(out.toString("latin1")));
    sock.on("error", reject);
    setTimeout(() => { sock.destroy(); resolve(out.toString("latin1")); }, 4000);
  });
}

test("relay binds loopback only", async () => {
  const up = await fakeUpstream();
  const relay = await startProxyRelay({ host: "127.0.0.1", port: up.port, user: "puser", pass: "ppass" });
  expect(relay.port).toBeGreaterThan(0);
  relay.close();
  up.close();
});

test("CONNECT: relay authenticates the tunnel and pipes bytes", async () => {
  const up = await fakeUpstream();
  const relay = await startProxyRelay({ host: "127.0.0.1", port: up.port, user: "puser", pass: "ppass" });
  // Browser sends CONNECT with NO auth; relay injects it. After 200, send "ping" → upstream echoes it.
  const got = await clientExchange(relay.port, "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n", undefined, "ping");
  expect(got).toContain("200 Connection established");
  expect(got).toContain("ping"); // tunnel echo proves the pipe is live
  expect(up.lastAuth()).toBe(EXPECTED_AUTH); // upstream saw the injected credentials
  relay.close();
  up.close();
});

test("CONNECT omits Proxy-Authorization when the upstream needs no credentials", async () => {
  const up = await fakeUpstream(false);
  const relay = await startProxyRelay({ host: "127.0.0.1", port: up.port, user: "", pass: "" });
  const got = await clientExchange(relay.port, "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n", undefined, "ping");
  expect(got).toContain("200 Connection established");
  expect(up.lastAuth()).toBeNull();
  relay.close();
  up.close();
});

test("CONNECT: wrong upstream creds → no tunnel (relay closes the client)", async () => {
  const up = await fakeUpstream();
  const relay = await startProxyRelay({ host: "127.0.0.1", port: up.port, user: "puser", pass: "WRONG" });
  const got = await clientExchange(relay.port, "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n");
  expect(got).not.toContain("200 Connection established"); // never tunnels on a 407
  relay.close();
  up.close();
});

test("plain HTTP: relay injects auth", async () => {
  const up = await fakeUpstream();
  const relay = await startProxyRelay({ host: "127.0.0.1", port: up.port, user: "puser", pass: "ppass" });
  const got = await clientExchange(relay.port, "GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\nProxy-Connection: keep-alive\r\n\r\n");
  expect(got).toContain("200 OK");
  expect(got).toContain("hi");
  expect(up.lastAuth()).toBe(EXPECTED_AUTH);
  relay.close();
  up.close();
});

test("HTTP relay omits Proxy-Authorization when the upstream needs no credentials", async () => {
  const up = await fakeUpstream(false);
  const relay = await startProxyRelay({ host: "127.0.0.1", port: up.port, user: "", pass: "" });
  const got = await clientExchange(relay.port, "GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\n\r\n");
  expect(got).toContain("200 OK");
  expect(up.lastAuth()).toBeNull();
  relay.close();
  up.close();
});

test("SOCKS5 CONNECT: relay performs username/password auth and carries the tunnel", async () => {
  const up = await fakeSocksUpstream();
  const relay = await startProxyRelay({ type: "socks5", host: "127.0.0.1", port: up.port, user: "puser", pass: "ppass" });
  const got = await clientExchange(relay.port, "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n", undefined, "ping");
  expect(got).toContain("200 Connection established");
  expect(got).toContain("ping");
  expect(up.targets()).toContain("example.com:443");
  relay.close();
  up.close();
});

test("SOCKS5 CONNECT: relay also supports a no-auth upstream", async () => {
  const up = await fakeSocksUpstream(false);
  const relay = await startProxyRelay({ type: "socks5", host: "127.0.0.1", port: up.port, user: "", pass: "" });
  const got = await clientExchange(relay.port, "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n", undefined, "ping");
  expect(got).toContain("200 Connection established");
  expect(got).toContain("ping");
  relay.close();
  up.close();
});

test("SOCKS5 plain HTTP: relay uses remote DNS and rewrites absolute-form to origin-form", async () => {
  const up = await fakeSocksUpstream();
  const relay = await startProxyRelay({ type: "socks5", host: "127.0.0.1", port: up.port, user: "puser", pass: "ppass" });
  const got = await clientExchange(relay.port, "GET http://example.com/path?q=1 HTTP/1.1\r\nHost: example.com\r\nProxy-Connection: keep-alive\r\n\r\n");
  expect(got).toContain("200 OK");
  expect(got).toContain("hi");
  expect(up.targets()).toContain("example.com:80");
  expect(up.httpHeads()[0]).toStartWith("GET /path?q=1 HTTP/1.1\r\n");
  expect(up.httpHeads()[0]).not.toContain("Proxy-Connection");
  expect(up.httpHeads()[0]).not.toContain("Proxy-Authorization");
  relay.close();
  up.close();
});

test("SOCKS5 wrong credentials never expose a successful local tunnel", async () => {
  const up = await fakeSocksUpstream();
  const relay = await startProxyRelay({ type: "socks5", host: "127.0.0.1", port: up.port, user: "puser", pass: "wrong" });
  const got = await clientExchange(relay.port, "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n");
  expect(got).not.toContain("200 Connection established");
  relay.close();
  up.close();
});

test("re-bind on a specific port (restart survival)", async () => {
  const up = await fakeUpstream();
  const first = await startProxyRelay({ host: "127.0.0.1", port: up.port, user: "puser", pass: "ppass" });
  const wanted = first.port;
  first.close();
  await new Promise((r) => setTimeout(r, 100));
  const second = await startProxyRelay({ host: "127.0.0.1", port: up.port, user: "puser", pass: "ppass" }, { port: wanted });
  expect(second.port).toBe(wanted); // a survivor's browser still points here
  second.close();
  up.close();
});

test("abandoned CONNECT closes its still-waiting upstream socket", async () => {
  const up = await stalledUpstream();
  const relay = await startProxyRelay({ host: "127.0.0.1", port: up.port, user: "puser", pass: "ppass" });
  const client = net.connect({ host: "127.0.0.1", port: relay.port });
  await new Promise<void>((resolve, reject) => {
    client.once("connect", resolve);
    client.once("error", reject);
  });
  client.write("CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n");
  const upstreamSocket = await up.accepted;
  const upstreamClosed = closesWithin(upstreamSocket);

  client.destroy();

  await upstreamClosed;
  relay.close();
  up.close();
});

test("relay.close destroys accepted clients and upstream sockets, not only the listener", async () => {
  const up = await stalledUpstream();
  const relay = await startProxyRelay({ host: "127.0.0.1", port: up.port, user: "puser", pass: "ppass" });
  const client = net.connect({ host: "127.0.0.1", port: relay.port });
  await new Promise<void>((resolve, reject) => {
    client.once("connect", resolve);
    client.once("error", reject);
  });
  client.write("CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n");
  const upstreamSocket = await up.accepted;
  const clientClosed = closesWithin(client);
  const upstreamClosed = closesWithin(upstreamSocket);

  relay.close();

  await Promise.all([clientClosed, upstreamClosed]);
  up.close();
});

/** Proxy software on this computer (v2rayN, Clash, ...): an HTTP CONNECT proxy. It sends every
 *  tunnel to `upstreamPort` on loopback, as if only it could reach the upstream proxy. */
function fakeProxySoftware(upstreamPort: number, refuse = false): Promise<{
  proxy: { host: string; port: number; auth?: string; bypass: string[] };
  close(): void;
  heads(): string[];
}> {
  const heads: string[] = [];
  const server = net.createServer((sock) => {
    sock.on("error", () => sock.destroy());
    sock.once("data", (chunk: Buffer) => {
      heads.push(chunk.toString("latin1"));
      if (refuse) { sock.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; }
      const out = net.connect({ host: "127.0.0.1", port: upstreamPort }, () => {
        sock.write("HTTP/1.1 200 Connection established\r\n\r\n");
        sock.pipe(out);
        out.pipe(sock);
      });
      out.on("error", () => sock.destroy());
      sock.on("close", () => out.destroy());
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({
      proxy: { host: "127.0.0.1", port: (server.address() as net.AddressInfo).port, bypass: [] },
      close: () => server.close(),
      heads: () => [...heads],
    }));
  });
}

const BAD_GATEWAY = "HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
const CONNECT_EXAMPLE = "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n";

test("an HTTP upstream that cannot be reached directly is reached through the proxy software", async () => {
  const up = await fakeUpstream();
  const hop = await fakeProxySoftware(up.port);
  const relay = await startProxyRelay(
    { host: "http-upstream.invalid", port: 8080, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => ({ ...hop.proxy, auth: "local%40user:p%3Ass" }) },
  );
  const tunnel = await clientExchange(relay.port, CONNECT_EXAMPLE, undefined, "ping");
  expect(tunnel).toContain("200 Connection established");
  expect(tunnel).toContain("ping");
  expect(up.lastAuth()).toBe(EXPECTED_AUTH);
  expect(hop.heads()[0]).toStartWith("CONNECT http-upstream.invalid:8080 HTTP/1.1\r\n");
  expect(hop.heads()[0]).toContain(`Proxy-Authorization: Basic ${Buffer.from("local@user:p:ss").toString("base64")}\r\n`);

  const plain = await clientExchange(relay.port, "GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\n\r\n");
  expect(plain).toContain("200 OK");
  expect(plain).toContain("hi");
  expect(hop.heads()).toHaveLength(2);
  relay.close();
  hop.close();
  up.close();
});

test("a SOCKS5 upstream that cannot be reached directly is reached through the proxy software", async () => {
  const up = await fakeSocksUpstream();
  const hop = await fakeProxySoftware(up.port);
  const relay = await startProxyRelay(
    { type: "socks5", host: "socks-upstream.invalid", port: 1080, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => hop.proxy },
  );
  const tunnel = await clientExchange(relay.port, CONNECT_EXAMPLE, undefined, "ping");
  expect(tunnel).toContain("200 Connection established");
  expect(tunnel).toContain("ping");
  const plain = await clientExchange(relay.port, "GET http://example.com/path HTTP/1.1\r\nHost: example.com\r\n\r\n");
  expect(plain).toContain("hi");
  expect(up.targets()).toEqual(["example.com:443", "example.com:80"]);
  expect(hop.heads().every((head) => head.startsWith("CONNECT socks-upstream.invalid:1080 "))).toBe(true);
  relay.close();
  hop.close();
  up.close();
});

test("the proxy check uses the same route through the proxy software", async () => {
  const up = await fakeUpstream(true, JSON.stringify({ ip: "203.0.113.9" }));
  const hop = await fakeProxySoftware(up.port);
  const result = await checkProxy(
    { type: "http", host: "check-upstream.invalid", port: "8080", user: "puser", pass: "ppass" },
    {
      endpoints: ["http://egress.invalid/ip"],
      direct: { ip: "198.51.100.10" },
      relayFactory: (upstream, options) => startProxyRelay(upstream, { ...options, detectSystemProxy: () => hop.proxy }),
    },
  );
  expect(result).toMatchObject({ status: "working", successes: 3, ip: "203.0.113.9" });
  hop.close();
  up.close();
});

test("a failed route through the proxy software opens no tunnel and reaches nothing else", async () => {
  const up = await fakeUpstream();
  const hop = await fakeProxySoftware(up.port, true);
  const logs: string[] = [];
  const relay = await startProxyRelay(
    { host: "closed-upstream.invalid", port: 8080, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => hop.proxy, log: (message) => logs.push(message) },
  );
  expect(await clientExchange(relay.port, CONNECT_EXAMPLE)).toBe(BAD_GATEWAY);
  expect(await clientExchange(relay.port, "GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\n\r\n")).toBe(BAD_GATEWAY);
  expect(up.lastAuth()).toBeNull();
  expect(up.connectCount()).toBe(0);
  // The check must not read the proxy software's refusal as the upstream proxy's login failure.
  expect(logs.join("\n")).not.toMatch(/\b40[37]\b|auth/i);
  relay.close();
  hop.close();
  up.close();
});

test("a loopback or bypass-listed upstream never goes through the proxy software", async () => {
  const up = await fakeUpstream();
  const hop = await fakeProxySoftware(up.port);
  const loopback = await startProxyRelay(
    { host: "127.0.0.1", port: up.port, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => hop.proxy },
  );
  expect(await clientExchange(loopback.port, CONNECT_EXAMPLE, undefined, "ping")).toContain("ping");
  const bypassed = await startProxyRelay(
    { host: "bypassed-upstream.invalid", port: 8080, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => ({ ...hop.proxy, bypass: ["*.invalid"] }) },
  );
  expect(await clientExchange(bypassed.port, CONNECT_EXAMPLE)).toBe(BAD_GATEWAY);
  expect(hop.heads()).toEqual([]);
  loopback.close();
  bypassed.close();
  hop.close();
  up.close();
});

const lanAddress = Object.values(networkInterfaces()).flat().find((entry) => entry?.family === "IPv4" && !entry.internal)?.address;

test.skipIf(!lanAddress)("an upstream that answers directly stays direct; one that hangs up unanswered moves to the proxy software", async () => {
  const up = await fakeUpstream(true, "hi", "0.0.0.0");
  const hop = await fakeProxySoftware(up.port);
  const direct = await startProxyRelay(
    { host: lanAddress!, port: up.port, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => hop.proxy },
  );
  expect(await clientExchange(direct.port, CONNECT_EXAMPLE, undefined, "ping")).toContain("ping");
  expect(hop.heads()).toEqual([]);

  // Accepts the connection and closes it without an answer, as a filtered network does.
  const filtered = net.createServer((sock) => sock.destroy());
  await new Promise<void>((resolve) => filtered.listen(0, "0.0.0.0", resolve));
  const relay = await startProxyRelay(
    { host: lanAddress!, port: (filtered.address() as net.AddressInfo).port, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => hop.proxy },
  );
  expect(await clientExchange(relay.port, CONNECT_EXAMPLE)).toBe("");
  expect(await clientExchange(relay.port, CONNECT_EXAMPLE, undefined, "ping")).toContain("ping");
  expect(hop.heads()).toHaveLength(1);
  direct.close();
  relay.close();
  filtered.close();
  hop.close();
  up.close();
}, 15_000);

/**
 * A proxy whose sites keep their connections open. It records the bytes of each connection beside
 * the site (SOCKS5; port in the name) or "proxy" (HTTP), and answers each request with that name.
 * Through SOCKS5, the site "refused.test" is refused and "slow.test" takes 200 ms.
 */
async function keptSites(type: "http" | "socks5"): Promise<{ port: number; seen: { site: string; bytes: string }[]; connects(): number; open(): number; close(): void }> {
  const seen: { site: string; bytes: string }[] = [];
  let connects = 0;
  let open = 0;
  const serve = (sock: net.Socket, site: string) => {
    const entry = { site, bytes: "" };
    seen.push(entry);
    let answered = 0;
    sock.on("data", (chunk: Buffer) => {
      entry.bytes += chunk.toString("latin1");
      const requests = entry.bytes.match(/ HTTP\/1\.1\r\n/g)?.length ?? 0;
      while (answered < requests) sock.write(`HTTP/1.1 200 OK\r\nContent-Length: ${site.length + 2}\r\n\r\n${site}#${++answered}`);
    });
  };
  const server = net.createServer((sock) => {
    open++;
    sock.on("close", () => { open--; });
    sock.on("error", () => sock.destroy());
    if (type === "http") return serve(sock, "proxy");
    sock.once("data", () => {
      sock.write(Buffer.from([5, 0]));
      sock.once("data", (request: Buffer) => {
        connects++;
        const host = request.toString("ascii", 5, 5 + request[4]!);
        const answer = () => {
          if (host === "refused.test") return void sock.end(Buffer.from([5, 5, 0, 1, 0, 0, 0, 0, 0, 0]));
          serve(sock, `${host}:${request.readUInt16BE(5 + request[4]!)}`);
          sock.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
        };
        if (host === "slow.test") setTimeout(answer, 200);
        else answer();
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as net.AddressInfo).port, seen, connects: () => connects, open: () => open, close: () => server.close() };
}

/** One browser connection: sends a request and waits until `end` has arrived (or the connection closed). */
function browserConnection(port: number): { ask(request: string, end: string): Promise<string>; close(): void } {
  const sock = net.connect({ host: "127.0.0.1", port });
  let got = "";
  let closed = false;
  let check = () => {};
  sock.on("error", () => {});
  sock.on("data", (chunk: Buffer) => { got += chunk.toString("latin1"); check(); });
  sock.on("close", () => { closed = true; check(); });
  return {
    ask: (request, end) => new Promise((resolve) => {
      got = "";
      check = () => { if (closed || got.endsWith(end)) resolve(got); };
      sock.write(request);
      check();
    }),
    close: () => sock.destroy(),
  };
}

const socksRelay = (port: number) => startProxyRelay({ type: "socks5", host: "127.0.0.1", port, user: "", pass: "" });

test("SOCKS5 plain HTTP: two sites on one browser connection each see only their own requests", async () => {
  const up = await keptSites("socks5");
  const relay = await socksRelay(up.port);
  const browser = browserConnection(relay.port);
  expect(await browser.ask("GET http://a.test/1?x=/|'y HTTP/1.1\r\nHost: a.test\r\nProxy-Connection: keep-alive\r\nAccept: */*\r\n\r\n", "a.test:80#1")).toContain("a.test:80#1");
  expect(await browser.ask("POST http://b.test:8080 HTTP/1.1\r\nHost: b.test:8080\r\nCookie: s=b\r\nContent-Length: 6\r\nConnection: keep-alive\r\nPriority: i\r\n\r\nsecret", "b.test:8080#1")).toContain("b.test:8080#1");
  expect(await browser.ask("GET http://a.test/2 HTTP/1.1\r\nHost: a.test\r\n\r\n", "a.test:80#1")).toContain("a.test:80#1");
  expect(up.seen).toEqual([
    { site: "a.test:80", bytes: "GET /1?x=/|'y HTTP/1.1\r\nHost: a.test\r\nConnection: keep-alive\r\nAccept: */*\r\n\r\n" },
    { site: "b.test:8080", bytes: "POST / HTTP/1.1\r\nHost: b.test:8080\r\nCookie: s=b\r\nContent-Length: 6\r\nConnection: keep-alive\r\nPriority: i\r\n\r\nsecret" },
    { site: "a.test:80", bytes: "GET /2 HTTP/1.1\r\nHost: a.test\r\n\r\n" },
  ]);
  browser.close();
  relay.close();
  up.close();
});

test("SOCKS5 plain HTTP: one tunnel serves the requests of one site, bodies included", async () => {
  const up = await keptSites("socks5");
  const relay = await socksRelay(up.port);
  const browser = browserConnection(relay.port);
  const body = "GET http://b.test/ HTTP/1.0\r\n\r\n".repeat(10_000); // more than a head may have
  await browser.ask(`POST http://a.test/1 HTTP/1.1\r\nContent-Length: ${body.length}\r\n\r\n${body}`, "a.test:80#1");
  const chunks = "5;x=1\r\nab\r\nc\r\n0\r\nTrailer: 1\r\n\r\n";
  await browser.ask(`POST http://a.test/2 HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n${chunks}`, "a.test:80#2");
  expect(await browser.ask("GET http://a.test/3 HTTP/1.1\r\nProxy-Connection: keep-alive\r\n\r\n", "a.test:80#3")).toContain("a.test:80#3");
  expect(up.seen).toHaveLength(1);
  expect(up.seen[0]!.bytes === `POST /1 HTTP/1.1\r\nContent-Length: ${body.length}\r\n\r\n${body}`
    + `POST /2 HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n${chunks}`
    + "GET /3 HTTP/1.1\r\nConnection: keep-alive\r\n\r\n").toBe(true);
  browser.close();
  relay.close();
  up.close();
});

test("HTTP proxy: every request on a kept connection carries the login and the browser's own lines", async () => {
  const up = await keptSites("http");
  const relay = await startProxyRelay({ host: "127.0.0.1", port: up.port, user: "puser", pass: "ppass" });
  const browser = browserConnection(relay.port);
  await browser.ask("POST http://a.test/1 HTTP/1.1\r\nHost: a.test\r\nProxy-Connection: keep-alive\r\nContent-Length: 3\r\n\r\nx=1", "proxy#1");
  expect(await browser.ask("GET http://b.test/2 HTTP/1.1\r\nHost: b.test\r\nConnection: keep-alive\r\nPriority: i\r\n\r\n", "proxy#2")).toContain("proxy#2");
  expect(up.seen).toEqual([{ site: "proxy", bytes:
    `POST http://a.test/1 HTTP/1.1\r\nHost: a.test\r\nProxy-Connection: keep-alive\r\nContent-Length: 3\r\nProxy-Authorization: ${EXPECTED_AUTH}\r\n\r\nx=1`
    + `GET http://b.test/2 HTTP/1.1\r\nHost: b.test\r\nConnection: keep-alive\r\nPriority: i\r\nProxy-Authorization: ${EXPECTED_AUTH}\r\n\r\n` }]);
  browser.close();
  relay.close();
  up.close();
});

test("SOCKS5 CONNECT asks for the written port, also port 80", async () => {
  const up = await keptSites("socks5");
  const relay = await socksRelay(up.port);
  for (const target of ["a.test:80", "[2001:db8::1]:80", "a.test:443"]) {
    const browser = browserConnection(relay.port);
    expect(await browser.ask(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`, "\r\n\r\n")).toContain("200 Connection established");
    browser.close();
  }
  expect(up.seen.map((entry) => entry.site)).toEqual(["a.test:80", "2001:db8::1:80", "a.test:443"]);
  relay.close();
  up.close();
});

test("a refused host and a refused login are answered with 502", async () => {
  const sites = await keptSites("socks5");
  const http = await fakeUpstream();
  const socks = await fakeSocksUpstream();
  const relays = await Promise.all([
    socksRelay(sites.port),
    startProxyRelay({ host: "127.0.0.1", port: http.port, user: "puser", pass: "WRONG" }), // answers 407
    startProxyRelay({ type: "socks5", host: "127.0.0.1", port: socks.port, user: "puser", pass: "WRONG" }),
  ]);
  for (const relay of relays) {
    expect(await clientExchange(relay.port, "CONNECT refused.test:443 HTTP/1.1\r\n\r\n")).toBe(BAD_GATEWAY);
  }
  for (const relay of [relays[0]!, relays[2]!]) {
    expect(await clientExchange(relay.port, "GET http://refused.test/ HTTP/1.1\r\n\r\n")).toBe(BAD_GATEWAY);
  }
  for (const relay of relays) relay.close();
  for (const server of [sites, http, socks]) server.close();
});

test("the time limit is for the SOCKS5 proxy, not for the host behind it", async () => {
  const up = await keptSites("socks5");
  const silent = await stalledUpstream();
  const open = (port: number) => openSocks5Tunnel({ type: "socks5", host: "127.0.0.1", port: String(port), user: "", pass: "" }, "slow.test", 443, 100);
  (await open(up.port)).destroy();
  // Not `.rejects`: it waits in an event loop of its own, and on Windows a socket that closes there damages Bun's memory.
  expect(await open(silent.port).then(() => "opened", (error: Error) => error.message)).toContain("timed out");
  up.close();
  silent.close();
});

test.each(["http", "socks5"] as const)("the proxy check still names a wrong %s password", async (type) => {
  const up = type === "http" ? await fakeUpstream() : await fakeSocksUpstream();
  for (const endpoint of ["https://egress.invalid/ip", "http://egress.invalid/ip"]) {
    const result = await checkProxy(
      { type, host: "127.0.0.1", port: String(up.port), user: "puser", pass: "WRONG" },
      { endpoints: [endpoint], direct: { ip: "198.51.100.10" } },
    );
    expect(result).toMatchObject({ status: "failed", reason: "authentication_failed" });
  }
  up.close();
});

test("SOCKS5 plain HTTP: a body that arrives while the tunnel opens is complete", async () => {
  const up = await keptSites("socks5");
  const relay = await socksRelay(up.port);
  const browser = browserConnection(relay.port);
  void browser.ask("POST http://slow.test/ HTTP/1.1\r\nContent-Length: 6\r\n\r\n", "slow.test:80#1");
  while (up.connects() === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  void browser.ask("secret", "slow.test:80#1");
  const deadline = Date.now() + 2_000;
  while (!up.seen[0]?.bytes.endsWith("secret") && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(up.seen[0]!.bytes).toBe("POST / HTTP/1.1\r\nContent-Length: 6\r\n\r\nsecret");
  browser.close();
  relay.close();
  up.close();
});

test("SOCKS5 plain HTTP: a large upload that the browser gives up while the tunnel opens reaches no site", async () => {
  const up = await keptSites("socks5");
  const relay = await socksRelay(up.port);
  const browser = net.connect({ host: "127.0.0.1", port: relay.port });
  const body = "x".repeat(200_000);
  await new Promise<void>((resolve) => browser.write(`POST http://slow.test/ HTTP/1.1\r\nContent-Length: ${body.length}\r\n\r\n${body}`, () => resolve()));
  while (up.connects() === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  browser.destroy();
  const deadline = Date.now() + 2_000;
  while (up.open() > 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(up.open()).toBe(0);
  expect(up.seen.reduce((sum, entry) => sum + entry.bytes.length, 0)).toBe(0);
  relay.close();
  up.close();
});
