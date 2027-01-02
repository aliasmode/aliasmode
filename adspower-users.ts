/**
 * AdsPower-compatible PROFILE MANAGEMENT facade (`/api/v1/group/list`,
 * `/api/v1/group/create`, `/api/v1/user/{list,create,delete,update}`).
 *
 * server.ts covers AdsPower's browser-control routes (the only ones automation
 * needs). This module covers the lifecycle routes a full AdsPower REST client
 * uses — e.g. the Python profile-create-login tool — so that tool migrates to
 * aliasmode by repointing its base URL alone, no client rewrite.
 *
 * Served in BOTH modes. Standalone: against the local store. Remote (HUB_URL set):
 * create/list/delete/group route through the hub coordinator — the same central
 * roster the dashboard and automation use — so a hub-connected box stays the single
 * source of truth (creating against the local launch cache would silently diverge).
 *
 * Shapes are dictated by what the Python client (adspower_api.py) parses:
 *   group/list  -> data.list[].{group_id, group_name}
 *   user/list   -> data.list[].{user_id, name, created_time, last_open_time, serial_number}
 *   user/create -> data.id
 *   user/delete -> code === 0
 *   user/update -> code === 0 (name, credentials and user_proxy_config are each optional)
 */

import type { Launcher } from "./launcher.ts";
import { withOwnMachine } from "./machine.ts";
import type { ProfileStore } from "./store.ts";
import type { RemoteCoordinator } from "./remote.ts";
import type { Profile, ProxySpec } from "./types.ts";
import { buildNewProfile, type NewProfileInput } from "./create.ts";
import { waitForHostGpu } from "./host-gpu.ts";
import { attachTimezones, lookupExitLocation, type ExitLocation } from "./geoip.ts";
import { editedProfileHardware } from "./fingerprint.ts";
import { parseStrictCores, parseStrictPlatformOs, parseStrictResolution, parseStrictTimezone } from "./parse.ts";
import { localeAfterProxyExit, normalizeProfileLocale } from "./profile-locale.ts";
import { normalizeProxySpec, proxyIdentityKey } from "./proxy.ts";
import { syncFirefoxTimezone } from "./firefox-config.ts";
import { isValidProfileName } from "./profile-validation.ts";

/** Best-effort geoip fetch, injectable for tests; defaults to real ip-api.com. */
type GeoipFetch = (url: string, init: RequestInit) => Promise<{ json(): Promise<any> }>;

function ok(data?: unknown) {
  return Response.json({ code: 0, msg: "success", data: data ?? {} });
}
function fail(msg: string) {
  return Response.json({ code: -1, msg, data: {} });
}

/**
 * AdsPower's default/un-grouped bucket is id "0"; aliasmode stores ungrouped
 * profiles with an empty label. Map both "0" and "" to "" on the way in/out so
 * create→list round-trips and group filtering stay symmetric.
 */
/** Authoritative roster, with optional Cloud folder and profile creation operations. */
export interface ProfileRoster {
  listProfiles(): Promise<Array<{ id: string; name: string; group: string }>>;
  listGroups?(): Promise<string[]>;
  createGroup?(name: string): Promise<void>;
  createProfile?(profile: Profile): Promise<{ id: string }>;
  updateProfile?(id: string, edits: ProfileEdits): Promise<void>;
}

/** Fields `user/update` may change: the browser name, saved account credentials and the proxy. */
export type ProfileEdits = Partial<Pick<Profile, "name" | "username" | "password" | "email" | "emailPassword" | "twofa" | "proxy">>;

function normalizeGroup(g: unknown): string {
  const s = String(g ?? "").trim();
  return s === "0" ? "" : s;
}

