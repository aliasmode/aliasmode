import { parse } from "csv-parse/sync";
import { checkProxy, type ProxyCheckOptions, type ProxyCheckResult } from "./proxy-check.ts";
import { fetchDirectEgress, type EgressInfo } from "./egress.ts";
import { normalizeProxySpec, parseProxySpec, proxyHostPort, proxyIdentityKey } from "./proxy.ts";
import { parseProxyReplacementCsv } from "./proxy-replacements.ts";
import { proxyId } from "./proxy-pool.ts";
import type { ProxySpec } from "./types.ts";
import type { ProxyCheckView, ProxyPreviewInput, ProxyProgressEvent, ProxyReplacementView, ProxyScope, SavedProxyCheck } from "./proxy-tools-types.ts";

export interface ProxyInventoryProfile {
  id: string;
  name: string;
  group: string;
  proxy: ProxySpec | null;
  proxyError?: string;
  version?: number;
  permission: "view" | "edit";
  running: boolean;
}

export interface PlannedProxyReplacement {
  view: ProxyReplacementView;
  next?: ProxySpec;
  originalKey: string;
  expectedVersion?: number;
}

export class ProxyToolsError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function selectProxyProfiles(profiles: ProxyInventoryProfile[], scope: ProxyScope): ProxyInventoryProfile[] {
  if (!scope || typeof scope !== "object" ||
      (scope.all !== undefined && typeof scope.all !== "boolean") ||
      (scope.groups !== undefined && (!Array.isArray(scope.groups) || scope.groups.some((x) => typeof x !== "string"))) ||
      (scope.ids !== undefined && (!Array.isArray(scope.ids) || scope.ids.some((x) => typeof x !== "string")))) {
    throw new ProxyToolsError("Invalid folder selection");
  }
  const groups = new Set(scope.groups ?? []), ids = scope.ids ? new Set(scope.ids) : null;
  return profiles.filter((p) => (scope.all || groups.has(p.group)) && (!ids || ids.has(p.id)));
}

export function replacementState(profile: ProxyInventoryProfile | undefined, next: ProxySpec): Pick<ProxyReplacementView, "status" | "code"> {
  if (!profile || profile.permission !== "edit") return { status: "skipped", code: "no_editable_match" };
  if (profile.running) return { status: "skipped", code: "profile_open" };
  if (!profile.proxyError && proxyIdentityKey(profile.proxy) === proxyIdentityKey(next)) return { status: "unchanged" };
  return { status: "ready" };
}

/** `saved`: the saved proxies that no profile uses, best first. They take the place of a pasted list when the input asks for them. */
export function buildProxyPreview(profiles: ProxyInventoryProfile[], input: ProxyPreviewInput, saved: ProxySpec[] = []): { rows: PlannedProxyReplacement[]; unusedProxies: number } {
  if (!input || typeof input.input !== "string" || (input.pool !== undefined && typeof input.pool !== "boolean")) throw new ProxyToolsError("Paste or upload replacement proxies");
  const fromSaved = input.pool === true && input.mode === "list";
  if (fromSaved ? !saved.length : !input.input.trim()) throw new ProxyToolsError(fromSaved ? "No saved proxy is free. Add proxies first." : "Paste or upload replacement proxies");
  const selected = selectProxyProfiles(profiles, input.scope).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const byId = new Map(selected.map((p) => [p.id, p]));
  const rows: PlannedProxyReplacement[] = [];
  let unusedProxies = 0;
  const add = (profile: ProxyInventoryProfile | undefined, next?: ProxySpec, code?: string) => {
    rows.push({
      view: {
        index: rows.length,
        ...(profile ? { profileId: profile.id, name: profile.name, group: profile.group } : {}),
        previousProxy: profile?.proxy ? `${profile.proxy.type}://${proxyHostPort(profile.proxy)}` : null,
        proxy: next ? `${next.type}://${proxyHostPort(next)}` : null,
        ...(code ? { status: "skipped" as const, code } : next ? replacementState(profile, next) : { status: "skipped" as const, code: "no_replacement" }),
      },
      next,
      originalKey: proxyIdentityKey(profile?.proxy ?? null),
      expectedVersion: profile?.version,
    });
  };
  try {
    if (input.mode === "profileId") {
      for (const row of parseProxyReplacementCsv(input.input)) {
        const profile = row.profileId ? byId.get(row.profileId) : undefined;
        const next = normalizeProxySpec(row.proxy);
        add(profile, next ?? undefined, row.profileId ? undefined : "invalid_row");
      }
    } else if (input.mode === "oldProxy") {
      const records: string[][] = parse(input.input, { bom: true, skip_empty_lines: true });
      if (records.length < 2 || records[0]?.join(",") !== "oldProxy,newProxy") throw new Error("headers");
      const byProxy = new Map<string, ProxyInventoryProfile[]>();
      for (const profile of selected) {
        const key = proxyIdentityKey(profile.proxy);
        const group = byProxy.get(key) ?? [];
        group.push(profile); byProxy.set(key, group);
      }
      for (const values of records.slice(1)) {
        if (values.length !== 2) throw new Error("columns");
        const old = parseProxySpec("http", values[0]), next = parseProxySpec("http", values[1]);
        if (!old || !next) throw new Error("empty");
        const matches = byProxy.get(proxyIdentityKey(old)) ?? [];
        if (!matches.length) add(undefined, next, "no_editable_match");
        else for (const profile of matches) add(profile, next);
      }
    } else if (input.mode === "list") {
      const proxies = fromSaved ? saved : input.input.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
        const proxy = parseProxySpec("http", line);
        if (!proxy) throw new Error("empty");
        return proxy;
      });
      const perProxy = input.profilesPerProxy ?? 1;
      if (!Number.isInteger(perProxy) || perProxy < 1) throw new Error("profilesPerProxy");
      if (input.keepSharing !== undefined && typeof input.keepSharing !== "boolean") throw new Error("keepSharing");
      if (input.keepSharing) {
        // One new proxy per current proxy: profiles that share a proxy now share its replacement.
        const shared = new Map<string, ProxyInventoryProfile[]>();
        for (const profile of selected) {
          const key = profile.proxy && !profile.proxyError ? proxyIdentityKey(profile.proxy) : JSON.stringify(["profile", profile.id]);
          shared.set(key, [...(shared.get(key) ?? []), profile]);
        }
        [...shared.values()].forEach((group, index) => { for (const profile of group) add(profile, proxies[index]); });
        unusedProxies = Math.max(0, proxies.length - shared.size);
      } else {
        selected.forEach((profile, index) => add(profile, proxies[Math.floor(index / perProxy)]));
        unusedProxies = Math.max(0, proxies.length - Math.ceil(selected.length / perProxy));
      }
    } else throw new Error("mode");
  } catch {
    throw new ProxyToolsError("Invalid proxy input. Check the selected format and proxy settings.");
  }
  const targets = new Map<string, number>();
  for (const row of rows) if (row.view.profileId) targets.set(row.view.profileId, (targets.get(row.view.profileId) ?? 0) + 1);
  for (const row of rows) if (row.view.profileId && targets.get(row.view.profileId)! > 1) {
    row.view.status = "skipped"; row.view.code = "duplicate_target";
  }
  return { rows, unusedProxies };
}

