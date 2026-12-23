import { CloudApiError } from "./cloud-client.ts";
import { syncFirefoxTimezone } from "./firefox-config.ts";
import { lookupExitLocation } from "./geoip.ts";
import { localeAfterProxyExit } from "./profile-locale.ts";
import { buildProxyPreview, checkProfileProxies, replacementState, selectProxyProfiles, ProxyToolsError, type PlannedProxyReplacement, type ProxyInventoryProfile } from "./proxy-bulk.ts";
import { normalizeProxySpec, proxyHostPort, proxyIdentityKey } from "./proxy.ts";
import { parsePoolInput, poolId, noteProfileProxy, poolKey, proxyId, savedProxyViews, usablePoolProxies } from "./proxy-pool.ts";
import { runProxyReplacements } from "./proxy-replacements.ts";
import type { Launcher } from "./launcher.ts";
import type { ProfileStore } from "./store.ts";
import type { UiRuntimeOptions } from "./ui.ts";
import type { ProxyPreview, ProxyPreviewInput, ProxyProgressEvent, ProxyScope } from "./proxy-tools-types.ts";
import type { ProxySpec } from "./types.ts";

type Preview = { id: string; owner: string; scope: ProxyScope; rows: PlannedProxyReplacement[]; unusedProxies: number };
const states = new WeakMap<ProfileStore, { preview?: Preview; applying: boolean }>();

