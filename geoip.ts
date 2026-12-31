/** Best-effort import- and launch-time timezone enrichment and shared SOCKS5 tunneling. */

import { connect as netConnect, type Socket } from "node:net";
import { startProxyRelay, type ProxyRelay } from "./proxy-relay.ts";
import type { ProxySpec } from "./types.ts";
import { canonicalTimezone, localeForCountry, localeForTimezone } from "./profile-locale.ts";
import { canonicalIp } from "./ip.ts";
import { noteServerDate } from "./clock.ts";
import { deterministicSeed, seedFraction } from "./fingerprint.ts";
import { TIMEZONE_CITIES } from "./timezone-cities.ts";

export type FetchLike = (url: string, init: RequestInit) => Promise<{ headers?: Headers; json(): Promise<any> }>;

function readExactly(socket: Socket, length: number, timeoutMs?: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;
    const cleanup = () => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("end", onClose);
      socket.off("close", onClose);
      socket.pause();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    // A proxy that rejects the handshake by simply closing the connection (no
    // SOCKS error reply, no socket error) would otherwise leave this read
    // pending until the full timeout. Fail fast on end/close instead.
    const onClose = () => {
      cleanup();
      reject(new Error("SOCKS5 proxy closed the connection before the expected response"));
    };
    const onData = (raw: Buffer | Uint8Array) => {
      const chunk = Buffer.from(raw);
      const needed = length - received;
      if (chunk.length <= needed) {
        chunks.push(chunk);
        received += chunk.length;
      } else {
        chunks.push(chunk.subarray(0, needed));
        received += needed;
        socket.pause();
        socket.unshift(chunk.subarray(needed));
      }
      if (received === length) {
        cleanup();
        resolve(Buffer.concat(chunks, length));
      }
    };
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
      cleanup();
      reject(new Error("SOCKS5 proxy response timed out"));
    }, timeoutMs);
    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("end", onClose);
    socket.on("close", onClose);
    socket.resume();
  });
}

/** Open an RFC 1928/1929 TCP tunnel, keeping DNS resolution at the proxy. `timeoutMs` is for the
 *  proxy and its login; the host itself may take as long as the caller keeps the socket open. */
export async function openSocks5Tunnel(
  proxy: ProxySpec,
  host: string,
  port: number,
  timeoutMs: number,
  /** Gives an already connected socket to the proxy (the relay's route through proxy software). */
  dial?: () => Promise<Socket>,
): Promise<Socket> {
  const socket = dial ? await dial() : netConnect({ host: proxy.host, port: Number(proxy.port) });
  socket.setNoDelay(true);
  try {
    if (!dial) await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("SOCKS5 proxy connection timed out")), timeoutMs);
      socket.once("connect", () => { clearTimeout(timer); resolve(); });
      socket.once("error", (error) => { clearTimeout(timer); reject(error); });
    });

    const wantsAuth = !!proxy.user;
    // Credentials are an identity boundary: never advertise NO AUTH alongside
    // username/password, because a proxy selecting it would silently downgrade
    // an authenticated (often geo-targeted) session.
    socket.write(Buffer.from(wantsAuth ? [5, 1, 2] : [5, 1, 0]));
    const greeting = await readExactly(socket, 2, timeoutMs);
    if (greeting[0] !== 5 || greeting[1] === 0xff) throw new Error("SOCKS5 proxy rejected all authentication methods");
    if (wantsAuth) {
      if (greeting[1] !== 2) {
        throw new Error(`SOCKS5 proxy refused required username/password authentication (selected ${greeting[1]})`);
      }
      const user = Buffer.from(proxy.user, "utf8");
      const pass = Buffer.from(proxy.pass, "utf8");
      if (!user.length || user.length > 255 || pass.length > 255) throw new Error("invalid SOCKS5 username/password length");
      socket.write(Buffer.concat([Buffer.from([1, user.length]), user, Buffer.from([pass.length]), pass]));
      const auth = await readExactly(socket, 2, timeoutMs);
      if (auth[0] !== 1 || auth[1] !== 0) throw new Error("SOCKS5 proxy authentication failed");
    } else if (greeting[1] !== 0) {
      throw new Error(`SOCKS5 proxy selected unsupported authentication method ${greeting[1]}`);
    }

    const domain = Buffer.from(host, "ascii");
    if (!domain.length || domain.length > 255) throw new Error("invalid SOCKS5 destination hostname");
    socket.write(Buffer.concat([
      Buffer.from([5, 1, 0, 3, domain.length]),
      domain,
      Buffer.from([(port >> 8) & 0xff, port & 0xff]),
    ]));
    const reply = await readExactly(socket, 4);
    if (reply[0] !== 5 || reply[1] !== 0) throw new Error(`SOCKS5 CONNECT failed with status ${reply[1]}`);
    const addressLength = reply[3] === 1 ? 4 : reply[3] === 4 ? 16 : reply[3] === 3
      ? (await readExactly(socket, 1))[0]!
      : -1;
    if (addressLength < 0) throw new Error(`SOCKS5 CONNECT returned unknown address type ${reply[3]}`);
    await readExactly(socket, addressLength + 2);
    return socket;
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

