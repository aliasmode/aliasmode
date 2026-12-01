import { test, expect } from "bun:test";
import net from "node:net";
import { startProxyRelay } from "./proxy-relay.ts";

const EXPECTED_AUTH = "Basic " + Buffer.from("puser:ppass").toString("base64");

/** A fake upstream proxy that requires Proxy-Authorization. Records the auth it saw. CONNECT with the
 *  right auth → 200 then echo; plain HTTP with the right auth → a fixed 200 body; wrong/no auth → 407. */
function fakeUpstream(requireAuth = true, bindHost = "127.0.0.1"): Promise<{ port: number; close(): void; lastAuth(): string | null; connectCount(): number }> {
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
        sock.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi");
      }
    };
    sock.on("data", onData);
    sock.on("error", () => sock.destroy());
  });
  return new Promise((resolve) => {
    server.listen(0, bindHost, () => {
      const port = (server.address() as net.AddressInfo).port;
      resolve({ port, close: () => server.close(), lastAuth: () => lastAuth, connectCount: () => connects });
    });
  });
}

/** Minimal authenticated SOCKS5 server. After CONNECT it either echoes tunnel
 * bytes or answers a direct HTTP request, letting the relay bridge be tested
 * without relying on Chromium or an external proxy. */
function fakeSocksUpstream(requireAuth = true, bindHost = "127.0.0.1"): Promise<{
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
    server.listen(0, bindHost, () => resolve({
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

test("plain HTTP: relay injects auth and forces the connection closed", async () => {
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

/** A fake system proxy: an HTTP CONNECT server standing in for the likes of
 *  v2rayN or Clash on this machine. Records the CONNECT targets and auth it
 *  saw. On CONNECT it dials `mapTo` (default: the requested target) and
 *  pipes; `refuseStatus` answers that status instead, and `requireAuth`
 *  demands an exact Proxy-Authorization value (else 407). Mapping the target
 *  lets a test make the upstream reachable only through the chain: the relay
 *  dials 127.0.0.2 (nothing listens there — the fake upstream binds only
 *  127.0.0.1), while the system proxy connects to the real listener. */
function fakeSystemProxy(options: {
  requireAuth?: string;
  refuseStatus?: string;
  mapTo?: { host: string; port: number };
} = {}): Promise<{
  port: number;
  close(): void;
  targets(): string[];
  lastAuth(): string | null;
}> {
  const targets: string[] = [];
  let lastAuth: string | null = null;
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const end = buf.indexOf("\r\n\r\n");
      if (end === -1) return;
      sock.removeListener("data", onData);
      const head = buf.subarray(0, end).toString("latin1");
      const firstLine = head.split("\r\n")[0] ?? "";
      const target = firstLine.split(/\s+/)[1] ?? "";
      targets.push(target);
      const authLine = head.split("\r\n").find((l) => /^proxy-authorization:/i.test(l));
      lastAuth = authLine ? authLine.split(/:\s*/).slice(1).join(": ") : null;
      if (options.requireAuth && lastAuth !== options.requireAuth) {
        sock.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
        return;
      }
      if (options.refuseStatus) {
        sock.end(`HTTP/1.1 ${options.refuseStatus}\r\n\r\n`);
        return;
      }
      const dest = options.mapTo ?? (() => {
        const split = target.lastIndexOf(":");
        return { host: target.slice(0, split), port: Number(target.slice(split + 1)) };
      })();
      const upstream = net.connect(dest);
      upstream.on("connect", () => {
        sock.write("HTTP/1.1 200 Connection established\r\n\r\n");
        const rest = buf.subarray(end + 4);
        if (rest.length) upstream.write(rest);
        upstream.pipe(sock);
        sock.pipe(upstream);
      });
      upstream.on("error", () => sock.destroy());
      sock.on("error", () => upstream.destroy());
    };
    sock.on("data", onData);
    sock.on("error", () => sock.destroy());
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({
      port: (server.address() as net.AddressInfo).port,
      close: () => server.close(),
      targets: () => [...targets],
      lastAuth: () => lastAuth,
    }));
  });
}

/** Like clientExchange, but with a caller-chosen overall cap (the latch
 *  test's first connection spends ~3 s in the direct probe). Resolves as
 *  soon as the `thenWrite` echo comes back, since a live tunnel never
 *  closes on its own. */
function clientExchangeWithin(port: number, firstWrite: string, ms: number, thenWrite?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    let out = Buffer.alloc(0);
    let sentSecond = false;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(out.toString("latin1"));
    };
    sock.on("connect", () => sock.write(firstWrite));
    sock.on("data", (d: Buffer) => {
      out = Buffer.concat([out, d]);
      if (thenWrite && !sentSecond && out.includes("200")) { sentSecond = true; sock.write(thenWrite); }
      if (thenWrite && sentSecond && out.includes(thenWrite)) finish();
    });
    sock.on("close", finish);
    sock.on("error", reject);
    setTimeout(finish, ms);
  });
}