function response(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function previewView(preview: Preview): ProxyPreview {
  return { ok: true, previewId: preview.id, rows: preview.rows.map((r) => r.view), unusedProxies: preview.unusedProxies };
}

function safeError(error: unknown): string {
  if (error instanceof ProxyToolsError) return error.message;
  if (error instanceof CloudApiError && error.status === 404) return "Cloud bulk proxy tools are not available on this server yet";
  return "Proxy operation failed. Refresh and try again.";
}

export async function handleProxyToolsRequest(
  req: Request, store: ProfileStore, launcher: Launcher, options: UiRuntimeOptions,
): Promise<Response> {
  const state = states.get(store) ?? { applying: false };
  states.set(store, state);
  const cloud = options.cloudBrowser ? options.cloudConnection?.client : undefined;
  const transition = cloud ? await options.cloudAuth?.acquireTransition() : undefined;
  let streaming = false;
  try {
    const status = cloud ? await cloud.status() : undefined;
    const owner = status ? JSON.stringify([status.account.id, status.workspace.id]) : "local";
    const accountCurrent = () => (!transition || options.cloudAuth!.isTransitionCurrent(transition)) &&
      (!status || options.cloudConnection?.accountId() === status.account.id);
    const current = () => !req.signal.aborted && accountCurrent();
    const assertCurrent = () => { if (!current()) throw new ProxyToolsError("Operation cancelled or account changed", 409); };
    assertCurrent();
    if (state.preview?.owner !== owner) state.preview = undefined;
    const body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ProxyToolsError("Invalid request");
    const action = new URL(req.url).pathname.split("/").pop();
    const inventory = async (): Promise<ProxyInventoryProfile[]> => {
      assertCurrent();
      if (cloud) {
        const result = await cloud.listProfileProxies(req.signal);
        await Promise.all(result.profiles.map((p) => launcher.cacheCleanupSettled(p.id)));
        assertCurrent();
        return result.profiles.map((p) => ({
          id: p.id, name: p.name, group: p.group, version: p.version, permission: p.permission,
          proxy: normalizeProxySpec(p.proxy), proxyError: p.proxyError,
          running: p.activeOpens.length > 0 || launcher.profileDeletionBlocked(p.id),
        }));
      }
      const profiles = store.listProfiles();
      await Promise.all(profiles.map((p) => launcher.cacheCleanupSettled(p.id)));
      return profiles.map((p) => ({
        id: p.id, name: p.name, group: p.group, proxy: p.proxy, proxyError: p.proxyError,
        permission: "edit", running: launcher.profileDeletionBlocked(p.id),
      }));
    };
    const getPreview = (): Preview => {
      const preview = state.preview;
      if (!preview || preview.owner !== owner || preview.id !== body.previewId) throw new ProxyToolsError("Preview expired. Preview the replacements again.", 409);
      return preview;
    };
    if (state.applying && action !== "check" && action !== "list") throw new ProxyToolsError("Replacement is still running", 409);
    /** The proxies that profiles use now. A saved proxy among them is no longer a spare one. */
    const used = (profiles: ProxyInventoryProfile[]) => {
      const assigned = new Map(profiles.flatMap((p) => p.proxy && !p.proxyError ? [[p.id, proxyId(p.proxy)] as const] : []));
      const inUse = new Set(assigned.values());
      const taken = store.listPoolProxies().filter((entry) => inUse.has(entry.id)).map((entry) => entry.id);
      if (taken.length) store.removePoolProxies(taken);
      // Cloud profiles are not on this computer: the kept results reach them through this list.
      if (cloud) store.setProxyCheckProfiles(new Map(profiles.map((p) => [p.id, assigned.get(p.id)])));
      return inUse;
    };
    /** Drops the change-IP link of a proxy that is gone. A saved proxy and the proxy of a profile, also one in Trash, keep theirs. */
    const dropGoneLinks = async (profiles: ProxyInventoryProfile[]) => {
      const kept = new Set([
        ...profiles.flatMap((p) => p.proxy && !p.proxyError ? [proxyId(p.proxy)] : []),
        ...store.listStoredProxies(!!cloud).map(proxyId),
        ...store.listPoolProxies().map((entry) => entry.id),
      ]);
      let gone = store.listProxyLinkIds(status?.account.id ?? "").filter((id) => !kept.has(id));
      if (gone.length && cloud) {
        const trashed = (await cloud.listProfiles()).profiles.filter((p) => p.trashedAt !== null);
        assertCurrent();
        const last = store.listProxyCheckProfiles();
        const restorable = new Set(trashed.map((p) => last.get(p.id)));
        gone = gone.filter((id) => !restorable.has(id));
      }
      for (const id of gone) store.setProxyLink(id, "");
    };
    if (action === "pool-add") {
      if (typeof body.input !== "string" || !body.input.trim()) throw new ProxyToolsError("Paste or upload proxies");
      const parsed = parsePoolInput(body.input);
      const inUse = used(await inventory());
      assertCurrent();
      const added = store.addPoolProxies(parsed.proxies.filter((entry) => !inUse.has(entry.id)));
      return response({ ok: true, added: added.length, skipped: parsed.proxies.length - added.length, invalid: parsed.invalid, keys: added.map(poolKey) });
    }
    if (action === "pool-remove") {
      if (!Array.isArray(body.keys) || body.keys.some((key: unknown) => typeof key !== "string")) throw new ProxyToolsError("Select saved proxies to delete");
      const ids: string[] = body.keys.map(poolId);
      const removed = store.removePoolProxies(ids);
      // The proxies are deleted also when the profiles cannot be read now: the next list drops the links.
      if (ids.some((id) => store.getProxyLink(id))) await inventory().then(dropGoneLinks).catch(() => {});
      return response({ ok: true, removed });
    }
    if (action === "pool-list") {
      used(await inventory());
      return response({ ok: true, proxies: savedProxyViews(store) });
    }
    if (action === "pool-take") {
      // One saved proxy for the New profile form, which shows every proxy field. The proxy stays saved until a profile has it.
      const entry = typeof body.key === "string" ? store.listPoolProxies().find((item) => item.id === poolId(body.key)) : undefined;
      if (!entry) throw new ProxyToolsError("This saved proxy is gone. Pick another one.", 404);
      return response({ ok: true, proxy: entry.proxy });
    }
    if (action === "preview") {
      const profiles = await inventory();
      used(profiles);
      const free = body.pool === true ? usablePoolProxies(store.listPoolProxies(), store.listProxyChecks()).map((entry) => entry.proxy) : [];
      const built = buildProxyPreview(profiles, body as ProxyPreviewInput, free);
      assertCurrent();
      state.preview = { id: crypto.randomUUID(), owner, scope: structuredClone(body.scope), ...built };
      return response(previewView(state.preview));
    }
    if (action === "retry-preview") {
      const previous = getPreview();
      if (!Array.isArray(body.ids) || body.ids.some((id: unknown) => typeof id !== "string")) throw new ProxyToolsError("Select failed profiles to retry");
      const ids = new Set<string>(body.ids);
      const fresh = new Map(selectProxyProfiles(await inventory(), previous.scope).map((p) => [p.id, p]));
      const rows = previous.rows.filter((row) => row.view.profileId && ids.has(row.view.profileId) && ["skipped", "failed"].includes(row.view.status)).map((row) => {
        const profile = fresh.get(row.view.profileId!);
        if (!row.next || row.view.code === "duplicate_target") return { ...row, view: { ...row.view } };
        return { ...row, originalKey: proxyIdentityKey(profile?.proxy ?? null), expectedVersion: profile?.version,
          view: { ...row.view, name: profile?.name ?? row.view.name, group: profile?.group ?? row.view.group,
            previousProxy: profile?.proxy ? `${profile.proxy.type}://${proxyHostPort(profile.proxy)}` : null,
            code: undefined, ...replacementState(profile, row.next) } };
      });
      assertCurrent();
      state.preview = { ...previous, id: crypto.randomUUID(), rows };
      return response(previewView(state.preview));
    }
    if (action !== "check" && action !== "list" && action !== "apply") throw new ProxyToolsError("Unknown proxy operation", 404);
    const preview = action === "apply" ? getPreview() : undefined;
    if (body.ids !== undefined && (!Array.isArray(body.ids) || body.ids.some((id: unknown) => typeof id !== "string"))) throw new ProxyToolsError("Invalid profile selection");
    if (body.pool !== undefined && body.pool !== true && (!Array.isArray(body.pool) || body.pool.some((key: unknown) => typeof key !== "string"))) throw new ProxyToolsError("Invalid saved proxy selection");
    if (body.olderThanMs !== undefined && !(Number.isFinite(body.olderThanMs) && body.olderThanMs >= 0)) throw new ProxyToolsError("Invalid check age");
    if (preview) state.applying = true;
    let clientGone = false;
    const cancelled = () => clientGone || !current();
    streaming = true;
    return new Response(new ReadableStream<Uint8Array>({
      async start(controller) {
        const encoder = new TextEncoder();
        const send = (event: ProxyProgressEvent) => {
          if (clientGone || !current()) return;
          try { controller.enqueue(encoder.encode(JSON.stringify(event) + "\n")); } catch { clientGone = true; }
        };
        try {
          send({ type: "progress", phase: "loading", completed: 0, total: 1 });
          const profiles = await inventory();
          send({ type: "progress", phase: "loading", completed: 1, total: 1 });
          if (action !== "apply") {
            // A list or a check changes no profile, so it does not hold the account's turn while it runs.
            transition?.release();
            const inUse = used(profiles);
            const saved = store.listProxyChecks();
            const pool = store.listPoolProxies();
            if (action === "list") {
              store.keepProxyChecks(new Set([...inUse, ...pool.map((entry) => entry.id)]));
              await dropGoneLinks(profiles);
              // The proxy list: the same rows as a check, with the kept results and no network use.
              await checkProfileProxies(selectProxyProfiles(profiles, body.scope), send, cancelled, {
                listOnly: true, extra: pool.map((entry) => ({ key: poolKey(entry.id), proxy: entry.proxy })), known: (proxy) => saved.get(proxyId(proxy)),
              });
            } else {
              const keys = body.pool === true ? null : new Set<string>(body.pool ?? []);
              const recent = body.olderThanMs === undefined ? null : Date.now() - body.olderThanMs;
              await checkProfileProxies(selectProxyProfiles(profiles, body.scope), send, cancelled, {
                ...(options.proxyCheck ? { check: options.proxyCheck, direct: async () => null } : {}),
                extra: body.pool === undefined ? [] : pool.filter((entry) => !keys || keys.has(poolKey(entry.id))).map((entry) => ({ key: poolKey(entry.id), proxy: entry.proxy })),
                // A background check leaves a proxy alone when its last result is recent enough.
                ...(recent === null ? {} : { known: (proxy: ProxySpec) => { const last = saved.get(proxyId(proxy)); return last && last.checkedAt > recent ? last : undefined; } }),
                onResult(proxy, row, result) {
                  if (row.status !== "working" && row.status !== "failed" && row.status !== "unstable") return;
                  store.saveProxyCheck(proxyId(proxy), { status: row.status, reason: row.reason, ip: row.ip, country: row.country, checkedAt: row.checkedAt });
                  store.noteProxyExit(proxyId(proxy), { country: row.country, ip: row.ip, rotating: result.rotating, successes: result.successes });
                },
              });
            }
          } else if (preview) {
            const selectedIds = body.ids ? new Set<string>(body.ids) : null;
            for (const row of preview.rows) {
              if (row.view.status !== "ready" && (!selectedIds || selectedIds.has(row.view.profileId!))) send({ type: "replacement", row: row.view });
            }
            const rows = preview.rows.filter((r) => r.view.status === "ready" && r.next && (!selectedIds || selectedIds.has(r.view.profileId!)));
            const byId = new Map(selectProxyProfiles(profiles, preview.scope).map((p) => [p.id, p]));
            let completed = 0;
            send({ type: "progress", phase: "applying", completed, total: rows.length });
            // Match the existing Cloud export batch size; this is not a profile limit.
            for (let offset = 0; offset < rows.length && !cancelled(); offset += 16) {
              const batch = rows.slice(offset, offset + 16);
              const ready: PlannedProxyReplacement[] = [];
              for (const row of batch) {
                const profile = byId.get(row.view.profileId!);
                const status = replacementState(profile, row.next!);
                if (!profile || profile.group !== row.view.group || profile.permission !== "edit") {
                  Object.assign(row.view, { status: "skipped", code: "no_editable_match" });
                } else if (profile.version !== row.expectedVersion || proxyIdentityKey(profile.proxy) !== row.originalKey) {
                  Object.assign(row.view, { status: "skipped", code: "version_conflict" });
                } else if (status.status !== "ready") Object.assign(row.view, { code: undefined, ...status });
                else ready.push(row);
              }
              if (cloud && ready.length && !cancelled()) {
                try {
                  const result = await runProxyReplacements({
                    replaceProfileProxies(request) { assertCurrent(); return cloud.replaceProfileProxies(request); },
                  }, { dryRun: false, replacements: ready.map((row) => ({ profileId: row.view.profileId!, expectedVersion: row.expectedVersion!, proxy: row.next! })) });
                  for (const item of result.results) {
                    const row = ready[item.index]!;
                    Object.assign(row.view, { status: item.status, code: item.code });
                    if (item.status === "updated") noteProfileProxy(store, { id: row.view.profileId!, proxy: row.next! });
                  }
                } catch {
                  for (const row of ready) Object.assign(row.view, { status: "failed", code: "update_unconfirmed" });
                }
              } else if (!cloud) {
                for (const row of ready) {
                  if (cancelled()) break;
                  const id = row.view.profileId!;
                  try {
                    let profile = store.getProfile(id);
                    if (!profile || proxyIdentityKey(profile.proxy) !== row.originalKey || profile.group !== row.view.group) {
                      Object.assign(row.view, { status: "skipped", code: "version_conflict" }); continue;
                    }
                    await launcher.cacheCleanupSettled(id);
                    if (launcher.profileDeletionBlocked(id)) { Object.assign(row.view, { status: "skipped", code: "profile_open" }); continue; }
                    const exit = await lookupExitLocation(row.next!, options.timezoneFetch).catch(() => null);
                    assertCurrent();
                    profile = store.getProfile(id);
                    if (!profile || proxyIdentityKey(profile.proxy) !== row.originalKey || profile.group !== row.view.group) {
                      Object.assign(row.view, { status: "skipped", code: "version_conflict" }); continue;
                    }
                    if (launcher.profileDeletionBlocked(id)) { Object.assign(row.view, { status: "skipped", code: "profile_open" }); continue; }
                    profile.proxy = row.next!; delete profile.proxyError;
                    // A failed lookup keeps the saved timezone and language.
                    if (exit) { profile.locale = localeAfterProxyExit(profile, exit); profile.timezone = exit.timezone; syncFirefoxTimezone(profile); }
                    store.upsertProfile(profile);
                    Object.assign(row.view, { status: "updated", code: undefined });
                  } catch { Object.assign(row.view, { status: "failed", code: "update_failed" }); }
                }
              }
              for (const row of batch) {
                if (row.view.status === "ready") continue;
                send({ type: "replacement", row: row.view });
                send({ type: "progress", phase: "applying", completed: ++completed, total: rows.length });
              }
            }
          }
          if (!cancelled()) send({ type: "done" });
        } catch (error) { send({ type: "error", error: safeError(error) }); }
        finally {
          if (preview) state.applying = false;
          if (!accountCurrent()) state.preview = undefined;
          transition?.release();
          try { controller.close(); } catch {}
        }
      },
      cancel() { clientGone = true; },
    }), { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
  } catch (error) {
    return response({ ok: false, error: safeError(error) }, error instanceof ProxyToolsError ? error.status : error instanceof SyntaxError ? 400 : error instanceof CloudApiError ? error.status : 500);
  } finally { if (!streaming) transition?.release(); }
}
