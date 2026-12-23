const t = (key: string) => key;

import { afterEach, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { I18nProvider } from "./i18n.tsx";
import {
  ProxiesPage,
  PROXY_FILTERS,
  autoCheckDue,
  autoCheckHours,
  carryProxyChecks,
  filterProxyRows,
  mergeProxyCheckResult,
  newExitText,
  proxyAddress,
  proxyCheckTarget,
  proxyFilterCounts,
  proxyFolderRows,
  proxyProblemCount,
  proxyReplaceInput,
  proxyResultPage,
  proxyRowId,
  proxyRowProfileIds,
  proxyScope,
  readProxyProgress,
  requestProxyPreview,
  retryProxyProfileIds,
} from "./proxies.tsx";
import type { ProxyCheckView, ProxyProgressEvent, ProxyReplacementView } from "../proxy-tools-types.ts";
import { PROXY_SRC, proxyOfferUrl, type ProxySrc } from "./proxy-offer.tsx";
import { catalogs } from "./locales/registry.ts";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function check(status: ProxyCheckView["status"], ids: string[]): ProxyCheckView {
  return { key: ids.join("-"), proxy: "proxy.example:8080", profiles: ids.map((id) => ({ id, name: id, group: "Sales" })), status, checkedAt: 1 };
}

function replacement(status: ProxyReplacementView["status"], profileId?: string): ProxyReplacementView {
  return { index: 0, profileId, previousProxy: null, proxy: "proxy.example:8080", status };
}

function stream(records: unknown[], chunkSize = 7): Response {
  const bytes = new TextEncoder().encode(records.map((record) => JSON.stringify(record)).join("\n") + "\n");
  return new Response(new ReadableStream({ start(controller) {
    for (let i = 0; i < bytes.length; i += chunkSize) controller.enqueue(bytes.slice(i, i + chunkSize));
    controller.close();
  } }), { headers: { "content-type": "application/x-ndjson" } });
}

test("proxy scope selects complete folders, including ungrouped, independently of paging", () => {
  const groups = ["Sales", "", "Support", "Sales"];
  expect(proxyScope(false, groups)).toEqual({ groups: ["Sales", "", "Support"] });
  expect(proxyScope(true, groups)).toEqual({ all: true });
  expect(proxyScope(false, groups, ["p1", "p1", "p2"])).toEqual({ groups: ["Sales", "", "Support"], ids: ["p1", "p2"] });
  expect(groups).toEqual(["Sales", "", "Support", "Sales"]);
});

test("the folder chooser lists folders in tree order, and a search lists full paths", () => {
  const folders = [
    { name: "Zenith", parentName: null },
    { name: "Acme", parentName: null },
    { name: "Acme/X", parentName: "Acme", label: "X" },
    { name: "Acme/X/Warm", parentName: "Acme/X", label: "Warm" },
    { name: "Zenith/X", parentName: "Zenith", label: "X" },
  ];
  const names = ["Zenith/X", "Zenith", "", "Acme/X/Warm", "Acme", "Acme/X"];
  // Profiles without a folder come first; folders follow the sidebar order with their level.
  expect(proxyFolderRows(names, folders, "", "Ungrouped")).toEqual([
    { name: "", label: "Ungrouped", depth: 0 },
    { name: "Acme", label: "Acme", depth: 0 },
    { name: "Acme/X", label: "X", depth: 1 },
    { name: "Acme/X/Warm", label: "Warm", depth: 2 },
    { name: "Zenith", label: "Zenith", depth: 0 },
    { name: "Zenith/X", label: "X", depth: 1 },
  ]);
  // Two folders are named "X": a search tells them apart by path and drops the indent.
  expect(proxyFolderRows(names, folders, " x ", "Ungrouped")).toEqual([
    { name: "Acme/X", label: "Acme/X", depth: 0 },
    { name: "Acme/X/Warm", label: "Acme/X/Warm", depth: 0 },
    { name: "Zenith/X", label: "Zenith/X", depth: 0 },
  ]);
  expect(proxyFolderRows(names, folders, "ungrouped", "Ungrouped").map((row) => row.name)).toEqual([""]);
  // Local groups have no tree: they keep the given order.
  expect(proxyFolderRows(["Sales", "Support"], [], "", "Ungrouped").map((row) => [row.name, row.depth])).toEqual([["Sales", 0], ["Support", 0]]);
  expect(proxyFolderRows(names, folders, "nothing", "Ungrouped")).toEqual([]);
});

test("proxy result paging renders 50 of 8000 rows and clamps a stale page", () => {
  const rows = Array.from({ length: 8000 }, (_, id) => id);
  expect(proxyResultPage(rows, 0)).toMatchObject({ items: rows.slice(0, 50), page: 0, pages: 160, total: 8000 });
  expect(proxyResultPage(rows, 159).items).toEqual(rows.slice(7950));
  expect(proxyResultPage(rows.slice(0, 3), 159)).toMatchObject({ items: [0, 1, 2], page: 0, pages: 1 });
  expect(proxyResultPage([], 9)).toMatchObject({ items: [], page: 0, pages: 1, total: 0 });
});

test("retry results preserve profiles whose retry has not finished", () => {
  const original = [check("working", ["healthy"]), check("failed", ["p1", "p2"])];
  const next = mergeProxyCheckResult(original, check("working", ["p1"]));
  expect(next.map((row) => [row.status, row.profiles.map((profile) => profile.id)])).toEqual([
    ["working", ["healthy"]], ["failed", ["p2"]], ["working", ["p1"]],
  ]);
  expect(original[1]?.profiles.map((profile) => profile.id)).toEqual(["p1", "p2"]);
});

function listed(proxy: string | null, ids: string[], status: ProxyCheckView["status"] = "unchecked", extra: Partial<ProxyCheckView> = {}): ProxyCheckView {
  return { key: `k-${ids.join("-")}`, proxy, profiles: ids.map((id) => ({ id, name: `name-${id}`, group: id.startsWith("s") ? "Sales/EU" : "Ops" })), status, checkedAt: 1, ...extra };
}

test("a proxy row is named by its lowest profile ID, and a selection covers every profile of its rows", () => {
  const rows = [listed("http://a.example:80", ["p3", "p1", "p2"]), listed("http://b.example:80", ["s1"]), listed(null, ["p9"], "missing")];
  expect(rows.map(proxyRowId)).toEqual(["p1", "s1", "p9"]);
  expect(proxyRowProfileIds(rows, new Set(["p1", "p9"]))).toEqual(["p3", "p1", "p2", "p9"]);
  expect(proxyRowProfileIds(rows, new Set())).toEqual([]);
});

test("the proxy filters count each row once, and count a refused login as its own filter", () => {
  const rows = [
    listed("http://a.example:80", ["p1"], "working"), listed("http://b.example:80", ["p2"], "failed", { reason: "authentication_failed" }),
    listed("http://c.example:80", ["p3"], "failed", { reason: "timeout" }), listed("http://d.example:80", ["p4"], "unstable"),
    listed("http://e.example:80", ["p5"], "unavailable"), listed("http://f.example:80", ["p6"], "invalid"),
    listed("https://g.example:80", ["p7"], "unsupported"), listed("http://h.example:80", ["p8"]), listed(null, ["p9"], "missing"),
  ];
  const counts = proxyFilterCounts(rows);
  expect(counts).toEqual({ all: 9, working: 1, problem: 5, auth: 1, unchecked: 2, missing: 1, saved: 0 });
  expect(counts.working + counts.problem + counts.unchecked + counts.missing).toBe(counts.all);
  for (const filter of PROXY_FILTERS) expect(filterProxyRows(rows, filter, "", null)).toHaveLength(counts[filter]);
  expect(filterProxyRows(rows, "auth", "", null).map(proxyRowId)).toEqual(["p2"]);
});

const saved = (id: string, status: ProxyCheckView["status"] = "unchecked"): ProxyCheckView => ({ key: `pool:${id}`, proxy: `http://${id}.example:80`, profiles: [], pool: true, status, checkedAt: 1 });

test("a saved proxy with no profile is a row of its own: named by its key, counted by its status and under Not in use", () => {
  const rows = [listed("http://a.example:80", ["p1"], "working"), saved("s1", "working"), saved("s2", "failed"), saved("s3")];
  expect(rows.map(proxyRowId)).toEqual(["p1", "pool:s1", "pool:s2", "pool:s3"]);
  expect(proxyFilterCounts(rows)).toEqual({ all: 4, working: 2, problem: 1, auth: 0, unchecked: 1, missing: 0, saved: 3 });
  expect(filterProxyRows(rows, "saved", "", null).map(proxyRowId)).toEqual(["pool:s1", "pool:s2", "pool:s3"]);
  // A folder holds profiles, so it shows no saved proxy.
  expect(filterProxyRows(rows, "all", "", new Set(["Ops"])).map(proxyRowId)).toEqual(["p1"]);
  expect(proxyCheckTarget(rows)).toEqual({ ids: ["p1"], pool: ["pool:s1", "pool:s2", "pool:s3"] });
  expect(proxyCheckTarget([rows[2]!])).toEqual({ ids: [], pool: ["pool:s2"] });
  // A result for one saved proxy takes the place of that row only; a result for a profile keeps every saved row.
  const checked = mergeProxyCheckResult(rows, saved("s3", "working"));
  expect(checked.map((row) => [proxyRowId(row), row.status])).toEqual([["p1", "working"], ["pool:s1", "working"], ["pool:s2", "failed"], ["pool:s3", "working"]]);
  expect(mergeProxyCheckResult(rows, listed("http://a.example:80", ["p1"], "failed")).map(proxyRowId)).toEqual(["pool:s1", "pool:s2", "pool:s3", "p1"]);
  expect(carryProxyChecks([saved("s1", "unavailable")], [saved("s1"), saved("s9")]).map((row) => row.status)).toEqual(["unavailable", "unchecked"]);
});

test("the automatic check runs at the chosen number of hours, and Off stops it", () => {
  expect(autoCheckHours(null)).toBe(6);
  expect(["0", "1", "6", "24"].map(autoCheckHours)).toEqual([0, 1, 6, 24]);
  expect(["", "5", "x", "-1"].map(autoCheckHours)).toEqual([6, 6, 6, 6]);
  const hour = 3_600_000;
  // No run yet in this session: the first one is due at once.
  expect(autoCheckDue(6, 0, Date.now())).toBe(true);
  expect(autoCheckDue(6, 1000, 1000 + 6 * hour - 1)).toBe(false);
  expect(autoCheckDue(6, 1000, 1000 + 6 * hour)).toBe(true);
  expect(autoCheckDue(0, 0, 100 * hour)).toBe(false);
});

test("the proxy list sorts by address, searches address, exit IP and profile, and filters by folder", () => {
  const rows = [
    listed(null, ["p9"], "missing"), listed("http://10.0.0.9:80", ["p2"]), listed("socks5://10.0.0.10:80", ["s1"], "working", { ip: "203.0.113.7", country: "DE" }),
    listed("http://10.0.0.9:80", ["p1"]),
  ];
  // Numbers sort as numbers; the same address stays in row order; no proxy comes last.
  expect(filterProxyRows(rows, "all", "", null).map(proxyRowId)).toEqual(["p1", "p2", "s1", "p9"]);
  expect(filterProxyRows(rows, "all", "0.0.10", null).map(proxyRowId)).toEqual(["s1"]);
  expect(filterProxyRows(rows, "all", "203.0.113", null).map(proxyRowId)).toEqual(["s1"]);
  expect(filterProxyRows(rows, "all", " NAME-P9 ", null).map(proxyRowId)).toEqual(["p9"]);
  expect(filterProxyRows(rows, "all", "", new Set(["Sales/EU"])).map(proxyRowId)).toEqual(["s1"]);
  expect(filterProxyRows(rows, "all", "nothing", null)).toEqual([]);
  expect(proxyAddress("socks5://10.0.0.10:80")).toEqual({ type: "SOCKS5", address: "10.0.0.10:80" });
  expect(proxyAddress("10.0.0.10:80")).toEqual({ type: "", address: "10.0.0.10:80" });
});

test("a new listing keeps a check result only for a proxy that did not change", () => {
  const previous = [
    listed("http://a.example:80", ["p1", "p2"], "working", { ip: "203.0.113.7", country: "DE", checkedAt: 50 }),
    listed("http://b.example:80", ["p3"], "failed", { reason: "authentication_failed", checkedAt: 60 }),
    listed("http://c.example:80", ["p4"], "working", { checkedAt: 70 }), listed("http://d.example:80", ["p5"], "working", { checkedAt: 80 }),
  ];
  const next = carryProxyChecks(previous, [
    listed("http://a.example:80", ["p2", "p1"]),        // same proxy, same profiles
    listed("http://new.example:80", ["p3"]),            // replaced
    listed("http://c.example:80", ["p4", "p6"]),        // one more profile uses it
    listed("http://d.example:80", ["p5"]),              // same address, but the profile was changed (new login)
    listed(null, ["p7"], "missing"),
  ], new Set(["p5"]));
  expect(next.map((row) => [row.status, row.checkedAt])).toEqual([["working", 50], ["unchecked", 1], ["unchecked", 1], ["unchecked", 1], ["missing", 1]]);
  expect(next[0]).toMatchObject({ ip: "203.0.113.7", country: "DE", key: "k-p2-p1" });
});

test("Replace sends only the chosen profiles, with the method the user picked", () => {
  expect(proxyReplaceInput("each", ["p1", "p1", "p2"], "a:1", 3)).toEqual({ scope: { all: true, ids: ["p1", "p2"] }, mode: "list", input: "a:1", keepSharing: true });
  expect(proxyReplaceInput("spread", ["p1"], "a:1", 3)).toEqual({ scope: { all: true, ids: ["p1"] }, mode: "list", input: "a:1", profilesPerProxy: 3 });
  expect(proxyReplaceInput("oldProxy", ["p1"], "oldProxy,newProxy", 3)).toEqual({ scope: { all: true, ids: ["p1"] }, mode: "oldProxy", input: "oldProxy,newProxy" });
  expect(proxyReplaceInput("profileId", ["p1"], "x", 1).mode).toBe("profileId");
  // Saved proxies take the place of the pasted text, for the list methods only.
  expect(proxyReplaceInput("each", ["p1"], "ignored", 1, true)).toEqual({ scope: { all: true, ids: ["p1"] }, mode: "list", input: "", pool: true, keepSharing: true });
  expect(proxyReplaceInput("spread", ["p1"], "ignored", 2, true)).toEqual({ scope: { all: true, ids: ["p1"] }, mode: "list", input: "", pool: true, profilesPerProxy: 2 });
  expect(proxyReplaceInput("oldProxy", ["p1"], "oldProxy,newProxy", 1, true)).toEqual({ scope: { all: true, ids: ["p1"] }, mode: "oldProxy", input: "oldProxy,newProxy" });
});

test("replacement retry excludes successful, unchanged, and unmatched rows", () => {
  expect(retryProxyProfileIds([
    replacement("updated", "p1"), replacement("unchanged", "p2"), replacement("ready", "p3"),
    replacement("skipped", "p4"), replacement("failed", "p5"), replacement("failed", "p4"), replacement("missing"),
  ])).toEqual(["p4", "p5"]);
});

test("proxy preview sends a same-origin JSON request and preserves its abort signal", async () => {
  let request: { url: unknown; init?: RequestInit } | undefined;
  globalThis.fetch = (async (url, init) => {
    request = { url, init };
    return Response.json({ ok: true, previewId: "preview-1", rows: [], unusedProxies: 0 });
  }) as typeof fetch;
  const controller = new AbortController();
  const input = { scope: { groups: ["Sales"] }, mode: "list" as const, input: "proxy.example:8080:user:private" };
  expect(await requestProxyPreview(input, t, controller.signal)).toMatchObject({ previewId: "preview-1" });
  expect(request?.url).toBe("/ui/api/proxies/preview");
  expect(request?.init?.method).toBe("POST");
  expect(request?.init?.signal).toBe(controller.signal);
  expect(new Headers(request?.init?.headers).get("Content-Type")).toBe("application/json");
  expect(JSON.parse(String(request?.init?.body))).toEqual(input);
});

test("preview errors and malformed results never repeat input credentials", async () => {
  for (const response of [
    Response.json({ error: "private-password" }, { status: 400 }),
    Response.json({ ok: true, rows: [], unusedProxies: 0 }),
    new Response("private-password", { headers: { "content-type": "text/html" } }),
  ]) {
    globalThis.fetch = (async () => response) as unknown as typeof fetch;
    const error = await requestProxyPreview({ scope: { all: true }, mode: "list", input: "private-password" }, t).catch((value) => value);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).not.toContain("private-password");
  }
});