/**
 * Where the exit IP is. `latitude`/`longitude` come with the answer when the service has them;
 * `cityLevel` is false when they are only the country's (no city, a 1000 km radius or more, or a
 * known country default such as MaxMind's 37.751,-97.822 for the US).
 */
export type ExitLocation = {
  timezone: string; country?: string; ip?: string; latitude?: number; longitude?: number; cityLevel?: boolean;
};

/** Location and address of the connection's exit IP, using the profile proxy when present. */
export async function lookupExitLocation(
  proxy: ProxySpec | null,
  fetchFn: FetchLike = (url, init) => fetch(url, init),
): Promise<ExitLocation | null> {
  let relay: ProxyRelay | undefined;
  try {
    if (proxy) {
      relay = await startProxyRelay({
        type: proxy.type === "socks5" ? "socks5" : "http",
        host: proxy.host,
        port: Number(proxy.port),
        user: proxy.user,
        pass: proxy.pass,
      });
    }
    const init = {
      ...(relay ? { proxy: `http://127.0.0.1:${relay.port}` } : {}),
      signal: AbortSignal.timeout(10_000),
    } as RequestInit;
    const ask = async (url: string, signal: AbortSignal, read: (row: Record<string, unknown>) => ExitLocation | null) => {
      try {
        const startedAt = Date.now();
        const response = await fetchFn(url, { ...init, signal });
        const answeredAt = Date.now();
        const raw: unknown = await response.json();
        noteServerDate(response.headers?.get("date"), startedAt, answeredAt);
        return raw && typeof raw === "object" && !Array.isArray(raw) ? read(raw as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    };
    const optionalString = (value: unknown): string | undefined => typeof value === "string" ? value : undefined;
    const parseIpInfo = (row: Record<string, unknown>): ExitLocation | null => {
      const timezone = validTimezone(row.timezone);
      if (!timezone) return null;
      const [lat, lon] = typeof row.loc === "string" ? row.loc.split(",") : [];
      return withCoords(withIp({ timezone, country: optionalString(row.country) }, row.ip), lat, lon, row.city);
    };
    // IP check sites mostly locate an address with MaxMind's data, and ip-api.com, the app's first
    // source, names another zone for some addresses. GeoJS answers from MaxMind's free GeoLite2
    // City data, keyless over HTTPS, so both are asked at once and GeoJS's zone wins when it has
    // one. Its shorter timeout leaves a launch's 5 s wait for ip-api.com's answer if GeoJS hangs.
    const maxMind = ask("https://get.geojs.io/v1/ip/geo.json", AbortSignal.timeout(4_000), (row) => {
      const timezone = validTimezone(row.timezone);
      return timezone
        ? withCoords(withIp({ timezone, country: optionalString(row.country_code) }, row.ip), row.latitude, row.longitude, row.city, row.accuracy)
        : null;
    });
    const ipApi = ask("http://ip-api.com/json/?fields=status,timezone,countryCode,query,lat,lon,city", init.signal!, (row) => {
      const timezone = row.status === "success" ? validTimezone(row.timezone) : null;
      return timezone
        ? withCoords(withIp({ timezone, country: optionalString(row.countryCode) }, row.query), row.lat, row.lon, row.city)
        : null;
    });
    // GeoLite2 knows some addresses only to their country and then names the zone of the country's
    // centre (America/Chicago for every such US address, also one in California). That answer
    // gives way to ip-api.com or ipinfo.io (the same HTTPS service Check proxy uses), and is used
    // only when no service has a city-level answer.
    const first = await maxMind;
    if (first && first.cityLevel !== false) return first;
    // Give the already-running ip-api.com call a short window to finish before starting ipinfo.io,
    // without letting a blackholed plain-HTTP port 80 stall the HTTPS fallback.
    const grace = Promise.withResolvers<{ done: false }>();
    const graceTimer = setTimeout(() => grace.resolve({ done: false }), 1_000);
    const quickIpApi = await Promise.race([
      ipApi.then((value) => ({ done: true as const, value })),
      grace.promise,
    ]);
    clearTimeout(graceTimer);
    if (quickIpApi.done && quickIpApi.value && quickIpApi.value.cityLevel !== false) return quickIpApi.value;
    const ipInfoV4 = ask("https://ipinfo.io/json", AbortSignal.timeout(10_000), parseIpInfo);
    const cityAnswer = quickIpApi.done
      ? await firstCityLevel([ipInfoV4])
      : await firstCityLevel([ipApi, ipInfoV4]);
    if (cityAnswer) return cityAnswer;
    // ip-api.com and ipinfo.io are IPv4-only; an IPv6-only exit falls through to v6.ipinfo.io.
    const ipInfoV6 = await ask("https://v6.ipinfo.io/json", AbortSignal.timeout(10_000), parseIpInfo);
    if (ipInfoV6 && ipInfoV6.cityLevel !== false) return ipInfoV6;
    return ipInfoV6 ?? await ipInfoV4 ?? await ipApi ?? first;
  } catch {
    return null;
  } finally {
    relay?.close();
  }
}

/** Validate and canonicalize an IANA timezone from a geoip response. */
function validTimezone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: trimmed }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** Resolve with the first city-level answer, or null once every promise settles without one. */
function firstCityLevel(promises: readonly Promise<ExitLocation | null>[]): Promise<ExitLocation | null> {
  const { promise, resolve } = Promise.withResolvers<ExitLocation | null>();
  let remaining = promises.length;
  let settled = false;
  if (remaining === 0) {
    resolve(null);
    return promise;
  }
  for (const item of promises) {
    void item.then((value) => {
      if (!settled && value && value.cityLevel !== false) {
        settled = true;
        resolve(value);
        return;
      }
      if (--remaining === 0 && !settled) {
        settled = true;
        resolve(null);
      }
    });
  }
  return promise;
}

function withIp<T extends object>(location: T, raw: unknown): T & { ip?: string } {
  const ip = typeof raw === "string" ? canonicalIp(raw) : null;
  return ip ? { ...location, ip } : location;
}

/** Coordinates the services give when they know only the country, never a place a person is. */
const COUNTRY_DEFAULTS = [[37.751, -97.822]];

function withCoords(location: ExitLocation, rawLat: unknown, rawLon: unknown, city: unknown, radiusKm?: unknown): ExitLocation {
  const countryRadius = Number(radiusKm) >= 1000;
  const latitude = rawLat === "" || rawLat === null ? NaN : Number(rawLat);
  const longitude = rawLon === "" || rawLon === null ? NaN : Number(rawLon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    return countryRadius ? { ...location, cityLevel: false } : location;
  }
  const cityLevel = typeof city === "string" && !!city.trim() && !countryRadius
    && !COUNTRY_DEFAULTS.some(([lat, lon]) => lat === latitude && lon === longitude);
  return { ...location, latitude, longitude, cityLevel };
}

export type ProfileGeolocation = { latitude: number; longitude: number; accuracy: number };

const EARTH_RADIUS_M = 6_371_008.8;

/**
 * The location a profile shows pages: 1-5 km from its exit's city, in a direction and at a distance
 * fixed by the profile seed, with an accuracy of 20-150 m from the same seed. An exit known only to
 * its country, or one in another timezone than the profile shows, uses the main city of the
 * profile's timezone, so the location agrees with the timezone and is never a country's centre.
 * Null when neither is known.
 */
export function profileGeolocation(exit: ExitLocation | null, timezone: string, seed: number): ProfileGeolocation | null {
  if (!exit) return null;
  const zone = canonicalTimezone(timezone);
  const exitZone = canonicalTimezone(exit.timezone);
  const exitCity = exit.cityLevel && exitZone === zone && exit.latitude !== undefined && exit.longitude !== undefined
    ? [exit.latitude, exit.longitude] as const
    : undefined;
  const base = exitCity ?? TIMEZONE_CITIES[zone];
  if (!base) return null;
  const fraction = (key: string) => seedFraction(deterministicSeed(`${seed}:geolocation:${key}`));
  const distance = (1_000 + fraction("distance") * 4_000) / EARTH_RADIUS_M;
  const bearing = fraction("bearing") * 2 * Math.PI;
  const lat1 = base[0] * Math.PI / 180;
  const lon1 = base[1] * Math.PI / 180;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(distance) + Math.cos(lat1) * Math.sin(distance) * Math.cos(bearing));
  const lon2 = lon1 + Math.atan2(Math.sin(bearing) * Math.sin(distance) * Math.cos(lat1), Math.cos(distance) - Math.sin(lat1) * Math.sin(lat2));
  const longitude = ((lon2 * 180 / Math.PI + 540) % 360) - 180;
  return { latitude: lat2 * 180 / Math.PI, longitude, accuracy: 20 + Math.floor(fraction("accuracy") * 131) };
}