export async function checkProfileProxies(
  profiles: ProxyInventoryProfile[],
  send: (event: ProxyProgressEvent) => void,
  cancelled: () => boolean,
  deps: {
    direct?: () => Promise<EgressInfo | null>;
    check?: (proxy: ProxySpec, options: ProxyCheckOptions) => Promise<ProxyCheckResult>;
    /** Send the same rows with no check run: the proxy list. */
    listOnly?: boolean;
    /** Saved proxies that no profile uses: each is a row of its own, under its own key. */
    extra?: ReadonlyArray<{ key: string; proxy: ProxySpec }>;
    /** A result that needs no new check: the kept one for the list, a recent one for a background check. */
    known?: (proxy: ProxySpec) => SavedProxyCheck | undefined;
    /** Called with each new result. */
    onResult?: (proxy: ProxySpec, row: ProxyCheckView, result: ProxyCheckResult) => void;
  } = {},
): Promise<void> {
  const unique = new Map<string, { proxy: ProxySpec; row: ProxyCheckView; known?: boolean }>();
  const excluded: ProxyCheckView[] = [];
  for (const profile of profiles) {
    const ref = { id: profile.id, name: profile.name, group: profile.group };
    const base = { key: crypto.randomUUID(), proxy: profile.proxy ? `${profile.proxy.type}://${proxyHostPort(profile.proxy)}` : null, profiles: [ref], checkedAt: Date.now() };
    if (profile.proxyError || !profile.proxy) {
      excluded.push({ ...base, status: profile.proxyError ? "invalid" : "missing" });
      continue;
    }
    const key = proxyIdentityKey(profile.proxy);
    const group = unique.get(key);
    if (group) group.row.profiles.push(ref);
    else unique.set(key, { proxy: profile.proxy, row: { ...base, proxyId: proxyId(profile.proxy), status: profile.proxy.type === "https" ? "unsupported" : deps.listOnly ? "unchecked" : "unavailable" } });
  }
  const shared = profiles.length - excluded.length - unique.size;
  for (const extra of deps.extra ?? []) {
    const key = proxyIdentityKey(extra.proxy);
    // A profile that uses the same proxy already has the row.
    if (unique.has(key)) continue;
    unique.set(key, { proxy: extra.proxy, row: {
      key: extra.key, proxyId: proxyId(extra.proxy), proxy: `${extra.proxy.type}://${proxyHostPort(extra.proxy)}`, profiles: [], pool: true, checkedAt: Date.now(),
      status: extra.proxy.type === "https" ? "unsupported" : deps.listOnly ? "unchecked" : "unavailable",
    } });
  }
  send({ type: "summary", selectedProfiles: profiles.length, uniqueProxies: unique.size, duplicatesSkipped: shared });
  for (const row of excluded) send({ type: "check", row });
  const items = [...unique.values()];
  for (const item of items) {
    const known = item.row.status === "unsupported" ? undefined : deps.known?.(item.proxy);
    if (!known) continue;
    item.row = { ...item.row, status: known.status, reason: known.reason, ip: known.ip, country: known.country, checkedAt: known.checkedAt };
    item.known = true;
  }
  if (deps.listOnly) {
    for (const item of items) send({ type: "check", row: item.row });
    return;
  }
  const direct = items.some((item) => item.row.status !== "unsupported" && !item.known) && !cancelled()
    ? await (deps.direct ?? (() => fetchDirectEgress()))().catch(() => null) : null;
  let index = 0, completed = 0;
  send({ type: "progress", phase: "checking", completed, total: items.length });
  const worker = async () => {
    while (!cancelled() && index < items.length) {
      const item = items[index++]!;
      if (item.row.status !== "unsupported" && !item.known) {
        try {
          const result = await (deps.check ?? checkProxy)(item.proxy, { direct });
          item.row = { ...item.row, status: result.status, reason: result.reason, ip: result.ip, country: result.country, checkedAt: Date.now() };
          deps.onResult?.(item.proxy, item.row, result);
        } catch { item.row = { ...item.row, status: "unavailable", reason: "check_unavailable", checkedAt: Date.now() }; }
      }
      send({ type: "check", row: item.row });
      send({ type: "progress", phase: "checking", completed: ++completed, total: items.length });
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
}