test("proxy progress reads split UTF-8 records and requires a completed stream", async () => {
  const records: ProxyProgressEvent[] = [
    { type: "progress", phase: "checking", completed: 0, total: 1 },
    { type: "summary", selectedProfiles: 2, uniqueProxies: 1, duplicatesSkipped: 1 },
    { type: "check", row: { ...check("working", ["p1", "p2"]), profiles: [{ id: "p1", name: "例", group: "Sales" }] } },
    { type: "done" },
  ];
  const seen: ProxyProgressEvent[] = [];
  await readProxyProgress(stream(records, 1), (record) => seen.push(record), t);
  expect(seen).toEqual(records);
});

test("proxy progress rejects missing completion, broken JSON, wrong types, and server errors", async () => {
  const responses = [
    stream([{ type: "progress", phase: "checking", completed: 1, total: 2 }]),
    new Response('{"type":"check"', { headers: { "content-type": "application/x-ndjson" } }),
    stream([{ type: "unknown" }, { type: "done" }]),
    stream([{ type: "check" }, { type: "done" }]),
    stream([{ type: "error", error: "user:private-password@proxy.example" }]),
    new Response("private-password", { status: 503 }),
    Response.json({ ok: true }),
  ];
  for (const response of responses) {
    const error = await readProxyProgress(response, () => {}, t).catch((value) => value);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).not.toContain("private-password");
  }
});