function intParam(raw: string | null, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

interface ParsedFingerprintConfig {
  screen?: string;
  platformOs?: string;
  locale?: string;
  timezone?: string;
  cores?: number;
  blockMedia?: boolean;
}

/** Validate and normalize AdsPower `fingerprint_config` fields. */
function parseFingerprintConfig(raw: unknown): ParsedFingerprintConfig {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("fingerprint_config must be an object");
  }
  const fp = raw as Record<string, unknown>;
  const out: ParsedFingerprintConfig = {};

  if (fp.screen_resolution !== undefined && fp.screen_resolution !== null && fp.screen_resolution !== "") {
    if (typeof fp.screen_resolution !== "string") {
      throw new Error("fingerprint_config.screen_resolution must be a string");
    }
    // AdsPower screen_resolution is "1920_1080"; also accept "1920x1080" / "1920*1080".
    const { width, height } = parseStrictResolution(fp.screen_resolution.replace(/_/g, "x"));
    out.screen = `${width}x${height}`;
  }

  const langRaw = fp.language !== undefined ? fp.language : fp.locale;
  if (langRaw !== undefined && langRaw !== null) {
    if (Array.isArray(langRaw)) {
      if (langRaw.some((item) => typeof item !== "string")) {
        throw new Error("fingerprint_config.language must be a language tag or array of language tags");
      }
      const first = (langRaw as string[]).map((item) => item.trim()).find((item) => item.length > 0);
      if (first && first.toLowerCase() !== "auto") {
        const locale = normalizeProfileLocale(first);
        if (locale) out.locale = locale;
      }
    } else if (typeof langRaw === "string") {
      const trimmed = langRaw.trim();
      if (trimmed && trimmed.toLowerCase() !== "auto") {
        const locale = normalizeProfileLocale(trimmed);
        if (locale) out.locale = locale;
      }
    } else {
      throw new Error("fingerprint_config.language must be a language tag or array of language tags");
    }
  }

  if (fp.timezone !== undefined && fp.timezone !== null && fp.timezone !== "") {
    if (typeof fp.timezone !== "string") throw new Error("invalid timezone");
    const trimmed = fp.timezone.trim();
    if (trimmed && trimmed.toLowerCase() !== "auto") {
      out.timezone = parseStrictTimezone(trimmed);
    }
  }

  const coresRaw = fp.hardware_concurrency !== undefined ? fp.hardware_concurrency : fp.cores;
  if (coresRaw !== undefined && coresRaw !== null && coresRaw !== "") {
    if (typeof coresRaw !== "number" && typeof coresRaw !== "string") {
      throw new Error("invalid CPU cores: expected a whole number from 1 to 256");
    }
    out.cores = parseStrictCores(coresRaw);
  }

  const osRaw = fp.platform_os !== undefined ? fp.platform_os : fp.os;
  if (osRaw !== undefined && osRaw !== null && osRaw !== "") {
    out.platformOs = parseStrictPlatformOs(osRaw);
  }

  const blockMediaRaw = fp.block_media !== undefined ? fp.block_media : fp.blockMedia;
  if (blockMediaRaw !== undefined) {
    if (typeof blockMediaRaw !== "boolean") {
      throw new Error("fingerprint_config.block_media must be a boolean");
    }
    out.blockMedia = blockMediaRaw;
  }

  return out;
}

function applyCreationFingerprint(profile: Profile, fp: ParsedFingerprintConfig): void {
  if (fp.locale) {
    profile.locale = fp.locale;
    profile.localeManual = true;
  }
  if (fp.timezone) {
    profile.timezone = fp.timezone;
    profile.timezoneManual = true;
    syncFirefoxTimezone(profile);
  }
  if (fp.cores !== undefined) {
    const hardware = editedProfileHardware(profile, fp.cores);
    if (hardware) profile.hardware = hardware;
  }
  if (fp.blockMedia === true) {
    profile.blockMedia = true;
  }
}

