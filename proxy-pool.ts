/** Saved proxies that no profile uses, and the kept results of proxy checks. Both stay on this computer. */

import { createHash } from "node:crypto";
import { parseProxySpec, proxyHostPort, proxyIdentityKey } from "./proxy.ts";
import type { ProfileStore } from "./store.ts";
import type { ProxySpec } from "./types.ts";
import type { ProxyHealth, SavedProxyCheck, SavedProxyView } from "./proxy-tools-types.ts";

/** A stable name for one proxy that shows neither its address nor its login. */
export function proxyId(proxy: ProxySpec): string {
  return createHash("sha256").update(proxyIdentityKey(proxy)).digest("hex").slice(0, 32);
}

export const poolKey = (id: string) => `pool:${id}`;
export const poolId = (key: string) => key.startsWith("pool:") ? key.slice(5) : key;

/** One proxy per line. Lines that are not a proxy are counted, not saved. */
export function parsePoolInput(input: string): { proxies: Array<{ id: string; proxy: ProxySpec }>; invalid: number } {
  const proxies = new Map<string, ProxySpec>();
  let invalid = 0;
  for (const line of input.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let proxy: ProxySpec | null = null;
    try { proxy = parseProxySpec("http", line); } catch { /* counted below */ }
    if (proxy) proxies.set(proxyId(proxy), proxy);
    else invalid += 1;
  }
  return { proxies: [...proxies].map(([id, proxy]) => ({ id, proxy })), invalid };
}

type PoolEntry = { id: string; proxy: ProxySpec };
const RANK: Record<string, number> = { working: 0, unstable: 2, failed: 3 };

/** Saved proxies in the order they are handed out: proxies that work first, then the ones not checked yet. Dead proxies are never handed out. */
export function usablePoolProxies<T extends PoolEntry>(pool: readonly T[], saved: ReadonlyMap<string, SavedProxyCheck>): T[] {
  const rank = (entry: T) => RANK[saved.get(entry.id)?.status ?? ""] ?? 1;
  return pool.filter((entry) => rank(entry) < 3).map((entry, index) => ({ entry, index }))
    .sort((a, b) => rank(a.entry) - rank(b.entry) || a.index - b.index).map((item) => item.entry);
}

export function savedProxyViews(store: ProfileStore): SavedProxyView[] {
  const saved = store.listProxyChecks();
  return usablePoolProxies(store.listPoolProxies(), saved).map((entry) => {
    const check = saved.get(entry.id);
    return {
      key: poolKey(entry.id), proxy: `${entry.proxy.type}://${proxyHostPort(entry.proxy)}`,
      status: check?.status ?? (entry.proxy.type === "https" ? "unsupported" : "unchecked"),
      ...(check?.country ? { country: check.country } : {}),
    };
  });
}

/** Records which proxy a Cloud profile has now. */
export function noteProfileProxy(store: Pick<ProfileStore, "setProxyCheckProfile">, profile: { id: string; proxy: ProxySpec | null; proxyError?: string }): void {
  store.setProxyCheckProfile(profile.id, profile.proxy && !profile.proxyError ? proxyId(profile.proxy) : undefined);
}

/** The profiles whose proxy failed its last check, from saved results only: no network use. */
export function proxyHealth(store: ProfileStore, cloud: boolean): ProxyHealth {
  const saved = store.listProxyChecks();
  const profiles: ProxyHealth["profiles"] = {};
  const marks: ProxyHealth["marks"] = {};
  for (const [id, moved] of store.listProxyCountryChanges()) marks[id] = { moved };
  for (const id of store.listProxyLinkIds()) marks[id] = { ...marks[id], changeIp: true };
  const marked: ProxyHealth["marked"] = {};
  const note = (profileId: string, id: string | undefined) => {
    if (id && marks[id]) marked[profileId] = id;
    const check = id ? saved.get(id) : undefined;
    if (!id || !check || check.status === "working") return;
    profiles[profileId] = { status: check.status, ...(check.reason ? { reason: check.reason } : {}), proxy: id.slice(0, 12), checkedAt: check.checkedAt };
  };
  // Cloud: the proxies as Cloud listed them last. Local: the profiles on this computer, which are always current.
  if (cloud) for (const [profileId, id] of store.listProxyCheckProfiles()) note(profileId, id);
  else for (const [profileId, profile] of store.listRosterFields()) note(profileId, profile.proxy && !profile.proxyError ? proxyId(profile.proxy) : undefined);
  return { ok: true, profiles, saved: store.countPoolProxies(), marks, marked };
}