test("cancelling progress cancels the reader and cannot report completion", async () => {
  let cancelled = false;
  const controller = new AbortController();
  const response = new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { "content-type": "application/x-ndjson" } });
  const pending = readProxyProgress(response, () => {}, t, controller.signal);
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect(cancelled).toBe(true);
});

test("the proxy page remains mounted but hidden when navigation changes", () => {
  const html = renderToStaticMarkup(createElement(I18nProvider, null, createElement(ProxiesPage, { active: false, groups: ["Sales", ""], onChanged: async () => {} })));
  expect(html).toContain('hidden=""');
  // The list and its filters are there; the Replace dialog is not open.
  expect(html).toContain('class="tools-panel proxy-list"');
  expect(html).toContain('aria-pressed="true" class="active none">All');
  expect(html).not.toContain('type="file"');
  expect(html).not.toContain('role="dialog"');
});

test("the desktop shell accepts every proxy offer link the dashboard can build", async () => {
  // The shell opens an outside link only when proxy_offer_url() in src-tauri/src/lib.rs accepts it.
  const shell = await Bun.file(new URL("../src-tauri/src/lib.rs", import.meta.url)).text();
  expect(shell).toContain('url.strip_prefix("https://nobleproxy.com/t/aliasmode?")');
  expect(shell).toContain('matches!(key, "src" | "qty" | "lang")');
  const accepted = /^https:\/\/nobleproxy\.com\/t\/aliasmode\?(?:src|qty|lang)=[A-Za-z0-9-]{1,32}(?:&(?:src|qty|lang)=[A-Za-z0-9-]{1,32})*$/;

  const sources = await Promise.all(
    ["app.tsx", "proxies.tsx", "proxy-offer.tsx"].map((file) => Bun.file(new URL(`./${file}`, import.meta.url)).text()),
  );
  const placements = new Set<ProxySrc>();
  for (const match of sources.join("\n").matchAll(/placement=("[^"]+"|\{[^}]+\})|proxyOfferUrl\(("[^"]+")/g)) {
    for (const literal of (match[1] ?? match[2])!.matchAll(/"([^"]+)"/g)) placements.add(literal[1] as ProxySrc);
  }
  expect(placements.size).toBeGreaterThan(4);
  for (const placement of placements) {
    expect(PROXY_SRC).toContain(placement);
    for (const language of Object.keys(catalogs)) {
      for (const quantity of [0, 1, 1000]) expect(proxyOfferUrl(placement, language, quantity)).toMatch(accepted);
    }
  }
});

test("the Proxies item counts a failed proxy once for all the profiles that share it, and each proxy the app could not read", () => {
  const health = {
    p1: { status: "failed" as const, proxy: "aaa", checkedAt: 1 }, p2: { status: "failed" as const, proxy: "aaa", checkedAt: 1 },
    p3: { status: "unstable" as const, proxy: "bbb", checkedAt: 1 }, gone: { status: "failed" as const, proxy: "ccc", checkedAt: 1 },
  };
  const profiles = [{ id: "p1" }, { id: "p2" }, { id: "p3" }, { id: "p4" }, { id: "p5", proxyError: "bad port" }, { id: "p6", proxyError: "bad host" }];
  expect(proxyProblemCount(profiles, health)).toBe(4);
  expect(proxyProblemCount(profiles, {})).toBe(2);
  expect(proxyProblemCount([], health)).toBe(0);
});

test("Change IP on a proxy the app cannot check says only that the link was opened", () => {
  const row = { key: "r", proxy: "https://proxy.example:8443", status: "unsupported" as const, profiles: [] };
  expect(newExitText(row as any, t)).toEqual({ text: "The link was opened." });
  expect(newExitText({ ...row, status: "failed" } as any, t).problems).toBe(true);
});