// Profiles that share a proxy often open together, and ip-api.com answers 45 requests a minute
// per address, so one answer serves each proxy for a minute. A failed lookup is kept for the same
// minute: a lookup service that hangs would otherwise add its full wait to every open.
const EXIT_REUSE_MS = 60_000;
const exits = new Map<string, { at: number; location: Promise<ExitLocation | null> }>();

/** The next launch looks every proxy up again: one of them has a new exit. */
export function forgetProxyExits(): void {
  exits.clear();
}

/**
 * Where a proxy's traffic leaves from (timezone, country and address), looked up through the
 * proxy and never directly. Waits at most `waitMs`; an answer that comes later still serves the
 * next launch. A changed proxy (type, host, port or login) gets its own lookup.
 */
export async function lookupProxyExitLocation(
  proxy: ProxySpec,
  opts: { fetchFn?: FetchLike; waitMs?: number; now?: () => number } = {},
): Promise<ExitLocation | null> {
  const now = opts.now ?? Date.now;
  const key = JSON.stringify([proxy.type, proxy.host, String(proxy.port), proxy.user ?? "", proxy.pass ?? ""]);
  let entry = exits.get(key);
  if (!entry || now() - entry.at >= EXIT_REUSE_MS) {
    for (const [old, value] of exits) if (now() - value.at >= EXIT_REUSE_MS) exits.delete(old);
    const created = { at: now(), location: lookupExitLocation(proxy, opts.fetchFn) };
    exits.set(key, created);
    entry = created;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      entry.location,
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), opts.waitMs ?? 5_000); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupExitTimezone(proxy: ProxySpec | null, fetchFn?: FetchLike): Promise<string | null> {
  return (await lookupExitLocation(proxy, fetchFn))?.timezone ?? null;
}

/**
 * Resolve and attach `timezone` to each profile from its proxy's exit IP, so
 * gateway/rotating proxies get the timezone they actually exit in. Mutates and
 * returns the same array. Profiles without a proxy (or unresolved) keep
 * whatever timezone they already had. A gateway's location is not its exit.
 */
export async function attachTimezones<T extends { proxy: ProxySpec | null; timezone: string; locale?: string }>(
  profiles: T[],
  fetchFn: FetchLike = (url, init) => fetch(url, init),
  refreshLocale = false,
): Promise<{ profiles: T[]; resolved: number }> {
  const withProxy = profiles.filter((p) => p.proxy?.host);
  if (withProxy.length === 0) return { profiles, resolved: 0 };
  let resolved = 0;
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(16, withProxy.length) }, async () => {
    while (next < withProxy.length) {
      const p = withProxy[next++]!;
      const location = await lookupExitLocation(p.proxy!, fetchFn);
      if (location) {
        p.timezone = location.timezone;
        if (refreshLocale || !p.locale) p.locale = localeForCountry(location.country) ?? localeForTimezone(location.timezone);
        resolved++;
      }
    }
  }));
  return { profiles, resolved };
}