/** AdsPower account/proxy/fingerprint fields → aliasmode NewProfileInput + parsed fingerprint overrides. */
function parseCreateBody(body: any): { input: NewProfileInput; fingerprint: ParsedFingerprintConfig } {
  const px = body?.user_proxy_config;
  const hasProxy = px && px.proxy_host && String(px.proxy_host).trim();
  const fingerprint = parseFingerprintConfig(body?.fingerprint_config);
  const input: NewProfileInput = {
    name: typeof body?.name === "string" ? body.name : "",
    group: normalizeGroup(body?.group_id),
    platform: typeof body?.domain_name === "string" ? body.domain_name : "",
    username: typeof body?.username === "string" ? body.username : "",
    password: typeof body?.password === "string" ? body.password : "",
    email: typeof body?.email === "string" ? body.email : "",
    emailPassword: typeof body?.email_password === "string"
      ? body.email_password
      : (typeof body?.emailPassword === "string" ? body.emailPassword : ""),
    twofa: typeof body?.fakey === "string"
      ? body.fakey
      : (typeof body?.twofa === "string" ? body.twofa : ""),
    proxy: hasProxy
      ? {
          type: String(px.proxy_type || "http"),
          host: String(px.proxy_host).trim(),
          port: String(px.proxy_port ?? ""),
          user: String(px.proxy_user ?? ""),
          pass: String(px.proxy_password ?? ""),
        }
      : null,
    screen: fingerprint.screen ?? "",
    ...(fingerprint.platformOs ? { platformOs: fingerprint.platformOs } : {}),
    ...(fingerprint.timezone ? { timezone: fingerprint.timezone } : {}),
    ...(fingerprint.locale ? { locale: fingerprint.locale } : {}),
    ...(fingerprint.cores !== undefined ? { cores: String(fingerprint.cores) } : {}),
    ...(fingerprint.blockMedia ? { blockMedia: true } : {}),
    // AliasMode fields. This API's contract is a CDP WebSocket, so a request that names no
    // engine gets Chromium on every computer.
    engine: body?.engine || "chromium",
    ...(body?.chromium_runtime ? { chromiumRuntime: body.chromium_runtime } : {}),
  };
  return { input, fingerprint };
}

function hasCredentialUpdate(body: any): boolean {
  return ["username", "password", "email", "email_password", "emailPassword", "fakey", "twofa"]
    .some((field) => typeof body?.[field] === "string");
}

/** AdsPower `user_proxy_config` on update. `proxy_soft: "no_proxy"` removes the proxy. */
function proxyFromUpdateConfig(px: any): ProxySpec | null {
  if (px.proxy_soft === "no_proxy") return null;
  const proxy = normalizeProxySpec({
    type: String(px.proxy_type || "http"),
    host: String(px.proxy_host ?? ""),
    port: String(px.proxy_port ?? ""),
    user: String(px.proxy_user ?? ""),
    pass: String(px.proxy_password ?? ""),
  });
  if (!proxy) throw new Error('user_proxy_config needs proxy_host and proxy_port, or proxy_soft "no_proxy" to remove the proxy');
  return proxy;
}

function editsFromUpdateBody(body: any): ProfileEdits {
  const edits: ProfileEdits = {};
  if (typeof body?.name === "string") edits.name = body.name;
  if (typeof body?.username === "string") edits.username = body.username;
  if (typeof body?.password === "string") edits.password = body.password;
  if (typeof body?.email === "string") edits.email = body.email;
  if (typeof body?.email_password === "string") edits.emailPassword = body.email_password;
  else if (typeof body?.emailPassword === "string") edits.emailPassword = body.emailPassword;
  if (typeof body?.fakey === "string") edits.twofa = body.fakey;
  else if (typeof body?.twofa === "string") edits.twofa = body.twofa;
  if (body?.user_proxy_config && typeof body.user_proxy_config === "object") edits.proxy = proxyFromUpdateConfig(body.user_proxy_config);
  return edits;
}

/** The exit location of a new proxy, as the Edit dialog looks it up. Null when the proxy stays or the user typed a timezone. */
export async function exitLocationForEdit(profile: Profile, edits: ProfileEdits, geoipFetch?: GeoipFetch): Promise<ExitLocation | null> {
  if (!edits.proxy || profile.timezoneManual || proxyIdentityKey(edits.proxy) === proxyIdentityKey(profile.proxy)) return null;
  return lookupExitLocation(edits.proxy, geoipFetch);
}

export function profileWithEdits(profile: Profile, edits: ProfileEdits, timezone: string | null = null): Profile {
  const next = { ...profile, ...edits };
  if ("proxy" in edits) delete next.proxyError;
  if (timezone) {
    next.timezone = timezone;
    syncFirefoxTimezone(next);
  }
  return next;
}

/**
 * Handle an AdsPower profile-management request. Returns null for any path this
 * module doesn't own, so web.ts falls through to the browser-control handler.
 * When `remote` is set, central edits route through the hub coordinator.
 */