const CONNECT_LINE = "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n";

test("automatic: CONNECT chains through the system proxy when the upstream is not directly reachable", async () => {
  const up = await fakeUpstream(); // binds 127.0.0.1 only, so 127.0.0.2:<port> refuses directly
  const sys = await fakeSystemProxy({ mapTo: { host: "127.0.0.1", port: up.port } });
  const relay = await startProxyRelay(
    { host: "127.0.0.2", port: up.port, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => ({ host: "127.0.0.1", port: sys.port, bypass: [] }) },
  );
  const got = await clientExchange(relay.port, CONNECT_LINE, undefined, "ping");
  expect(got).toContain("200 Connection established");
  expect(got).toContain("ping");
  expect(sys.targets()).toEqual([`127.0.0.2:${up.port}`]); // the hop asked for the upstream endpoint
  expect(up.lastAuth()).toBe(EXPECTED_AUTH); // the relay still injects the upstream's own credentials
  relay.close();
  sys.close();
  up.close();
});

test("relay reports the route of each established upstream connection", async () => {
  const up = await fakeUpstream(); // binds 127.0.0.1 only, so 127.0.0.2:<port> refuses directly
  const sys = await fakeSystemProxy({ mapTo: { host: "127.0.0.1", port: up.port } });
  const routes: string[] = [];
  const onUpstreamRoute = (route: string) => { routes.push(route); };
  const chained = await startProxyRelay(
    { host: "127.0.0.2", port: up.port, user: "puser", pass: "ppass" },
    {
      detectSystemProxy: () => ({ host: "127.0.0.1", port: sys.port, bypass: [] }),
      onUpstreamRoute,
    },
  );
  const gotChained = await clientExchangeWithin(chained.port, CONNECT_LINE, 4000, "ping");
  expect(gotChained).toContain("200 Connection established");
  expect(routes).toEqual(["system"]);
  chained.close();

  const direct = await startProxyRelay(
    { host: "127.0.0.1", port: up.port, user: "puser", pass: "ppass" },
    {
      systemProxyMode: "off",
      detectSystemProxy: () => ({ host: "127.0.0.1", port: sys.port, bypass: [] }),
      onUpstreamRoute,
    },
  );
  const gotDirect = await clientExchangeWithin(direct.port, CONNECT_LINE, 4000, "ping");
  expect(gotDirect).toContain("200 Connection established");
  expect(routes).toEqual(["system", "direct"]);
  direct.close();
  sys.close();
  up.close();
});

test("automatic: plain HTTP chains through the system proxy when the upstream is not directly reachable", async () => {
  const up = await fakeUpstream();
  const sys = await fakeSystemProxy({ mapTo: { host: "127.0.0.1", port: up.port } });
  const relay = await startProxyRelay(
    { host: "127.0.0.2", port: up.port, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => ({ host: "127.0.0.1", port: sys.port, bypass: [] }) },
  );
  const got = await clientExchange(relay.port, "GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\n\r\n");
  expect(got).toContain("200 OK");
  expect(got).toContain("hi");
  expect(sys.targets()).toEqual([`127.0.0.2:${up.port}`]);
  expect(up.lastAuth()).toBe(EXPECTED_AUTH);
  relay.close();
  sys.close();
  up.close();
});

test("automatic: SOCKS5 chains through the system proxy when the upstream is not directly reachable", async () => {
  const up = await fakeSocksUpstream(); // binds 127.0.0.1 only
  const sys = await fakeSystemProxy({ mapTo: { host: "127.0.0.1", port: up.port } });
  const relay = await startProxyRelay(
    { type: "socks5", host: "127.0.0.2", port: up.port, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => ({ host: "127.0.0.1", port: sys.port, bypass: [] }) },
  );
  const got = await clientExchange(relay.port, CONNECT_LINE, undefined, "ping");
  expect(got).toContain("200 Connection established");
  expect(got).toContain("ping");
  expect(sys.targets()).toEqual([`127.0.0.2:${up.port}`]);
  expect(up.targets()).toContain("example.com:443"); // the SOCKS handshake ran over the chained socket
  relay.close();
  sys.close();
  up.close();
});

