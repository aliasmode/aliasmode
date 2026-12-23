import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "./i18n.tsx";
import { folderScope, folderTree, type FolderInfo } from "../folders.ts";
import { ProxyProviderOffer } from "./proxy-offer.tsx";
import { readPref, writePref } from "./shell-prefs.ts";
import type {
  ProxyCheckView,
  ProxyHealth,
  ProxyMark,
  ProxyPreview,
  ProxyPreviewInput,
  ProxyProgressEvent,
  ProxyReplacementMode,
  ProxyReplacementView,
  ProxyScope,
} from "../proxy-tools-types.ts";

export class ProxyToolsError extends Error {}

const PAGE_SIZE = 50;
const CHECK_STATUSES = ["working", "failed", "unstable", "unavailable", "missing", "invalid", "unsupported", "unchecked"] as const;
function getCheckLabel(t: (key: string) => string, status: ProxyCheckView["status"]): string {
  const labels: Record<ProxyCheckView["status"], string> = {
    working: t("Alive"), failed: t("Dead"), unstable: t("Unstable"), unavailable: t("Unknown"),
    missing: t("No proxy"), invalid: t("Invalid proxy"), unsupported: t("Unsupported"), unchecked: t("Not checked"),
  };
  return labels[status];
}
function getReplacementLabel(t: (key: string) => string, status: ProxyReplacementView["status"]): string {
  const labels: Record<ProxyReplacementView["status"], string> = {
    ready: t("Ready"), updated: t("Updated"), unchanged: t("No change"), missing: t("No match"), skipped: t("Skipped"), failed: t("Failed"),
  };
  return labels[status];
}
function getReasonLabel(t: (key: string) => string, reason: string): string {
  const reasons: Record<string, string> = {
    authentication_failed: t("Authentication failed"), timeout: t("Timed out"), dns_failed: t("DNS lookup failed"),
    unreachable: t("Cannot connect"), connection_failed: t("Connection failed"), intermittent: t("Intermittent connection"),
    proxy_bypassed: t("Connection bypassed the proxy"), check_unavailable: t("Check service unavailable"),
    profile_open: t("Close this profile before replacing its proxy"), version_conflict: t("Profile changed; preview again"),
    profile_trashed: t("Profile is in Trash"), invalid_row: t("Invalid input row"), invalid_proxy: t("Invalid proxy"),
    duplicate_selector: t("Duplicate input selector"), duplicate_target: t("Conflicting assignments"),
    no_editable_match: t("No editable profile matched"), ambiguous_username: t("More than one profile matched"),
    expected_version_required: t("Preview this profile again"), unsupported: t("This proxy type cannot be checked"),
    cancelled: t("Not completed"), folder_access_denied: t("Folder access denied"),
  };
  return reasons[reason] || t("Check could not complete");
}

export function proxyScope(all: boolean, groups: string[], ids?: string[]): ProxyScope {
  return { ...(all ? { all: true } : { groups: [...new Set(groups)] }), ...(ids ? { ids: [...new Set(ids)] } : {}) };
}

/** Rows of the folder chooser: tree order with a level, as the sidebar shows them.
 *  A search lists full paths instead, so the same "LinkedIn" under two clients stays distinct. */
export function proxyFolderRows(folderNames: string[], folders: readonly FolderInfo[], query: string, ungrouped: string): Array<{ name: string; label: string; depth: number }> {
  const tree = new Map(folderTree(folders).map((folder, index) => [folder.name, { index, depth: folder.depth, label: folder.label ?? folder.name }]));
  const needle = query.trim().toLowerCase();
  return folderNames
    .map((name) => ({ name, order: tree.get(name)?.index ?? -1, depth: tree.get(name)?.depth ?? 0, label: name === "" ? ungrouped : tree.get(name)?.label ?? name }))
    .sort((a, b) => a.order - b.order)
    .filter((row) => !needle || (row.name || row.label).toLowerCase().includes(needle))
    .map((row) => needle ? { name: row.name, label: row.name || row.label, depth: 0 } : { name: row.name, label: row.label, depth: row.depth });
}

export function proxyResultPage<T>(rows: T[], requestedPage: number) {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(Math.max(0, requestedPage), pages - 1);
  return { items: rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE), page, pages, total: rows.length };
}

export function mergeProxyCheckResult(rows: ProxyCheckView[], next: ProxyCheckView): ProxyCheckView[] {
  const updatedIds = new Set(next.profiles.map((profile) => profile.id));
  const remaining = rows.flatMap((row) => {
    // A saved proxy has no profile: its key names it.
    if (row.pool) return row.key === next.key ? [] : [row];
    const profiles = row.profiles.filter((profile) => !updatedIds.has(profile.id));
    return profiles.length ? [{ ...row, profiles }] : [];
  });
  return [...remaining, next];
}

export function retryProxyProfileIds(rows: ProxyReplacementView[]): string[] {
  return [...new Set(rows.filter((row) => row.status === "failed" || row.status === "skipped")
    .flatMap((row) => row.profileId ? [row.profileId] : []))];
}