export async function handleUserApi(
  req: Request,
  launcher: Launcher,
  store: ProfileStore,
  remote?: RemoteCoordinator | null,
  geoipFetch?: GeoipFetch,
  roster: ProfileRoster | null = remote ?? null,
): Promise<Response | null> {
  const { pathname, searchParams } = new URL(req.url);

  // --- groups: id == name (aliasmode has no group ids) ---
  if (pathname === "/api/v1/group/list" && req.method === "GET") {
    const page = intParam(searchParams.get("page"), 1);
    const pageSize = intParam(searchParams.get("page_size"), 100);
    // Cloud: authoritative folders, including empty ones. Remote: profile labels.
    // Standalone: registry ∪ profile labels.
    const names = roster?.listGroups
      ? (await roster.listGroups()).sort()
      : roster
        ? [...new Set((await roster.listProfiles()).map((p) => normalizeGroup(p.group)).filter((g) => g))].sort()
        : store.listGroups();
    const list = names.slice((page - 1) * pageSize, page * pageSize).map((g) => ({ group_id: g, group_name: g }));
    return ok({ list, page, page_size: pageSize });
  }

  // --- create a folder up front (AdsPower group/create); idempotent, id == name ---
  if (pathname === "/api/v1/group/create" && req.method === "POST") {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return fail("invalid JSON body");
    }
    const name = String(body?.group_name ?? "").trim();
    if (!name) return fail("missing group_name");
    // Remote: the hub has no empty-group registry; the folder materializes when a
    // profile is created/moved into it (id == name, so this is enough for the
    // create flow). Standalone: persist it so empty folders list immediately.
    if (!remote) {
      if (roster?.createGroup) await roster.createGroup(name);
      else store.registerGroup(name);
    }
    return ok({ group_id: name });
  }

  // --- list profiles (optionally by group), AdsPower envelope ---
  if (pathname === "/api/v1/user/list" && req.method === "GET") {
    const page = intParam(searchParams.get("page"), 1);
    const pageSize = intParam(searchParams.get("page_size"), 100);
    // Remote/Cloud: map the roster (no timestamps → 0). Standalone: the local store.
    let rows = roster
      // A roster carries no local measurement, so its rows report no
      // verdict rather than a misleading empty-means-verified one.
      ? (await roster.listProfiles()).map((p, i) => ({ id: p.id, name: p.name, group: p.group, createdAt: 0, lastOpenAt: 0, serial: i + 1, fpVerdict: "", fpCapturedAt: "" }))
      : store.listUserRecords();

    const groupId = searchParams.get("group_id");
    if (groupId != null) {
      const want = normalizeGroup(groupId);
      rows = rows.filter((r) => normalizeGroup(r.group) === want);
    }
    // AdsPower's user_id filter: clients look a single profile up by id and read list[0].
    const userId = searchParams.get("user_id");
    if (userId) rows = rows.filter((r) => r.id === userId);

    // Honor AdsPower's user_sort={"created_time"|"last_open_time":"asc"|"desc"}.
    // (No-op on the remote roster, which carries no timestamps.)
    const sortRaw = searchParams.get("user_sort");
    if (sortRaw) {
      try {
        const s = JSON.parse(sortRaw) as Record<string, string>;
        if (s.created_time) {
          rows.sort((a, b) => (s.created_time === "asc" ? a.createdAt - b.createdAt : b.createdAt - a.createdAt));
        } else if (s.last_open_time) {
          rows.sort((a, b) => (s.last_open_time === "asc" ? a.lastOpenAt - b.lastOpenAt : b.lastOpenAt - a.lastOpenAt));
        }
      } catch {
        /* malformed sort → keep insertion order */
      }
    }

    const list = rows.slice((page - 1) * pageSize, page * pageSize).map((r) => ({
      user_id: r.id,
      name: r.name,
      group_id: normalizeGroup(r.group),
      serial_number: String(r.serial),
      // AdsPower reports Unix SECONDS; our bookkeeping is ms. 0 stays 0 (unknown).
      created_time: r.createdAt ? Math.floor(r.createdAt / 1000) : 0,
      last_open_time: r.lastOpenAt ? Math.floor(r.lastOpenAt / 1000) : 0,
      // Additive: existing AdsPower clients ignore unknown fields. "" means
      // there was no imported attestation to check this profile against.
      fp_verdict: r.fpVerdict,
      fp_captured_at: r.fpCapturedAt,
    }));
    return ok({ list, page, page_size: pageSize });
  }

  // --- create: AdsPower payload -> aliasmode profile (fingerprint from seed) ---
  if (pathname === "/api/v1/user/create" && req.method === "POST") {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return fail("invalid JSON body");
    }
    try {
      const { input, fingerprint } = parseCreateBody(body);
      if (remote && input.chromiumRuntime) throw new Error("AliasMode Chromium is unavailable in legacy Remote mode");
      if (remote) {
        // Hub owns id generation, fingerprint seed, and geoip timezone.
        const { id } = await remote.createProfile(input);
        return ok({ id });
      }
      await waitForHostGpu();
      const profile = withOwnMachine(() => buildNewProfile(input, (id) => !!store.getProfile(id)), store.listProfiles());
      // Match the browser clock to the proxy's geo, exactly as /ui/api create and
      // AdsPower's automatic_timezone do. Best-effort: never fail create on geoip.
      // Explicit timezone/language overrides win over the proxy lookup.
      if (profile.proxy && !(fingerprint.timezone && fingerprint.locale)) {
        await attachTimezones([profile], geoipFetch, true).catch(() => {});
        syncFirefoxTimezone(profile);
      }
      applyCreationFingerprint(profile, fingerprint);
      if (roster?.createProfile) return ok(await roster.createProfile(profile));
      store.upsertProfile(profile);
      return ok({ id: profile.id });
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  }

  // --- delete ---
  if (pathname === "/api/v1/user/delete" && req.method === "POST") {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return fail("invalid JSON body");
    }
    const ids = Array.isArray(body?.user_ids) ? body.user_ids.map(String) : [];
    if (remote) {
      const r = await remote.deleteProfiles(ids); // hub deletes centrally (respects locks)
      return ok({ deleted: r.deleted, locked: r.locked });
    }
    // Standalone: stop, remove the persistent user-data dir, drop the row.
    let deleted = 0;
    const locked: string[] = [];
    for (const id of ids) {
      if (!store.getProfile(id)) continue;
      // stop() also waits for an in-flight start that has not recorded its
      // launch row yet, so deletion cannot race a late browser spawn.
      if ((await launcher.stop(id)) !== true) {
        locked.push(id);
        continue;
      }
      // The cache delete after stop() runs on; let it end before the folder is removed.
      await launcher.cacheCleanupSettled(id);
      // removeUserDataDir refuses any path outside the data root (a crafted or
      // legacy "../" id), so rmSync can't escape; the row is dropped regardless.
      launcher.removeUserDataDir(id);
      store.deleteProfile(id);
      deleted++;
    }
    return ok({ deleted, locked });
  }

  // --- update: browser name, saved account credentials and proxy ---
  if (pathname === "/api/v1/user/update" && req.method === "POST") {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return fail("invalid JSON body");
    }
    const id = typeof body?.user_id === "string" ? body.user_id : "";
    if (!id) return fail("missing user_id");
    if (body.name !== undefined && !isValidProfileName(body.name)) return fail("name must be a non-empty string");
    let edits: ProfileEdits;
    try {
      edits = editsFromUpdateBody(body);
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
    if (!Object.keys(edits).length) return fail("nothing to update: send name, account fields or user_proxy_config");
    if (roster?.updateProfile) {
      try {
        await roster.updateProfile(id, edits);
        return ok({});
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e));
      }
    }
    if (remote) {
      if ("proxy" in edits) return fail("proxy updates are unavailable in legacy Remote mode");
      try {
        if (!hasCredentialUpdate(body)) {
          await remote.renameProfile(id, body.name);
        } else {
          const profile = await remote.getProfile(id);
          await remote.saveProfile(profileWithEdits(profile, edits));
        }
        return ok({});
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e));
      }
    }
    try {
      const profile = store.getProfile(id);
      if (!profile) return fail(`no such profile: ${id}`);
      // An open browser keeps the timezone and language it launched with; its next launch looks the new proxy up.
      let exit = store.getLaunch(id) ? null : await exitLocationForEdit(profile, edits, geoipFetch);
      // Apply to the current copy, so changes saved during the lookup are kept.
      const current = store.getProfile(id);
      if (!current) return fail(`no such profile: ${id}`);
      if (store.getLaunch(id)) exit = null;
      const next = profileWithEdits(current, edits, exit?.timezone ?? null);
      if (exit) next.locale = localeAfterProxyExit(current, exit);
      store.upsertProfile(next);
      return ok({});
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      return fail(`failed to persist profile update: ${message}`);
    }
  }

  return null;
}