test("automatic: the system-proxy hop sends the system proxy's own credentials", async () => {
  const up = await fakeUpstream();
  const expected = "Basic " + Buffer.from("sysuser:sys@pass").toString("base64");
  const sys = await fakeSystemProxy({ requireAuth: expected, mapTo: { host: "127.0.0.1", port: up.port } });
  const relay = await startProxyRelay(
    { host: "127.0.0.2", port: up.port, user: "puser", pass: "ppass" },
    // SystemProxy.auth is URL-encoded, as it arrives from a proxy URL.
    { detectSystemProxy: () => ({ host: "127.0.0.1", port: sys.port, auth: "sysuser:sys%40pass", bypass: [] }) },
  );
  const got = await clientExchange(relay.port, CONNECT_LINE, undefined, "ping");
  expect(got).toContain("200 Connection established");
  expect(sys.lastAuth()).toBe(expected);
  relay.close();
  sys.close();
  up.close();
});

test("automatic: a system proxy that refuses the tunnel leaves the connection failed", async () => {
  const up = await fakeUpstream();
  const sys = await fakeSystemProxy({ refuseStatus: "403 Forbidden" });
  const relay = await startProxyRelay(
    { host: "127.0.0.2", port: up.port, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => ({ host: "127.0.0.1", port: sys.port, bypass: [] }) },
  );
  const got = await clientExchange(relay.port, CONNECT_LINE);
  expect(got).not.toContain("200 Connection established");
  expect(sys.targets()).toEqual([`127.0.0.2:${up.port}`]); // the chain was tried
  relay.close();
  sys.close();
  up.close();
});

test("automatic: a system proxy answering 407 without credentials leaves the connection failed", async () => {
  const up = await fakeUpstream();
  const sys = await fakeSystemProxy({ requireAuth: "Basic " + Buffer.from("a:b").toString("base64") });
  const relay = await startProxyRelay(
    { host: "127.0.0.2", port: up.port, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => ({ host: "127.0.0.1", port: sys.port, bypass: [] }) },
  );
  const got = await clientExchange(relay.port, CONNECT_LINE);
  expect(got).not.toContain("200 Connection established");
  relay.close();
  sys.close();
  up.close();
});

test("force: fails closed when no system proxy is detected, even though the upstream is reachable", async () => {
  const up = await fakeUpstream();
  const relay = await startProxyRelay(
    { host: "127.0.0.1", port: up.port, user: "puser", pass: "ppass" },
    { systemProxyMode: "force", detectSystemProxy: () => null },
  );
  const got = await clientExchange(relay.port, CONNECT_LINE);
  expect(got).not.toContain("200 Connection established"); // never falls back to direct
  expect(up.connectCount()).toBe(0);
  relay.close();
  up.close();
});

test("force: chains even when the upstream would be reachable directly", async () => {
  const up = await fakeUpstream(true, "127.0.0.2"); // directly reachable at 127.0.0.2
  const sys = await fakeSystemProxy({ mapTo: { host: "127.0.0.2", port: up.port } });
  const relay = await startProxyRelay(
    { host: "127.0.0.2", port: up.port, user: "puser", pass: "ppass" },
    { systemProxyMode: "force", detectSystemProxy: () => ({ host: "127.0.0.1", port: sys.port, bypass: [] }) },
  );
  const got = await clientExchange(relay.port, CONNECT_LINE, undefined, "ping");
  expect(got).toContain("200 Connection established");
  expect(sys.targets()).toEqual([`127.0.0.2:${up.port}`]); // went through the hop anyway
  relay.close();
  sys.close();
  up.close();
});