export function proxyRequest(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  return fetch(`/ui/api/proxies/${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
  });
}

async function previewResponse(response: Response, t: (key: string) => string): Promise<ProxyPreview> {
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new ProxyToolsError(t("You do not have access to this proxy operation."));
    if (response.status === 404 || response.status === 501 || response.status === 503) throw new ProxyToolsError(t("Bulk proxy tools are not available on this server."));
    throw new ProxyToolsError(t("Could not preview replacements. Check the input format and selected folders."));
  }
  let body: ProxyPreview;
  try { body = await response.json(); } catch { throw new ProxyToolsError(t("The proxy preview returned invalid data.")); }
  if (body?.ok !== true || typeof body.previewId !== "string" || !Array.isArray(body.rows) || !Number.isInteger(body.unusedProxies)) {
    throw new ProxyToolsError(t("The proxy preview returned invalid data."));
  }
  return body;
}

export async function requestProxyPreview(input: ProxyPreviewInput, t: (key: string) => string, signal?: AbortSignal): Promise<ProxyPreview> {
  return previewResponse(await proxyRequest("preview", input, signal), t);
}

export async function readProxyProgress(
  response: Response, onEvent: (event: ProxyProgressEvent) => void, t: (key: string) => string, signal?: AbortSignal,
): Promise<void> {
  if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("application/x-ndjson")) {
    throw new ProxyToolsError(t("The proxy operation could not start. Check your connection and server version."));
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let done = false;
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener("abort", abort, { once: true });
  const accept = (line: string) => {
    if (!line.trim()) return;
    let event: ProxyProgressEvent;
    try { event = JSON.parse(line); } catch { throw new ProxyToolsError(t("The proxy operation returned incomplete data.")); }
    if (!event || typeof event !== "object" || done) throw new ProxyToolsError(t("The proxy operation returned invalid data."));
    switch (event.type) {
      case "progress":
        if (!["loading", "checking", "applying"].includes(event.phase) || !Number.isFinite(event.completed) || !Number.isFinite(event.total)) throw new ProxyToolsError(t("Invalid proxy progress."));
        break;
      case "summary":
        if (![event.selectedProfiles, event.uniqueProxies, event.duplicatesSkipped].every(Number.isFinite)) throw new ProxyToolsError(t("Invalid proxy summary."));
        break;
      case "check":
        if (!event.row || !(CHECK_STATUSES as readonly string[]).includes(event.row.status) || !Array.isArray(event.row.profiles)) throw new ProxyToolsError(t("Invalid proxy check result."));
        break;
      case "replacement":
        if (!event.row || !Number.isInteger(event.row.index) || !["ready", "updated", "unchanged", "missing", "skipped", "failed"].includes(event.row.status)) throw new ProxyToolsError(t("Invalid proxy replacement result."));
        break;
      case "done": done = true; break;
      case "error": throw new ProxyToolsError(t("The proxy operation failed. Completed results remain available."));
      default: throw new ProxyToolsError(t("The proxy operation returned invalid data."));
    }
    onEvent(event);
  };
  try {
    while (true) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      const chunk = await reader.read();
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      if (chunk.done) break;
      pending += decoder.decode(chunk.value, { stream: true });
      let end: number;
      while ((end = pending.indexOf("\n")) !== -1) {
        accept(pending.slice(0, end));
        pending = pending.slice(end + 1);
      }
    }
    pending += decoder.decode();
    if (pending.trim()) accept(pending);
    if (!done) throw new ProxyToolsError(t("The proxy operation was interrupted. Some rows were not completed."));
  } finally {
    signal?.removeEventListener("abort", abort);
    if (!done) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** The proxy list filters. "problem": the last check found a fault. "auth": the proxy refused the login, as an expired proxy does.
 *  "saved": a saved proxy that no profile uses. */
export type ProxyFilter = "all" | "working" | "problem" | "auth" | "unchecked" | "missing" | "saved";
export const PROXY_FILTERS: readonly ProxyFilter[] = ["all", "working", "problem", "auth", "unchecked", "missing", "saved"];

/** One row is one proxy and the profiles that use it. Every profile is in exactly one row, so its lowest profile ID names the row.
 *  A saved proxy with no profile is named by its key. */
export function proxyRowId(row: ProxyCheckView): string {
  return row.profiles.reduce((least, profile) => least === "" || profile.id < least ? profile.id : least, "") || row.key;
}

export function proxyRowGroup(row: ProxyCheckView): Exclude<ProxyFilter, "all" | "auth" | "saved"> {
  if (row.status === "working") return "working";
  if (row.status === "missing") return "missing";
  if (row.status === "unchecked" || row.status === "unsupported") return "unchecked";
  return "problem";
}

export function proxyFilterCounts(rows: ProxyCheckView[]): Record<ProxyFilter, number> {
  const counts: Record<ProxyFilter, number> = { all: rows.length, working: 0, problem: 0, auth: 0, unchecked: 0, missing: 0, saved: 0 };
  for (const row of rows) {
    counts[proxyRowGroup(row)] += 1;
    if (row.reason === "authentication_failed") counts.auth += 1;
    if (row.pool) counts.saved += 1;
  }
  return counts;
}

/** Rows for one filter, search text and folder set, in address order; profiles with no proxy come last. */
export function filterProxyRows(rows: ProxyCheckView[], filter: ProxyFilter, query: string, folders: ReadonlySet<string> | null): ProxyCheckView[] {
  const needle = query.trim().toLowerCase();
  return rows
    .filter((row) => (filter === "all" || (filter === "auth" ? row.reason === "authentication_failed" : filter === "saved" ? !!row.pool : proxyRowGroup(row) === filter))
      && (!folders || row.profiles.some((profile) => folders.has(profile.group)))
      && (!needle || [row.proxy, row.ip, row.country, ...row.profiles.flatMap((profile) => [profile.name, profile.group])]
        .some((text) => !!text && text.toLowerCase().includes(needle))))
    .sort((a, b) => a.proxy === b.proxy ? (proxyRowId(a) < proxyRowId(b) ? -1 : 1)
      : a.proxy === null ? 1 : b.proxy === null ? -1
      : proxyAddress(a.proxy).address.localeCompare(proxyAddress(b.proxy).address, undefined, { numeric: true }) || (a.proxy < b.proxy ? -1 : 1));
}

/** The profiles behind the chosen rows: what a check or a replacement of those rows covers. */
export function proxyRowProfileIds(rows: ProxyCheckView[], rowIds: ReadonlySet<string>): string[] {
  return [...new Set(rows.filter((row) => rowIds.has(proxyRowId(row))).flatMap((row) => row.profiles.map((profile) => profile.id)))];
}

/** What a check of these rows covers: the profiles behind them, and the saved proxies by their keys. */
export function proxyCheckTarget(rows: ProxyCheckView[]): { ids: string[]; pool: string[] } {
  return { ids: [...new Set(rows.flatMap((row) => row.profiles.map((profile) => profile.id)))], pool: rows.filter((row) => row.pool).map((row) => row.key) };
}

/** After a new listing a proxy keeps its last check result when its address and its profiles are the same and none of them was changed. */
export function carryProxyChecks(previous: ProxyCheckView[], listed: ProxyCheckView[], changed: ReadonlySet<string> = new Set()): ProxyCheckView[] {
  const sign = (row: ProxyCheckView) => row.pool ? row.key : JSON.stringify([row.proxy, ...row.profiles.map((profile) => profile.id).sort()]);
  const known = new Map(previous
    .filter((row) => row.status !== "unchecked" && !row.profiles.some((profile) => changed.has(profile.id)))
    .map((row) => [sign(row), row]));
  return listed.map((row) => {
    const last = row.status === "unchecked" ? known.get(sign(row)) : undefined;
    return last ? { ...row, status: last.status, reason: last.reason, ip: last.ip, country: last.country, checkedAt: last.checkedAt } : row;
  });
}

/** "socks5://1.2.3.4:1080" → SOCKS5 and 1.2.3.4:1080. */
export function proxyAddress(proxy: string): { type: string; address: string } {
  const cut = proxy.indexOf("://");
  return cut > 0 ? { type: proxy.slice(0, cut).toUpperCase(), address: proxy.slice(cut + 3) } : { type: "", address: proxy };
}

/** How the pasted proxies go to profiles. "each": one new proxy for each chosen proxy, kept on every profile that shares it. */
export type ProxyReplaceMethod = "each" | "spread" | "profileId" | "oldProxy";

/** `saved`: the list methods take the saved proxies that no profile uses, in place of pasted text. */
export function proxyReplaceInput(method: ProxyReplaceMethod, profileIds: string[], input: string, perProxy: number, saved = false): ProxyPreviewInput {
  const scope = proxyScope(true, [], profileIds);
  const source = saved ? { input: "", pool: true } : { input };
  if (method === "each") return { scope, mode: "list", ...source, keepSharing: true };
  if (method === "spread") return { scope, mode: "list", ...source, profilesPerProxy: perProxy };
  return { scope, mode: method, input };
}

/** Proxies with a problem among these profiles. A proxy that failed its last check counts once, however many
 *  profiles share it; a proxy the app could not read counts for each profile, as it does in the proxy list. */
export function proxyProblemCount(profiles: ReadonlyArray<{ id: string; proxyError?: string }>, health: ProxyHealth["profiles"]): number {
  const failed = new Set<string>();
  let unreadable = 0;
  for (const profile of profiles) {
    if (profile.proxyError) unreadable += 1;
    else if (health[profile.id]) failed.add(health[profile.id]!.proxy);
  }
  return failed.size + unreadable;
}

/** How often the app checks the proxies by itself, in hours. 0 is off. */
export const AUTO_CHECK_KEY = "aliasmode.proxies.autoCheckHours";
export const AUTO_CHECK_CHOICES: readonly number[] = [0, 1, 6, 24];
export const AUTO_CHECK_DEFAULT = 6;
const AUTO_CHECK_START_MS = 8000;
const AUTO_CHECK_TURN_MS = 10 * 60_000;

export function autoCheckHours(raw: string | null): number {
  const hours = raw === null || raw === "" ? AUTO_CHECK_DEFAULT : Number(raw);
  return AUTO_CHECK_CHOICES.includes(hours) ? hours : AUTO_CHECK_DEFAULT;
}

/** A background check is due when it is on and the chosen time has passed since the last one. */
export function autoCheckDue(hours: number, lastRun: number, now: number): boolean {
  return hours > 0 && now - lastRun >= hours * 3_600_000;
}

/**
 * Checks the proxies in the background: soon after the start, then each time the
 * chosen number of hours has passed. The server leaves a proxy alone when its
 * last result is newer than that, so a restart does not check everything again.
 */
export function useProxyAutoCheck(ready: boolean, account: string, onDone: () => void): void {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    let last = 0, running = false;
    const turn = async () => {
      const hours = autoCheckHours(readPref(AUTO_CHECK_KEY));
      if (running || !autoCheckDue(hours, last, Date.now())) return;
      running = true;
      try {
        await readProxyProgress(await proxyRequest("check", { scope: proxyScope(true, []), pool: true, olderThanMs: hours * 3_600_000 }, controller.signal), () => {}, (key) => key, controller.signal);
        last = Date.now();
        done.current();
      } catch { /* the next turn tries again */ }
      finally { running = false; }
    };
    const first = window.setTimeout(() => void turn(), AUTO_CHECK_START_MS);
    const timer = window.setInterval(() => void turn(), AUTO_CHECK_TURN_MS);
    return () => { controller.abort(); window.clearTimeout(first); window.clearInterval(timer); };
  }, [ready, account]);
}

/** Calls the proxy's change-IP link, then runs the normal check. Returns the row with the new exit. */
export async function changeProxyIp(
  proxyId: string, target: { ids: string[]; pool: string[] }, t: (key: string, values?: Record<string, string | number>) => string,
  onEvent: (event: ProxyProgressEvent) => void = () => {}, signal?: AbortSignal,
): Promise<ProxyCheckView | undefined> {
  const response = await proxyRequest("change-ip", { proxyId }, signal);
  if (!response.ok) {
    const status = (await response.json().catch(() => null) as { linkStatus?: number } | null)?.linkStatus;
    throw new ProxyToolsError(status ? t("The change-IP link answered with error {status}.", { status })
      : t("The change-IP link could not be opened. Check the link and your connection."));
  }
  let checked: ProxyCheckView | undefined;
  await readProxyProgress(await proxyRequest("check", { scope: proxyScope(true, [], target.ids), pool: target.pool }, signal), (event) => {
    if (event.type === "check" && event.row.proxyId === proxyId) checked = event.row;
    onEvent(event);
  }, t, signal);
  return checked;
}

/** What to say after Change IP. A check that found no exit says so, unless the app cannot check this proxy. */
export function newExitText(row: ProxyCheckView | undefined, t: (key: string, values?: Record<string, string | number>) => string): { text: string; problems?: boolean } {
  if (row?.status === "unsupported") return { text: t("The link was opened.") };
  return row?.ip
    ? { text: t("New exit: {exit}", { exit: row.country ? `${row.ip} (${row.country})` : row.ip }) }
    : { text: t("The link was opened, but the proxy did not answer the check. Check it again."), problems: true };
}

const ICONS = {
  rotate: <path d="M13 2L4 14h7l-1 8 9-12h-7z" />,
  link: <><path d="M10 14a4 4 0 005.700 0l3-3a4 4 0 00-5.700-5.700l-1.500 1.500" /><path d="M14 10a4 4 0 00-5.700 0l-3 3a4 4 0 005.700 5.700l1.500-1.500" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></>,
  check: <><path d="M20 12a8 8 0 11-2.34-5.66" /><path d="M20 4v5h-5" /></>,
  replace: <><path d="M4 8h13M13 4l4 4-4 4" /><path d="M20 16H7M11 12l-4 4 4 4" /></>,
  close: <path d="M18 6L6 18M6 6l12 12" />,
  list: <><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M3 10h18M9 10v10" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  trash: <><path d="M4 7h16M9 7V5h6v2M6.5 7l1 12.5h9l1-12.5" /><path d="M10 11v5M14 11v5" /></>,
} as const;
function Ico({ name }: { name: keyof typeof ICONS }) {
  return <svg className="icon sm" viewBox="0 0 24 24" aria-hidden="true">{ICONS[name]}</svg>;
}

function Pager({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (page: number) => void }) {
  const { t } = useTranslation();
  return <div className="proxy-pager">
    <span>{t("{total} rows", { total: total.toLocaleString() })}</span>
    <button type="button" className="btn sm" disabled={page === 0} onClick={() => onPage(page - 1)}>{t("Previous")}</button>
    <span>{t("Page {page} / {pages}", { page: page + 1, pages })}</span>
    <button type="button" className="btn sm" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>{t("Next")}</button>
  </div>;
}

/** The exit country of a proxy changed. It stays until the user dismisses it or the old country returns. */
export function ProxyMoved({ moved, onDismiss, onOpen }: { moved: NonNullable<ProxyMark["moved"]>; onDismiss: () => void; onOpen?: () => void }) {
  const { t } = useTranslation();
  const title = t("The exit country changed from {from} to {to}.", moved);
  const text = `${moved.from} → ${moved.to}`;
  return <span className="proxy-moved" title={title}>
    {onOpen ? <button type="button" aria-label={title} onClick={onOpen}>{text}</button> : <span>{t("Country changed: {change}", { change: text })}</span>}
    <button type="button" className="proxy-moved-close" title={t("Dismiss")} aria-label={t("Dismiss")} onClick={onDismiss}>×</button>
  </span>;
}

/** The profiles on one proxy: the first by name, and the rest on demand. */
function ProxyProfiles({ profiles }: { profiles: ProxyCheckView["profiles"] }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const first = profiles[0];
  if (!first) return <>—</>;
  const folder = (profile: ProxyCheckView["profiles"][number]) => profile.group || t("Ungrouped");
  if (profiles.length === 1) return <div className="proxy-profile"><strong>{first.name || first.id}</strong><small>{folder(first)}</small></div>;
  const result = proxyResultPage(profiles, page);
  return <details className="proxy-affected">
    <summary><strong>{first.name || first.id}</strong><span className="proxy-more">{t("+{count} more", { count: (profiles.length - 1).toLocaleString() })}</span></summary>
    <ul>{result.items.map((profile) => <li key={profile.id}><span>{profile.name || profile.id}</span><small>{folder(profile)}</small></li>)}</ul>
    {result.pages > 1 && <Pager {...result} onPage={setPage} />}
  </details>;
}

export function ProxiesPage({ groups, marks = {}, folders = [], onChanged, active, profilesWithoutProxy = 0, store, replacementOffer, onChecked, refreshKey = 0, request }: {
  groups: string[];
  /** What to show on each proxy, by proxy ID. */
  marks?: ProxyHealth["marks"];
  folders?: FolderInfo[];
  onChanged: () => Promise<void>;
  active: boolean;
  /** Profiles with no proxy, or 0 when the count is unknown (Cloud mode). */
  profilesWithoutProxy?: number;
  /** The Cloud page with the in-app shop. It gets the proxy list and shows it in its own tab. */
  store?: (tools: ReactNode) => ReactNode;
  /** Cloud mode, in Replace proxies: buys this number of proxies in the app and hands their lines to the list. */
  replacementOffer?: (quantity: number, onProxies: (lines: string[]) => void, onLeave: () => void) => ReactNode;
  /** A check, a replacement or a change of the saved proxies is done: marks elsewhere in the app are out of date. */
  onChecked?: () => void;
  /** Changes when a background check is done, so an open list shows the new results. */
  refreshKey?: number;
  /** Another page asks for one filter, for example the proxies with a problem. */
  request?: { filter: ProxyFilter; key: number };
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<ProxyCheckView[]>([]);
  const [listed, setListed] = useState(false);
  const [listFailed, setListFailed] = useState(false);
  const [filter, setFilter] = useState<ProxyFilter>("all");
  const [query, setQuery] = useState("");
  const [folder, setFolder] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [checking, setChecking] = useState<ReadonlySet<string>>(new Set());
  const [page, setPage] = useState(0);
  const [progress, setProgress] = useState<Extract<ProxyProgressEvent, { type: "progress" }> | null>(null);
  const [busy, setBusy] = useState<"list" | "preview" | "apply" | "check" | "file" | "saved" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; problems?: boolean } | null>(null);
  /** The open Replace dialog: the profiles it covers and how many proxies they use now. */
  const [target, setTarget] = useState<{ ids: string[]; proxies: number } | null>(null);
  const [method, setMethod] = useState<ProxyReplaceMethod>("each");
  const [input, setInput] = useState("");
  const [perProxy, setPerProxy] = useState(1);
  const [preview, setPreview] = useState<ProxyPreview | null>(null);
  const [applied, setApplied] = useState(false);
  const [replacementPage, setReplacementPage] = useState(0);
  const [replacementFailures, setReplacementFailures] = useState(false);
  /** Replace proxies takes its new proxies from pasted text or from the saved proxies. */
  const [source, setSource] = useState<"paste" | "saved">("paste");
  /** The open Add proxies dialog and its text. */
  const [adding, setAdding] = useState(false);
  const [addInput, setAddInput] = useState("");
  const [autoCheck, setAutoCheck] = useState(() => autoCheckHours(readPref(AUTO_CHECK_KEY)));
  const controller = useRef<AbortController | null>(null);
  /** The open change-IP link dialog: the proxy and its link as typed. */
  const [linking, setLinking] = useState<{ proxyId: string; proxy: string; saved: boolean; url: string } | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);

  const folderNames = [...new Set(groups)];
  const folderSet = useMemo(() => folder === null ? null : new Set([folder, ...folderScope(folders, folder)]), [folder, folders]);
  const counts = useMemo(() => proxyFilterCounts(rows), [rows]);
  const shown = useMemo(() => filterProxyRows(rows, filter, query, folderSet), [rows, filter, query, folderSet]);
  const result = proxyResultPage(shown, page);
  const chosen = rows.filter((row) => selected.has(proxyRowId(row)));
  const shownChosen = shown.filter((row) => selected.has(proxyRowId(row))).length;
  const narrowed = filter !== "all" || !!query.trim() || folder !== null;
  const retries = retryProxyProfileIds(preview?.rows ?? []);
  const replacements = proxyResultPage((preview?.rows ?? []).filter((row) => !replacementFailures || ["failed", "skipped", "missing"].includes(row.status)), replacementPage);
  const ready = preview?.rows.filter((row) => row.status === "ready").length ?? 0;
  const pasted = input.split(/\r?\n/).filter((line) => line.trim()).length;
  const needed = target ? method === "each" ? target.proxies : Math.ceil(target.ids.length / perProxy) : 0;
  const listMethod = method === "each" || method === "spread";
  /** Saved proxies a replacement can take: a dead one is never handed out. */
  const spare = rows.filter((row) => row.pool && row.status !== "failed").length;
  const fromSaved = listMethod && source === "saved" && spare > 0;
  const chosenSaved = chosen.filter((row) => row.pool);
  const chosenUsed = chosen.filter((row) => !row.pool);

  useEffect(() => () => { controller.current?.abort(); controller.current = null; }, []);

  /** `quiet`: a refresh the user did not ask for. It leaves the message on screen as it is. */
  const start = (operation: NonNullable<typeof busy>, quiet = false) => {
    if (controller.current) return null;
    const current = new AbortController();
    controller.current = current;
    setBusy(operation); setProgress(null);
    if (!quiet) { setError(null); setNotice(null); }
    return current;
  };
  const finish = (current: AbortController) => {
    if (controller.current !== current) return;
    controller.current = null; setBusy(null);
  };
  const failed = (current: AbortController, operation: string, failure: unknown) => {
    if (controller.current !== current) return;
    // Raw fetch errors can include URLs. Only fixed client messages reach the page.
    if (current.signal.aborted) setNotice({ text: t("Cancelled. Completed results remain saved; some rows may be incomplete.") });
    else if (failure instanceof ProxyToolsError) setError(failure.message);
    else setError(t("{operation} failed. Check the input, folder access, and connection, then try again.", { operation }));
  };

  /** Reads the proxy list again. Check results stay on proxies that did not change. */
  const runList = async (changed: ReadonlySet<string> = new Set(), quiet = false): Promise<boolean> => {
    const current = start("list", quiet);
    if (!current) return false;
    if (!quiet) setListFailed(false);
    const next: ProxyCheckView[] = [];
    try {
      await readProxyProgress(await proxyRequest("list", { scope: proxyScope(true, []) }, current.signal), (event) => {
        if (event.type === "check") next.push(event.row);
      }, t, current.signal);
      if (controller.current !== current) return false;
      setRows((previous) => carryProxyChecks(previous, next, changed));
      setSelected((ids) => { const live = new Set(next.map(proxyRowId)); return new Set([...ids].filter((id) => live.has(id))); });
      setListed(true);
      return true;
    } catch (failure) {
      if (quiet) return false;
      if (controller.current === current && !current.signal.aborted) setListFailed(true);
      failed(current, "Proxy list", failure);
      return false;
    }
    finally { finish(current); }
  };

  /** Checks these proxies (profiles by ID, saved proxies by key), or every proxy. */
  const runChecks = async (only?: { ids: string[]; pool: string[] }) => {
    const current = start("check");
    if (!current) return;
    const marks = only ? new Set([...only.ids, ...only.pool]) : null;
    setChecking(new Set(rows.filter((row) => row.proxy && row.status !== "invalid")
      .flatMap((row) => row.pool ? [row.key] : row.profiles.map((profile) => profile.id)).filter((mark) => !marks || marks.has(mark))));
    let problems = 0;
    try {
      await readProxyProgress(await proxyRequest("check", only ? { scope: proxyScope(true, [], only.ids), pool: only.pool } : { scope: proxyScope(true, []), pool: true }, current.signal), (event) => {
        if (controller.current !== current) return;
        if (event.type === "progress") setProgress(event);
        if (event.type === "check") {
          if (proxyRowGroup(event.row) === "problem") problems += 1;
          setRows((previous) => mergeProxyCheckResult(previous, event.row));
          setChecking((pending) => { const left = new Set(pending); left.delete(event.row.key); for (const profile of event.row.profiles) left.delete(profile.id); return left; });
        }
      }, t, current.signal);
      if (controller.current === current) setNotice(problems
        ? { text: problems === 1 ? t("Check finished. 1 proxy has a problem.") : t("Check finished. {count} proxies have a problem.", { count: problems.toLocaleString() }), problems: true }
        : { text: t("Check finished. Every checked proxy works.") });
    } catch (failure) { failed(current, "Proxy check", failure); }
    finally {
      if (controller.current === current) setChecking(new Set());
      finish(current);
      onChecked?.();
    }
  };

  // The list is read when the page opens, and again each time the user comes back to it.
  useEffect(() => { if (active) void runList(); }, [active]);
  // A background check is done: an open, idle list shows its results.
  useEffect(() => { if (refreshKey && active && !controller.current && !target && !adding) void runList(new Set(), true); }, [refreshKey]);
  useEffect(() => {
    if (!request?.key) return;
    setQuery(""); setFolder(null); setFilter(request.filter); setPage(0);
  }, [request?.key]);

  /** Saves pasted proxies that no profile uses yet, then checks them. */
  const addSaved = async () => {
    const current = start("saved");
    if (!current) return;
    try {
      const response = await proxyRequest("pool-add", { input: addInput }, current.signal);
      const body = response.ok ? await response.json() as { added: number; skipped: number; invalid: number; keys: string[] } : null;
      if (controller.current !== current) return;
      if (!body) throw new ProxyToolsError(t("The proxies could not be saved. Check the list and try again."));
      setAdding(false); setAddInput("");
      const left = body.skipped + body.invalid;
      const text = left
        ? t("{added} proxies saved. {skipped} were left out: already saved, in use, or not a proxy.", { added: body.added.toLocaleString(), skipped: left.toLocaleString() })
        : t("{added} proxies saved.", { added: body.added.toLocaleString() });
      finish(current);
      onChecked?.();
      if (await runList() && body.keys.length) { setQuery(""); setFolder(null); setFilter("saved"); setPage(0); await runChecks({ ids: [], pool: body.keys }); }
      setNotice({ text });
    } catch (failure) { failed(current, "Save", failure); }
    finally { finish(current); }
  };

  const removeSaved = async (keys: string[]) => {
    const current = start("saved");
    if (!current) return;
    try {
      const response = await proxyRequest("pool-remove", { keys }, current.signal);
      if (!response.ok) throw new ProxyToolsError(t("The saved proxies could not be deleted. Try again."));
      if (controller.current !== current) return;
      const gone = new Set(keys);
      setRows((previous) => previous.filter((row) => !gone.has(row.key)));
      setSelected((ids) => new Set([...ids].filter((id) => !gone.has(id))));
      onChecked?.();
    } catch (failure) { failed(current, "Delete", failure); }
    finally { finish(current); }
  };

  const dismissMoved = async (id: string) => {
    try {
      if (!(await proxyRequest("dismiss-country", { proxyId: id })).ok) throw new Error();
      onChecked?.();
    } catch { setError(t("The warning could not be dismissed. Try again.")); }
  };

  const openLink = async (proxyId: string, proxy: string) => {
    setError(null); setNotice(null); setLinkError(null);
    try {
      const response = await proxyRequest("link", { proxyId });
      const body = response.ok ? await response.json() as { url: string } : null;
      if (!body) throw new Error();
      setLinking({ proxyId, proxy, saved: !!body.url, url: body.url });
    } catch { setError(t("The change-IP link could not be loaded. Try again.")); }
  };

  /** An empty link removes the saved one. */
  const saveLink = async (url: string) => {
    if (!linking) return;
    try {
      const response = await proxyRequest("link-save", { proxyId: linking.proxyId, url });
      if (response.status === 400) { setLinkError(t("Enter an http or https link.")); return; }
      if (!response.ok) throw new Error();
      setLinking(null);
      onChecked?.();
    } catch { setLinkError(t("The change-IP link could not be saved. Try again.")); }
  };

  const changeIp = async (row: ProxyCheckView) => {
    const current = start("check");
    if (!current) return;
    const target = proxyCheckTarget([row]);
    setChecking(new Set([...target.ids, ...target.pool]));
    try {
      const checked = await changeProxyIp(row.proxyId!, target, t, (event) => {
        if (controller.current === current && event.type === "check") setRows((previous) => mergeProxyCheckResult(previous, event.row));
      }, current.signal);
      if (controller.current === current) setNotice(newExitText(checked, t));
    } catch (failure) { failed(current, "Change IP", failure); }
    finally {
      if (controller.current === current) setChecking(new Set());
      finish(current);
      onChecked?.();
    }
  };

  const chooseFilter = (next: ProxyFilter) => { setFilter(next); setPage(0); setNotice(null); };
  const toggleRow = (id: string, on: boolean) => setSelected((ids) => { const next = new Set(ids); if (on) next.add(id); else next.delete(id); return next; });
  const toggleShown = (on: boolean) => setSelected((ids) => {
    const next = new Set(ids);
    for (const row of shown) { if (on) next.add(proxyRowId(row)); else next.delete(proxyRowId(row)); }
    return next;
  });
  const selectProblems = () => {
    setQuery(""); setFolder(null); chooseFilter("problem"); setNotice(null);
    setSelected(new Set(rows.filter((row) => proxyRowGroup(row) === "problem").map(proxyRowId)));
  };

  const invalidatePreview = () => { setPreview(null); setApplied(false); setReplacementPage(0); setReplacementFailures(false); setError(null); setNotice(null); };
  const openReplace = (all: ProxyCheckView[]) => {
    // A saved proxy has no profile, so it has nothing to replace.
    const targets = all.filter((row) => !row.pool);
    if (busy || !targets.length) return;
    invalidatePreview(); setInput(""); setMethod("each"); setPerProxy(1); setSource("paste");
    setTarget({ ids: [...new Set(targets.flatMap((row) => row.profiles.map((profile) => profile.id)))], proxies: targets.length });
  };
  const closeReplace = () => {
    controller.current?.abort();
    const changed = new Set((applied ? preview?.rows ?? [] : []).flatMap((row) => row.status === "updated" && row.profileId ? [row.profileId] : []));
    setTarget(null); invalidatePreview(); setInput("");
    if (!applied) return;
    setSelected(new Set());
    // The new proxies are listed, then checked at once, so the list shows whether they work.
    queueMicrotask(() => void runList(changed).then((ok) => { if (ok && changed.size) void runChecks({ ids: [...changed], pool: [] }); }));
  };

  const makePreview = async (retry = false) => {
    if (!target) return;
    const current = start("preview");
    if (!current) return;
    try {
      const next = retry && preview
        ? await previewResponse(await proxyRequest("retry-preview", { previewId: preview.previewId, ids: retries }, current.signal), t)
        : await requestProxyPreview(proxyReplaceInput(method, target.ids, input, perProxy, fromSaved), t, current.signal);
      if (controller.current !== current || current.signal.aborted) return;
      setPreview(next); setApplied(false); setReplacementPage(0); setReplacementFailures(false);
    } catch (failure) { failed(current, "Preview", failure); }
    finally { finish(current); }
  };

  const apply = async () => {
    if (!preview || !ready) return;
    const current = start("apply");
    if (!current) return;
    try {
      await readProxyProgress(await proxyRequest("apply", { previewId: preview.previewId }, current.signal), (event) => {
        if (controller.current !== current) return;
        if (event.type === "progress") setProgress(event);
        if (event.type === "replacement") setPreview((previous) => previous && ({
          ...previous, rows: previous.rows.map((row) => row.index === event.row.index ? event.row : row),
        }));
      }, t, current.signal);
      if (controller.current === current) setNotice({ text: t("Replacement run finished. Review the results for skipped or failed profiles.") });
    } catch (failure) { failed(current, "Replacement", failure); }
    finally {
      if (controller.current === current) {
        setApplied(true);
        onChecked?.();
        try { await onChanged(); } catch { setError(t("Results are saved, but the profile list could not refresh.")); }
      }
      finish(current);
    }
  };

  const loadFile = async (file: File) => {
    const current = start("file");
    if (!current) return;
    invalidatePreview();
    try {
      const text = await file.text();
      if (controller.current === current && !current.signal.aborted) setInput(text);
    } catch { if (controller.current === current) setError(t("The selected file could not be read.")); }
    finally { finish(current); }
  };

  const hasFailedChecks = !busy && rows.some((row) => row.status === "failed" || row.status === "unstable");
  const filterLabels: Record<ProxyFilter, string> = {
    all: t("All"), working: t("Alive"), problem: t("Problems"), auth: t("Authentication failed"), unchecked: t("Not checked"), missing: t("No proxy"), saved: t("Not in use"),
  };
  const chooseAutoCheck = (hours: number) => { setAutoCheck(hours); writePref(AUTO_CHECK_KEY, String(hours)); };
  const messages = <>
    {error && <div className="tools-alert" role="alert">{error}</div>}
    {notice && <div className="tools-notice" role="status">
      <span>{notice.text}</span>
      {notice.problems && counts.problem > 0 && !target && <button type="button" className="btn sm" onClick={selectProblems}>{t("Select them")}</button>}
    </div>}
    {busy && busy !== "list" && busy !== "file" && <div className="tools-progress" role="status">
      <div className="proxy-actions"><strong>{progress ? `${progress.phase === "loading" ? t("Loading profiles") : progress.phase === "checking" ? t("Checking proxies") : t("Applying changes")}: ${progress.completed.toLocaleString()} / ${progress.total.toLocaleString()}` : t("Preparing…")}</strong>
        <button type="button" className="btn sm" onClick={() => controller.current?.abort()}>{t("Cancel")}</button></div>
      <progress aria-label={t("Proxy operation progress")} {...(progress && progress.total > 0 ? { value: progress.completed, max: progress.total } : {})} />
    </div>}
  </>;

  const tools = <section className="tools-panel proxy-list" aria-label={t("Proxy list")}>
    <div className="proxy-list-bar">
      <div className="proxy-filters" role="group" aria-label={t("Filter proxies")}>
        {PROXY_FILTERS.map((value) => <button key={value} type="button" aria-pressed={filter === value}
          className={`${filter === value ? "active" : ""}${counts[value] ? "" : " none"}`} onClick={() => chooseFilter(value)}>
          {value !== "all" && <span className={`proxy-dot ${value}`} aria-hidden="true" />}{filterLabels[value]}<span className="count">{counts[value].toLocaleString()}</span>
        </button>)}
      </div>
      <div className="proxy-list-tools">
        <label className="searchfield">
          <Ico name="search" />
          <input className="input" type="search" placeholder={t("Search proxies…")} aria-label={t("Search proxies")} value={query}
            onChange={(event) => { setQuery(event.target.value); setPage(0); }} />
        </label>
        {folderNames.length > 1 && <select className="select" aria-label={t("Folder")} value={folder === null ? "all" : `folder:${folder}`}
          onChange={(event) => { setFolder(event.target.value === "all" ? null : event.target.value.slice(7)); setPage(0); }}>
          <option value="all">{t("All folders")}</option>
          {proxyFolderRows(folderNames, folders, "", t("Ungrouped")).map((row) => <option key={row.name} value={`folder:${row.name}`}>{"  ".repeat(row.depth)}{row.label}</option>)}
        </select>}
        <button type="button" className="btn" disabled={!!busy} onClick={() => { setError(null); setNotice(null); setAdding(true); }}><Ico name="plus" />{t("Add proxies")}</button>
        <button type="button" className="btn primary" disabled={!!busy || !shown.length} onClick={() => void runChecks(narrowed ? proxyCheckTarget(shown) : undefined)}>
          <Ico name="check" />{busy === "check" ? t("Checking…") : narrowed ? t("Check shown") : t("Check all")}
        </button>
      </div>
    </div>
    {chosen.length > 0 && <div className="proxy-selection" role="status">
      <strong>{t("{count} selected", { count: chosen.length.toLocaleString() })}</strong>
      {chosenUsed.length > 0 && <span className="tools-hint">{t("{profiles} profiles", { profiles: proxyRowProfileIds(rows, selected).length.toLocaleString() })}</span>}
      <span className="spacer" />
      <button type="button" className="btn sm" disabled={!!busy} onClick={() => void runChecks(proxyCheckTarget(chosen))}><Ico name="check" />{t("Check")}</button>
      {chosenUsed.length > 0 && <button type="button" className="btn primary sm" disabled={!!busy} onClick={() => openReplace(chosen)}><Ico name="replace" />{t("Replace…")}</button>}
      {chosenSaved.length > 0 && <button type="button" className="btn sm proxy-delete" disabled={!!busy} onClick={() => void removeSaved(chosenSaved.map((row) => row.key))}>
        <Ico name="trash" />{t("Delete {count} saved", { count: chosenSaved.length.toLocaleString() })}</button>}
      <button type="button" className="btn ghost sm" onClick={() => setSelected(new Set())}>{t("Clear selection")}</button>
    </div>}
    {!target && !adding && messages}
    <div className="proxy-table-wrap"><table className="profile-table proxy-table proxy-list-table">
      <thead><tr>
        <th className="tools-checkbox"><input type="checkbox" aria-label={t("Select all shown")} disabled={!shown.length}
          checked={shown.length > 0 && shownChosen === shown.length} ref={(box) => { if (box) box.indeterminate = shownChosen > 0 && shownChosen < shown.length; }}
          onChange={(event) => toggleShown(event.target.checked)} /></th>
        <th>{t("Proxy")}</th><th>{t("Status")}</th><th>{t("Exit IP")}</th><th>{t("Profiles")}</th><th>{t("Checked")}</th><th className="proxy-row-actions" aria-label={t("Actions")} />
      </tr></thead>
      <tbody>
        {!listed && !listFailed && Array.from({ length: 6 }, (_, index) => <tr key={index} className="skeleton-row" aria-hidden="true">
          <td /><td><span className="skeleton" style={{ width: 150 }} /></td><td><span className="skeleton" style={{ width: 70 }} /></td><td><span className="skeleton" style={{ width: 96 }} /></td>
          <td><span className="skeleton" style={{ width: 120 }} /></td><td><span className="skeleton" style={{ width: 44 }} /></td><td />
        </tr>)}
        {result.items.map((row) => {
          const id = proxyRowId(row);
          const picked = selected.has(id);
          const pending = row.pool ? checking.has(row.key) : row.profiles.some((profile) => checking.has(profile.id));
          const address = row.proxy ? proxyAddress(row.proxy) : null;
          const checked = !pending && ["working", "failed", "unstable", "unavailable"].includes(row.status);
          const mark = row.proxyId ? marks[row.proxyId] : undefined;
          return <tr key={id} className={picked ? "is-selected" : undefined}>
            <td className="tools-checkbox"><input type="checkbox" checked={picked} aria-label={t("Select {proxy}", { proxy: address?.address ?? row.profiles[0]?.name ?? id })}
              onChange={(event) => toggleRow(id, event.target.checked)} /></td>
            <td>{address ? <span className="proxy-addr">{address.type && <span className="proxy-type">{address.type}</span>}<span className="tools-mono">{address.address}</span></span>
              : <span className="proxy-none">{t("No proxy assigned")}</span>}</td>
            <td>{pending ? <span className="tools-status checking"><span className="proxy-spinner" aria-hidden="true" />{t("Checking…")}</span>
              : <><span className={`tools-status ${row.status}`}>{getCheckLabel(t, row.status)}</span>{row.reason && <small>{getReasonLabel(t, row.reason)}</small>}</>}
              {mark?.moved && <small><ProxyMoved moved={mark.moved} onDismiss={() => void dismissMoved(row.proxyId!)} /></small>}</td>
            <td>{row.ip ? <span className="proxy-exit"><span className="tools-mono">{row.ip}</span>{row.country && <span className="proxy-country">{row.country}</span>}</span> : <span className="proxy-none">—</span>}</td>
            <td>{row.pool ? <span className="proxy-spare">{t("Not in use")}</span> : <ProxyProfiles profiles={row.profiles} />}</td>
            <td className="proxy-when">{checked ? new Date(row.checkedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : "—"}</td>
            <td className="proxy-row-actions">
              {row.proxy && mark?.changeIp && <button type="button" className="iconbtn" title={t("Change IP")} aria-label={t("Change IP")}
                disabled={!!busy} onClick={() => void changeIp(row)}><Ico name="rotate" /></button>}
              {row.proxy && row.proxyId && <button type="button" className="iconbtn" title={t("Change-IP link")} aria-label={t("Change-IP link")}
                disabled={!!busy} onClick={() => void openLink(row.proxyId!, address!.address)}><Ico name="link" /></button>}
              {row.proxy && row.status !== "invalid" && row.status !== "unsupported" && <button type="button" className="iconbtn" title={t("Check this proxy")} aria-label={t("Check this proxy")}
                disabled={!!busy} onClick={() => void runChecks(proxyCheckTarget([row]))}><Ico name="check" /></button>}
              {row.pool
                ? <button type="button" className="iconbtn" title={t("Delete this saved proxy")} aria-label={t("Delete this saved proxy")} disabled={!!busy} onClick={() => void removeSaved([row.key])}><Ico name="trash" /></button>
                : <button type="button" className="iconbtn" title={row.proxy ? t("Replace this proxy") : t("Add a proxy")} aria-label={row.proxy ? t("Replace this proxy") : t("Add a proxy")}
                  disabled={!!busy} onClick={() => openReplace([row])}><Ico name="replace" /></button>}
            </td>
          </tr>;
        })}
      </tbody>
    </table></div>
    {listed && !shown.length && <div className="tools-empty">
      <span className="tools-empty-symbol" aria-hidden="true"><Ico name="list" /></span>
      <h3>{rows.length ? t("No proxies match.") : t("No profiles yet")}</h3>
      <p>{rows.length ? t("Change the filter or the search to see more proxies.") : t("Proxies of your profiles appear here. Create or import profiles first.")}</p>
    </div>}
    {!listed && listFailed && <div className="tools-empty">
      <h3>{t("The proxy list could not load.")}</h3>
      <button type="button" className="btn" onClick={() => void runList()}>{t("Try again")}</button>
    </div>}
    {result.total > 0 && <Pager {...result} onPage={setPage} />}
    <div className="proxy-list-foot">
      <p className="tools-footnote proxy-list-note">{t("A check opens no browser and changes no setting. Profiles that share a proxy are one row. HTTPS proxies cannot be checked.")}</p>
      <label className="proxy-auto"><span>{t("Automatic check")}</span>
        <select className="select" value={autoCheck} onChange={(event) => chooseAutoCheck(Number(event.target.value))}>
          {AUTO_CHECK_CHOICES.map((hours) => <option key={hours} value={hours}>{hours === 0 ? t("Off") : hours === 1 ? t("Every hour") : t("Every {hours} hours", { hours })}</option>)}
        </select></label>
    </div>
  </section>;

  const closeAdd = () => { if (busy) return; setAdding(false); setError(null); };
  const addDialog = adding && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeAdd(); }}
    onKeyDown={(event) => { if (event.key === "Escape") closeAdd(); }}>
    <div className="modal proxy-replace proxy-add" role="dialog" aria-modal="true" aria-labelledby="proxy-add-title">
      <div className="modal-head"><span id="proxy-add-title">{t("Add proxies")}</span>
        <button type="button" className="modal-close" aria-label={t("Close")} disabled={!!busy} onClick={closeAdd}><Ico name="close" /></button></div>
      <div className="modal-body">
        <p className="tools-hint">{t("Paste one proxy per line. They stay saved until a profile uses them: pick one in New profile, or use them in Replace proxies.")}</p>
        <label className="fld"><span>{t("Your proxy list")}</span>
          <textarea aria-label={t("Your proxy list")} rows={8} value={addInput} disabled={!!busy} spellCheck={false} autoComplete="off" autoFocus
            placeholder={"proxy.example.com:8080:username:password\nsocks5://username:password@proxy.example.com:1080"}
            onChange={(event) => { setAddInput(event.target.value); setError(null); }} /></label>
        <div className="proxy-replace-meta">
          <span className="proxy-count">{t("{count} lines", { count: addInput.split(/\r?\n/).filter((line) => line.trim()).length.toLocaleString() })}</span>
          <span style={{ display: "inline-flex", gap: 6 }}>
            <button type="button" className="btn sm" disabled={!!busy} onClick={() => {
              if (!navigator.clipboard?.readText) { setError(t("Clipboard read is unavailable here. Paste directly into the box instead.")); return; }
              void navigator.clipboard.readText().then(
                (text) => { if (!text.trim()) setError(t("Clipboard is empty.")); else { setAddInput(text); setError(null); } },
                () => setError(t("Clipboard permission denied. Paste directly into the box instead.")),
              );
            }}>{t("Paste from clipboard")}</button>
            <label className={`btn sm proxy-upload${busy ? " disabled" : ""}`}>{t("Upload a file")}<input type="file" hidden accept=".csv,.txt,text/csv,text/plain" disabled={!!busy}
              onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void file.text().then(setAddInput, () => setError(t("The selected file could not be read."))); }} /></label>
          </span>
        </div>
        {error && <div className="tools-alert" role="alert">{error}</div>}
      </div>
      <div className="modal-foot">
        <button type="button" className="btn ghost" disabled={!!busy} onClick={closeAdd}>{t("Cancel")}</button>
        <button type="button" className="btn primary" disabled={!!busy || !addInput.trim()} onClick={() => void addSaved()}>{busy === "saved" ? t("Saving…") : t("Save proxies")}</button>
      </div>
    </div>
  </div>;

  const dialog = target && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) closeReplace(); }}
    onKeyDown={(event) => { if (event.key === "Escape" && !busy) closeReplace(); }}>
    <div className="modal proxy-replace" role="dialog" aria-modal="true" aria-labelledby="proxy-replace-title">
      <div className="modal-head"><span id="proxy-replace-title">{t("Replace proxies")}</span>
        <span className="proxy-replace-scope">{t("{proxies} proxies · {profiles} profiles", { proxies: target.proxies.toLocaleString(), profiles: target.ids.length.toLocaleString() })}</span>
        <button type="button" className="modal-close" aria-label={t("Close")} disabled={busy === "apply"} onClick={closeReplace}><Ico name="close" /></button></div>
      <div className="modal-body">
        {!preview ? <>
          <label className="fld"><span>{t("How to assign")}</span><select value={method} disabled={!!busy} onChange={(event) => { setMethod(event.target.value as ProxyReplaceMethod); invalidatePreview(); }}>
            <option value="each">{t("One new proxy for each selected proxy")}</option><option value="spread">{t("Spread a list over the profiles")}</option>
            <option value="profileId">{t("Match specific profile IDs — CSV")}</option><option value="oldProxy">{t("Replace matching old proxies — CSV")}</option>
          </select></label>
          <p className="tools-hint">{method === "profileId" ? <>{t("Include a header row:")} <code>profileId,type,host,port,user,pass</code>.</>
            : method === "oldProxy" ? <>{t("Include a header row:")} <code>oldProxy,newProxy</code>. {t("Each old proxy is replaced wherever the selected profiles use it.")}</>
            : method === "spread" ? t("Paste one proxy per line. Profiles get them in profile-ID order. Each proxy is used for the number of profiles you set.")
            : t("Paste one proxy per line. Each line takes the place of one selected proxy. Profiles that share a proxy now share the new one.")}</p>
          {method === "spread" && <label className="fld proxy-per"><span>{t("Profiles per proxy")}</span><input type="number" aria-label={t("Profiles per proxy")} min={1} step={1} value={perProxy} disabled={!!busy}
            onChange={(event) => { setPerProxy(Math.max(1, Math.floor(Number(event.target.value)) || 1)); invalidatePreview(); }} /></label>}
          {listMethod && spare > 0 && <div className="proxy-source" role="group" aria-label={t("New proxies from")}>
            <button type="button" aria-pressed={!fromSaved} className={fromSaved ? "" : "active"} disabled={!!busy} onClick={() => { setSource("paste"); invalidatePreview(); }}>{t("Paste a list")}</button>
            <button type="button" aria-pressed={fromSaved} className={fromSaved ? "active" : ""} disabled={!!busy} onClick={() => { setSource("saved"); invalidatePreview(); }}>{t("Saved proxies")}<span className="count">{spare.toLocaleString()}</span></button>
          </div>}
          {fromSaved ? <div className="proxy-saved-note">
            <strong>{t("{have} of {needed} proxies come from your saved proxies", { have: Math.min(spare, needed).toLocaleString(), needed: needed.toLocaleString() })}</strong>
            <span>{t("Proxies that work go first. A proxy that failed its check is never used.")}</span>
          </div> : <>
            <label className="fld"><span>{listMethod ? t("Your new proxy list") : t("Your replacement CSV")}</span>
              <textarea aria-label={t("Replacement input")} rows={8} value={input} disabled={!!busy} spellCheck={false} autoComplete="off" autoFocus
                placeholder={method === "profileId" ? "profileId,type,host,port,user,pass" : method === "oldProxy" ? "oldProxy,newProxy" : "proxy.example.com:8080:username:password\nsocks5://username:password@proxy.example.com:1080"}
                onChange={(event) => { setInput(event.target.value); setError(null); }} /></label>
            <div className="proxy-replace-meta">
              {listMethod && <span className={`proxy-count${pasted >= needed ? " ok" : ""}`}>{t("{pasted} of {needed} proxies pasted", { pasted: pasted.toLocaleString(), needed: needed.toLocaleString() })}</span>}
              <label className={`btn sm proxy-upload${busy ? " disabled" : ""}`}>{t("Upload a file")}<input type="file" hidden accept=".csv,.txt,text/csv,text/plain" disabled={!!busy}
                onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void loadFile(file); }} /></label>
            </div>
          </>}
          {/* The missing proxies can be bought here: in the app with Cloud, on the provider's page without it. */}
          {listMethod && (fromSaved ? spare < needed : pasted < needed) && (replacementOffer
            ? replacementOffer(needed - (fromSaved ? spare : pasted), (lines) => { setSource("paste"); setInput((text) => [text.trim(), ...lines].filter(Boolean).join("\n")); }, closeReplace)
            : !store && <ProxyProviderOffer placement="proxies-check-failed" replacement quantity={needed - (fromSaved ? spare : pasted)} />)}
        </> : <>
          <div className="tools-stats">
            <div><strong>{ready.toLocaleString()}</strong><span>{t("Ready to apply")}</span></div>
            <div><strong>{preview.rows.filter((row) => row.status === "updated").length.toLocaleString()}</strong><span>{t("Updated")}</span></div>
            <div><strong>{preview.rows.filter((row) => ["skipped", "failed", "missing"].includes(row.status)).length.toLocaleString()}</strong><span>{t("Need attention")}</span></div>
            <div><strong>{preview.rows.filter((row) => row.status === "unchanged").length.toLocaleString()}</strong><span>{t("Unchanged")}</span></div>
          </div>
          <div className="tools-result-bar"><span className="tools-hint">{t("{assignments} assignments · {unused} unused proxies", { assignments: preview.rows.length.toLocaleString(), unused: preview.unusedProxies.toLocaleString() })}</span><div className="proxy-actions">
            <label className="proxy-choice"><input type="checkbox" checked={replacementFailures} onChange={(event) => { setReplacementFailures(event.target.checked); setReplacementPage(0); }} />{t("Only problems")}</label>
            <button type="button" className="btn sm" disabled={!!busy || !retries.length} onClick={() => void makePreview(true)}>{t("Preview failed rows again")}</button>
          </div></div>
          <div className="proxy-table-wrap"><table className="profile-table proxy-table"><thead><tr><th>{t("Profile")}</th><th>{t("Current proxy")}</th><th>{t("New proxy")}</th><th>{t("Status")}</th></tr></thead>
            <tbody>{replacements.items.map((row) => <tr key={row.index}>
              <td><strong>{row.name || row.profileId || t("Input row {index}", { index: row.index + 1 })}</strong><small>{row.group === undefined ? "" : row.group || t("Ungrouped")}</small></td>
              <td className="tools-mono">{row.previousProxy || "—"}</td><td className="tools-mono">{row.proxy || "—"}</td>
              <td><span className={`tools-status ${row.status}`}>{getReplacementLabel(t, row.status)}</span><small>{row.code ? getReasonLabel(t, row.code) : ""}</small></td>
            </tr>)}</tbody></table></div>
          {replacements.pages > 1 && <Pager {...replacements} onPage={setReplacementPage} />}
        </>}
        {messages}
      </div>
      <div className="modal-foot">
        {!preview ? <>
          <button type="button" className="btn ghost" disabled={busy === "apply"} onClick={closeReplace}>{t("Cancel")}</button>
          <button type="button" className="btn primary" disabled={!!busy || (!fromSaved && !input.trim())} onClick={() => void makePreview()}>{busy === "preview" ? t("Preparing preview…") : t("Preview changes")}</button>
        </> : applied ? <button type="button" className="btn primary" disabled={!!busy} onClick={closeReplace}>{t("Done")}</button> : <>
          <button type="button" className="btn ghost" disabled={!!busy} onClick={invalidatePreview}>{t("Back")}</button>
          <button type="button" className="btn primary" disabled={!!busy || !ready} onClick={() => void apply()}>{busy === "apply" ? t("Applying…") : t("Apply {count} changes", { count: ready.toLocaleString() })}</button>
        </>}
      </div>
    </div>
  </div>;

  const linkDialog = linking && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setLinking(null); }}
    onKeyDown={(event) => { if (event.key === "Escape") setLinking(null); }}>
    <form className="modal proxy-replace proxy-add" role="dialog" aria-modal="true" aria-labelledby="proxy-link-title"
      onSubmit={(event) => { event.preventDefault(); void saveLink(linking.url); }}>
      <div className="modal-head"><span id="proxy-link-title">{t("Change-IP link")}</span>
        <span className="proxy-replace-scope">{linking.proxy}</span>
        <button type="button" className="modal-close" aria-label={t("Close")} onClick={() => setLinking(null)}><Ico name="close" /></button></div>
      <div className="modal-body">
        <p className="tools-hint">{t("The link from your proxy provider that gives a new IP when it is opened. It stays on this computer.")}</p>
        <label className="fld"><span>{t("Link")}</span>
          <input className="input" type="password" aria-label={t("Change-IP link")} value={linking.url} autoComplete="off" spellCheck={false} autoFocus placeholder="https://"
            onChange={(event) => { setLinking({ ...linking, url: event.target.value }); setLinkError(null); }} /></label>
        {linkError && <div className="tools-alert" role="alert">{linkError}</div>}
      </div>
      <div className="modal-foot">
        {linking.saved && <button type="button" className="btn ghost" onClick={() => void saveLink("")}>{t("Remove link")}</button>}
        <button type="button" className="btn ghost" onClick={() => setLinking(null)}>{t("Cancel")}</button>
        <button type="submit" className="btn primary" disabled={!linking.url.trim()}>{t("Save")}</button>
      </div>
    </form>
  </div>;

  return <div className="workspace proxy-page" hidden={!active}>
    {store ? store(tools) : <>
      {/* Local mode: one NobleProxy card, worded for what the page shows right now. */}
      {profilesWithoutProxy > 0
        ? <ProxyProviderOffer placement="proxies-no-proxy" missing={profilesWithoutProxy} />
        : <ProxyProviderOffer placement={hasFailedChecks ? "proxies-check-failed" : "proxies-check"} replacement={hasFailedChecks} />}
      {tools}
    </>}
    {dialog}
    {addDialog}
    {linkDialog}
  </div>;
}