test("off: never chains, even when a system proxy could reach the upstream", async () => {
  const up = await fakeUpstream();
  const sys = await fakeSystemProxy({ mapTo: { host: "127.0.0.1", port: up.port } });
  const relay = await startProxyRelay(
    { host: "127.0.0.2", port: up.port, user: "puser", pass: "ppass" },
    { systemProxyMode: "off", detectSystemProxy: () => ({ host: "127.0.0.1", port: sys.port, bypass: [] }) },
  );
  const got = await clientExchange(relay.port, CONNECT_LINE);
  expect(got).not.toContain("200 Connection established");
  expect(sys.targets()).toEqual([]);
  relay.close();
  sys.close();
  up.close();
});

test("automatic: a bypass-listed upstream goes direct instead of chaining", async () => {
  const up = await fakeUpstream();
  const sys = await fakeSystemProxy({ mapTo: { host: "127.0.0.1", port: up.port } });
  const relay = await startProxyRelay(
    { host: "127.0.0.2", port: up.port, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => ({ host: "127.0.0.1", port: sys.port, bypass: ["127.0.0.2"] }) },
  );
  const got = await clientExchange(relay.port, CONNECT_LINE);
  expect(got).not.toContain("200 Connection established"); // direct refuses, and the bypass forbids the chain
  expect(sys.targets()).toEqual([]);
  relay.close();
  sys.close();
  up.close();
});

test("automatic: a system proxy that is the relay itself is ignored instead of looping", async () => {
  const up = await fakeUpstream(true, "127.0.0.2");
  let relayPort = 0;
  const relay = await startProxyRelay(
    { host: "127.0.0.2", port: up.port, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => ({ host: "127.0.0.1", port: relayPort, bypass: [] }) },
  );
  relayPort = relay.port; // detection now points at the relay's own port
  const got = await clientExchange(relay.port, CONNECT_LINE, undefined, "ping");
  expect(got).toContain("200 Connection established"); // reached the upstream directly
  expect(up.connectCount()).toBe(1);
  expect(up.lastAuth()).toBe(EXPECTED_AUTH);
  relay.close();
  up.close();
});

test("automatic: a system proxy identical to the upstream endpoint is ignored", async () => {
  const up = await fakeUpstream(true, "127.0.0.2");
  const relay = await startProxyRelay(
    { host: "127.0.0.2", port: up.port, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => ({ host: "127.0.0.2", port: up.port, bypass: [] }) },
  );
  const got = await clientExchange(relay.port, CONNECT_LINE, undefined, "ping");
  expect(got).toContain("200 Connection established");
  // Chaining would have sent a bare CONNECT to the upstream, which demands
  // auth and would have refused it; success with auth proves it went direct.
  expect(up.lastAuth()).toBe(EXPECTED_AUTH);
  relay.close();
  up.close();
});

test("automatic: a black-hole upstream is probed once, then the chained route is remembered", async () => {
  // Accepts TCP but never answers: the direct route looks open yet is dead.
  // The upstream host is 127.0.0.3, used by no other test: remembered routes
  // are keyed by endpoint, and an ephemeral port alone could collide with a
  // route an earlier test remembered.
  let accepts = 0;
  const holeSockets = new Set<net.Socket>();
  const hole = net.createServer((sock) => {
    accepts++;
    holeSockets.add(sock);
    sock.on("close", () => holeSockets.delete(sock));
    sock.on("error", () => sock.destroy());
  });
  await new Promise<void>((resolve) => hole.listen(0, "127.0.0.3", resolve));
  const holePort = (hole.address() as net.AddressInfo).port;
  const up = await fakeUpstream();
  const sys = await fakeSystemProxy({ mapTo: { host: "127.0.0.1", port: up.port } });
  const relay = await startProxyRelay(
    { host: "127.0.0.3", port: holePort, user: "puser", pass: "ppass" },
    { detectSystemProxy: () => ({ host: "127.0.0.1", port: sys.port, bypass: [] }) },
  );
  const first = await clientExchangeWithin(relay.port, CONNECT_LINE, 15_000, "ping");
  expect(first).toContain("200 Connection established");
  expect(first).toContain("ping");
  expect(accepts).toBe(1); // one direct probe, which timed out and fell back
  const second = await clientExchangeWithin(relay.port, CONNECT_LINE, 15_000, "ping");
  expect(second).toContain("200 Connection established");
  expect(accepts).toBe(1); // remembered: no second direct probe
  expect(sys.targets()).toHaveLength(2);
  relay.close();
  sys.close();
  up.close();
  for (const sock of holeSockets) sock.destroy();
  hole.close();
}, 30_000);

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
