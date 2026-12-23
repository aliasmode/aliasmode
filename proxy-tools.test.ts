import { afterEach, expect, test } from "bun:test";
import { ProfileStore } from "./store.ts";
import { buildNewProfile } from "./create.ts";
import { handleUiRequest, type UiRuntimeOptions } from "./ui.ts";
import { CloudApiError } from "./cloud-client.ts";
import type { Launcher } from "./launcher.ts";
import type { ProxyPreview, ProxyProgressEvent } from "./proxy-tools-types.ts";

const stores: ProfileStore[] = [];
afterEach(() => { for (const store of stores.splice(0)) store.close(); });
const proxy = { type: "http" as const, host: "old.example", port: "8080", user: "test-user", pass: "test-private-proxy" };
function setup(ids = ["p1", "p2"]) {
  const store = new ProfileStore(":memory:"); stores.push(store);
  for (const id of ids) store.upsertProfile({ ...buildNewProfile({ name: id, group: "folder", proxy }, () => false), id });
  const blocked = new Set<string>();
  const launcher = { cacheCleanupSettled: async () => {}, profileDeletionBlocked: (id: string) => blocked.has(id) } as unknown as Launcher;
  const options: UiRuntimeOptions = { timezoneFetch: async () => new Response('{"status":"success","timezone":"Europe/London"}') };
  const request = (action: string, body: unknown, extra: UiRuntimeOptions = options, headers = { "Content-Type": "application/json" }) =>
    handleUiRequest(new Request(`http://localhost/ui/api/proxies/${action}`, { method: "POST", headers, body: JSON.stringify(body) }), launcher, store, null, extra).then((r) => r!);
  const preview = async () => (await request("preview", { scope: { all: true }, mode: "list", input: "new.example:9000\nnew.example:9001" })).json() as Promise<ProxyPreview>;
  return { store, launcher, blocked, options, request, preview };
}
async function events(response: Response): Promise<ProxyProgressEvent[]> {
  return (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
}

test("preview changes nothing; apply changes only the reviewed proxies and retains sessions", async () => {
  const { store, request, preview } = setup();
  store.saveSessionBundle("p1", "saved-session");
  const before = store.getProfile("p1")!;
  const result = await preview();
  expect(store.getProfile("p1")).toEqual(before);
  expect(JSON.stringify(result)).not.toContain("test-private-proxy");
  expect(result.rows.every((r) => r.status === "ready")).toBe(true);
  const output = await events(await request("apply", { previewId: result.previewId }));
  expect(output.at(-1)).toEqual({ type: "done" });
  expect(output.filter((e) => e.type === "replacement").map((e) => e.row.status)).toEqual(["updated", "updated"]);
  const after = store.getProfile("p1")!;
  expect(after.proxy!.host).toBe("new.example");
  expect(after.fingerprintSeed).toBe(before.fingerprintSeed);
  expect(after.cookies).toEqual(before.cookies);
  expect(store.getSessionBundle("p1")).toBe("saved-session");
});

test("stale and running rows are skipped independently; failed-only retry requires a new preview", async () => {
  const { store, request, preview, blocked } = setup();
  const result = await preview();
  const changed = store.getProfile("p1")!;
  changed.proxy = { ...proxy, port: "9999" }; store.upsertProfile(changed);
  blocked.add("p2");
  const output = await events(await request("apply", { previewId: result.previewId }));
  expect(output.filter((e) => e.type === "replacement").map((e) => e.row.code)).toEqual(["version_conflict", "profile_open"]);
  blocked.clear();
  const retried = await (await request("retry-preview", { previewId: result.previewId, ids: ["p2"] })).json();
  expect(retried.previewId).not.toBe(result.previewId);
  expect(retried.rows.map((r: any) => r.profileId)).toEqual(["p2"]);
  expect((await request("apply", { previewId: result.previewId })).status).toBe(409);
  await events(await request("apply", { previewId: retried.previewId }));
  expect(store.getProfile("p1")!.proxy!.port).toBe("9999");
  expect(store.getProfile("p2")!.proxy!.port).toBe("9001");
});

test("bulk replacements keep a language the user set", async () => {
  const { store, request, preview, options } = setup(["p1"]);
  const before = store.getProfile("p1")!;
  before.timezone = "America/Los_Angeles";
  before.locale = "en-GB";
  store.upsertProfile(before);
  options.timezoneFetch = async () => new Response('{"status":"success","timezone":"Europe/Paris"}');
  const result = await preview();
  await events(await request("apply", { previewId: result.previewId }));
  expect(store.getProfile("p1")).toMatchObject({ timezone: "Europe/Paris", locale: "en-GB" });
});

test("bulk replacements set the new proxy's timezone and language and keep the saved ones when the lookup fails", async () => {
  for (const [body, timezone, locale] of [['{"status":"success","timezone":"Europe/Paris"}', "Europe/Paris", "fr-FR"], ["{}", "America/Los_Angeles", "en-US"]] as const) {
    const { store, request, preview, options } = setup(["p1"]);
    const before = store.getProfile("p1")!;
    before.timezone = "America/Los_Angeles";
    before.locale = "en-US";
    store.upsertProfile(before);
    options.timezoneFetch = async () => new Response(body);
    const result = await preview();
    const output = await events(await request("apply", { previewId: result.previewId }));
    expect(output.find((e) => e.type === "replacement")?.row.status).toBe("updated");
    expect(store.getProfile("p1")!.proxy!.host).toBe("new.example");
    expect(store.getProfile("p1")!.timezone).toBe(timezone);
    expect(store.getProfile("p1")!.locale).toBe(locale);
  }
});

test("a profile starting while timezone lookup runs is never changed", async () => {
  const { store, request, preview, blocked, options } = setup(["p1"]);
  options.timezoneFetch = async () => { blocked.add("p1"); return new Response("{}"); };
  const result = await preview();
  const output = await events(await request("apply", { previewId: result.previewId }));
  expect(output.find((e) => e.type === "replacement")?.row.code).toBe("profile_open");
  expect(store.getProfile("p1")!.proxy!.host).toBe("old.example");
});

test("bulk checks stream redacted deduplicated results without opening a browser", async () => {
  const { request, options } = setup();
  let calls = 0;
  options.proxyCheck = async () => { calls++; return { status: "working", attempts: 3, successes: 3 }; };
  const result = await request("check", { scope: { groups: ["folder"] } });
  expect(result.headers.get("cache-control")).toBe("no-store");
  const output = await events(result);
  expect(calls).toBe(1);
  expect(output).toContainEqual({ type: "summary", selectedProfiles: 2, uniqueProxies: 1, duplicatesSkipped: 1 });
  expect(output.at(-1)).toEqual({ type: "done" });
  expect(JSON.stringify(output)).not.toContain("test-private-proxy");
});

test("the proxy list streams unchecked rows and runs no check", async () => {
  const { request, options } = setup();
  let calls = 0;
  options.proxyCheck = async () => { calls++; return { status: "working", attempts: 3, successes: 3 }; };
  const output = await events(await request("list", { scope: { all: true } }));
  expect(calls).toBe(0);
  const rows = output.flatMap((event) => event.type === "check" ? [event.row] : []);
  expect(rows.map((row) => [row.status, row.proxy, row.profiles.map((item) => item.id)])).toEqual([["unchecked", "http://old.example:8080", ["p1", "p2"]]]);
  expect(output.at(-1)).toEqual({ type: "done" });
  expect(JSON.stringify(output)).not.toContain("test-private-proxy");
});

test("bulk routes enforce JSON origin checks and never use a remote launch cache", async () => {
  const { request, launcher, store } = setup();
  expect((await request("preview", {}, {}, { "Content-Type": "application/json", Origin: "https://other.example" } as any)).status).toBe(403);
  expect((await request("preview", {}, {}, { "Content-Type": "text/plain" })).status).toBe(415);
  const response = await handleUiRequest(new Request("http://localhost/ui/api/proxies/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"scope":{"all":true}}' }), launcher, store, {} as any);
  expect(response!.status).toBe(400);
});

function cloudOptions(overrides: Record<string, unknown> = {}): UiRuntimeOptions {
  return {
    cloudBrowser: {} as any,
    cloudConnection: {
      accountId: () => "account1",
      client: {
        status: async () => ({ account: { id: "account1" }, workspace: { id: "workspace1", role: "owner" } }),
        listProfileProxies: async () => ({ ok: true, profiles: [{ id: "p1", name: "p1", group: "folder", proxy, version: 5, permission: "edit", activeOpens: [] }] }),
        ...overrides,
      },
    } as any,
    proxyCheck: async () => ({ status: "working", attempts: 3, successes: 3 }),
  };
}

test("Cloud checks read one narrow inventory and never fetch full profiles", async () => {
  const { request } = setup();
  let inventories = 0;
  const options = cloudOptions({
    listProfileProxies: async () => { inventories++; return { ok: true, profiles: Array.from({ length: 8000 }, (_, i) => ({ id: `p${i}`, name: String(i), group: `folder${i % 9}`, proxy, version: 5, permission: "edit", activeOpens: [] })) }; },
    getProfile: () => { throw new Error("must not download sessions"); },
  });
  const output = await events(await request("check", { scope: { all: true } }, options));
  expect(inventories).toBe(1);
  expect(output).toContainEqual({ type: "summary", selectedProfiles: 8000, uniqueProxies: 1, duplicatesSkipped: 7999 });
  expect(output.at(-1)).toEqual({ type: "done" });
});

test("Cloud without the inventory endpoint does not fall back to local cached proxies", async () => {
  const { request } = setup();
  const output = await events(await request("check", { scope: { all: true } }, cloudOptions({
    listProfileProxies: async () => { throw new CloudApiError("not found", "profile_not_found", 404); },
  })));
  expect(output.some((e) => e.type === "error")).toBe(true);
  expect(output.some((e) => e.type === "check")).toBe(false);
  expect(output.some((e) => e.type === "done")).toBe(false);
});

test("Cloud apply preserves preview versions and row indexes across batches", async () => {
  const { request, store } = setup();
  const calls: any[] = [];
  const inventory = Array.from({ length: 35 }, (_, i) => ({ id: `cloud${String(i).padStart(2, "0")}`, name: String(i), group: "folder", proxy, version: i + 5, permission: "edit", activeOpens: [] }));
  const options = cloudOptions({
    listProfileProxies: async () => ({ ok: true, profiles: inventory }),
    replaceProfileProxies: async (input: any) => {
      calls.push(input);
      return { ok: true, dryRun: input.dryRun, missingUsernames: [], results: input.replacements.map((row: any, index: number) => ({
        index, profileId: row.profileId, currentVersion: row.expectedVersion, status: input.dryRun ? "ready" : "updated",
      })) };
    },
  });
  const preview = await (await request("preview", { scope: { all: true }, mode: "list", input: inventory.map(() => "new.example:9000").join("\n") }, options)).json();
  inventory[0]!.version++;
  const output = await events(await request("apply", { previewId: preview.previewId }, options));
  const rows = output.filter((e) => e.type === "replacement").map((e) => e.row);
  expect(rows).toHaveLength(35);
  expect(rows[0]).toMatchObject({ index: 0, status: "skipped", code: "version_conflict" });
  expect(rows.slice(1).every((r) => r.status === "updated")).toBe(true);
  expect(rows.map((r) => r.index)).toEqual(Array.from({ length: 35 }, (_, i) => i));
  expect(calls.map((c) => c.replacements.length)).toEqual([15, 15, 16, 16, 3, 3]);
  for (const call of calls) for (const row of call.replacements) {
    expect(row.expectedVersion).toBe(inventory.find((p) => p.id === row.profileId)!.version);
    expect(row.profileId).not.toBe("cloud00");
  }
  // A replaced profile's proxy marks are those of its new proxy at once.
  const assigned = store.listProxyCheckProfiles();
  expect(assigned.get("cloud01")).not.toBe(assigned.get("cloud00"));
});

test("repeating apply replays completed outcomes without writing twice", async () => {
  const { request, preview, options } = setup();
  let lookups = 0;
  options.timezoneFetch = async () => { lookups++; return new Response("{}"); };
  const result = await preview();
  await events(await request("apply", { previewId: result.previewId }));
  const before = lookups;
  const replay = await events(await request("apply", { previewId: result.previewId }));
  expect(replay.filter((e) => e.type === "replacement").map((e) => e.row.status)).toEqual(["updated", "updated"]);
  expect(lookups).toBe(before);
});

test("cancelled Cloud apply retains committed rows and resumes only pending assignments", async () => {
  const { request, store, launcher } = setup();
  const controller = new AbortController();
  const writes: string[] = [];
  const inventory = Array.from({ length: 20 }, (_, i) => ({ id: `cloud${String(i).padStart(2, "0")}`, name: String(i), group: "folder", proxy, version: 5, permission: "edit", activeOpens: [] }));
  const options = cloudOptions({
    listProfileProxies: async () => ({ ok: true, profiles: inventory }),
    replaceProfileProxies: async (input: any) => {
      if (!input.dryRun) { writes.push(...input.replacements.map((r: any) => r.profileId)); controller.abort(); }
      return { ok: true, dryRun: input.dryRun, missingUsernames: [], results: input.replacements.map((row: any, index: number) => ({
        index, profileId: row.profileId, currentVersion: 5, status: input.dryRun ? "ready" : "updated",
      })) };
    },
  });
  const preview = await (await request("preview", { scope: { all: true }, mode: "list", input: inventory.map(() => "new.example:9000").join("\n") }, options)).json();
  const cancelled = await handleUiRequest(new Request("http://localhost/ui/api/proxies/apply", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
    body: JSON.stringify({ previewId: preview.previewId }),
  }), launcher, store, null, options);
  await cancelled!.text();
  expect(writes).toHaveLength(16);
  const resumed = await events(await request("apply", { previewId: preview.previewId }, options));
  expect(resumed.filter((e) => e.type === "replacement").map((e) => e.row.status)).toEqual(Array(20).fill("updated"));
  expect(writes).toHaveLength(20);
  expect(new Set(writes).size).toBe(20);
});

test("failed retry previews show the current proxy and folder without changing assignments", async () => {
  const { request, preview, store } = setup();
  const result = await preview();
  store.upsertProfile({ ...store.getProfile("p1")!, name: "Renamed", group: "new folder", proxy: { ...proxy, host: "changed.example" } });
  await events(await request("apply", { previewId: result.previewId }));
  const retry = await (await request("retry-preview", { previewId: result.previewId, ids: ["p1"] })).json();
  expect(retry.rows).toHaveLength(1);
  expect(retry.rows[0]).toMatchObject({ name: "Renamed", group: "new folder", previousProxy: "http://changed.example:8080", proxy: "http://new.example:9000", status: "ready" });
  expect(store.getProfile("p1")!.proxy!.host).toBe("changed.example");
});

test("a different Cloud account cannot apply an earlier preview", async () => {
  const { request } = setup();
  const options = cloudOptions();
  const result = await (await request("preview", { scope: { all: true }, mode: "list", input: "new.example:9000" }, options)).json();
  (options.cloudConnection!.client as any).status = async () => ({ account: { id: "account2" }, workspace: { id: "workspace2" } });
  (options.cloudConnection as any).accountId = () => "account2";
  expect((await request("apply", { previewId: result.previewId }, options)).status).toBe(409);
});

const rowsOf = (output: ProxyProgressEvent[]) => output.flatMap((event) => event.type === "check" ? [event.row] : []);

test("a check result is kept: the next list shows it, and a new proxy starts unchecked", async () => {
  const { store, request, options, launcher } = setup();
  options.proxyCheck = async () => ({ status: "failed", attempts: 3, successes: 0, reason: "authentication_failed" });
  await events(await request("check", { scope: { all: true } }));
  const listed = rowsOf(await events(await request("list", { scope: { all: true } })));
  expect(listed.map((row) => [row.status, row.reason])).toEqual([["failed", "authentication_failed"]]);
  // The health view names the profiles and the proxy, never the address or the login.
  const health = await (await handleUiRequest(new Request("http://localhost/ui/api/proxy-health"), launcher, store, null, options))!.json();
  expect(Object.keys(health.profiles).sort()).toEqual(["p1", "p2"]);
  expect(health.profiles.p1).toMatchObject({ status: "failed", reason: "authentication_failed" });
  expect(health.profiles.p1.proxy).toBe(health.profiles.p2.proxy);
  expect(JSON.stringify(health)).not.toContain("old.example");
  expect(JSON.stringify(health)).not.toContain("test-private-proxy");
  // An answer that is not a result leaves the kept result as it is.
  options.proxyCheck = async () => { throw new Error("check service down"); };
  await events(await request("check", { scope: { all: true } }));
  expect(rowsOf(await events(await request("list", { scope: { all: true } })))[0]!.status).toBe("failed");
  const profile = store.getProfile("p1")!;
  store.upsertProfile({ ...profile, proxy: { ...proxy, host: "new.example" } });
  const after = rowsOf(await events(await request("list", { scope: { all: true } })));
  expect(after.map((row) => [row.proxy, row.status]).sort()).toEqual([["http://new.example:8080", "unchecked"], ["http://old.example:8080", "failed"]]);
  expect(Object.keys((await (await handleUiRequest(new Request("http://localhost/ui/api/proxy-health"), launcher, store, null, options))!.json()).profiles)).toEqual(["p2"]);
});

test("a background check leaves recent results alone and checks the rest", async () => {
  const { request, options } = setup();
  let calls = 0;
  options.proxyCheck = async () => { calls++; return { status: "working", attempts: 3, successes: 3, ip: "203.0.113.9", country: "US" }; };
  await events(await request("check", { scope: { all: true } }));
  expect(calls).toBe(1);
  const recent = rowsOf(await events(await request("check", { scope: { all: true }, olderThanMs: 3_600_000 })));
  expect(calls).toBe(1);
  expect(recent.map((row) => [row.status, row.ip, row.country])).toEqual([["working", "203.0.113.9", "US"]]);
  await events(await request("check", { scope: { all: true }, olderThanMs: 0 }));
  expect(calls).toBe(2);
  expect((await request("check", { scope: { all: true }, olderThanMs: "1" })).status).toBe(400);
});

test("saved proxies: added once, listed with no login, checked, handed to profiles best first, and gone from the spare list when used", async () => {
  const { store, request, options } = setup(["p1", "p2", "p3"]);
  const added = await (await request("pool-add", { input: "spare1.example:9000:u1:secret-one\nsocks5://u2:secret-two@spare2.example:1080\nspare1.example:9000:u1:secret-one\nold.example:8080:test-user:test-private-proxy\n::::\n" })).json();
  expect(added).toMatchObject({ ok: true, added: 2, skipped: 1, invalid: 1 });
  expect(added.keys).toHaveLength(2);
  expect((await (await request("pool-add", { input: "spare1.example:9000:u1:secret-one" })).json()).added).toBe(0);
  const listed = rowsOf(await events(await request("list", { scope: { all: true } })));
  const spare = listed.filter((row) => row.pool);
  expect(spare.map((row) => [row.proxy, row.status, row.profiles.length])).toEqual([["http://spare1.example:9000", "unchecked", 0], ["socks5://spare2.example:1080", "unchecked", 0]]);
  expect(spare.map((row) => row.key)).toEqual(added.keys);
  expect(JSON.stringify(listed)).not.toContain("secret-");
  // Only the asked saved proxy is checked; the second one fails, so the first is handed out first.
  const checked: string[] = [];
  options.proxyCheck = async (target) => { checked.push(target.host); return target.host === "spare1.example" ? { status: "failed", attempts: 3, successes: 0, reason: "timeout" } : { status: "working", attempts: 3, successes: 3 }; };
  await events(await request("check", { scope: { all: true, ids: [] }, pool: [added.keys[0]] }));
  expect(checked).toEqual(["spare1.example"]);
  await events(await request("check", { scope: { all: true, ids: [] }, pool: true }));
  expect(checked.sort()).toEqual(["spare1.example", "spare1.example", "spare2.example"]);
  const views = await (await request("pool-list", {})).json();
  expect(views.proxies.map((item: { proxy: string; status: string }) => [item.proxy, item.status])).toEqual([["socks5://spare2.example:1080", "working"]]);
  expect(JSON.stringify(views)).not.toContain("secret-");
  expect((await (await request("pool-take", { key: views.proxies[0].key })).json()).proxy).toMatchObject({ type: "socks5", host: "spare2.example", user: "u2", pass: "secret-two" });
  expect((await request("pool-take", { key: "pool:none" })).status).toBe(404);
  // A replacement from the saved proxies: the dead one is never used, so one proxy goes to the three profiles that share the old one.
  const preview = await (await request("preview", { scope: { all: true }, mode: "list", input: "", pool: true, keepSharing: true })).json() as ProxyPreview;
  expect(preview.rows.map((row) => [row.proxy, row.status])).toEqual(Array(3).fill(["socks5://spare2.example:1080", "ready"]));
  await events(await request("apply", { previewId: preview.previewId }));
  expect(store.getProfile("p1")!.proxy).toMatchObject({ host: "spare2.example", pass: "secret-two" });
  // A proxy that a profile has is offered to no other profile, also before the list is read again.
  expect((await (await request("pool-list", {})).json()).proxies).toEqual([]);
  expect(store.listPoolProxies().map((entry) => entry.proxy.host)).toEqual(["spare1.example"]);
  const after = rowsOf(await events(await request("list", { scope: { all: true } })));
  expect(after.filter((row) => row.pool).map((row) => row.proxy)).toEqual(["http://spare1.example:9000"]);
  expect(after.find((row) => !row.pool)!.status).toBe("working");
  expect((await (await request("pool-remove", { keys: [added.keys[0]] })).json()).removed).toBe(1);
  expect(rowsOf(await events(await request("list", { scope: { all: true } }))).some((row) => row.pool)).toBe(false);
  expect((await request("preview", { scope: { all: true }, mode: "list", input: "", pool: true })).status).toBe(400);
});

test("Cloud: a check alone is enough for the health view to name the profile", async () => {
  const { store, request, launcher } = setup([]);
  const options = cloudOptions();
  options.proxyCheck = async () => ({ status: "failed", attempts: 3, successes: 0, reason: "timeout" });
  await events(await request("check", { scope: { all: true } }, options));
  const health = await (await handleUiRequest(new Request("http://localhost/ui/api/proxy-health"), launcher, store, null, options))!.json();
  expect(health.profiles).toMatchObject({ p1: { status: "failed", reason: "timeout" } });
});

test("a check that finds another exit country marks the proxy and its profiles until the warning is dismissed", async () => {
  const { store, request, options, launcher } = setup();
  let country = "US", ip = "203.0.113.1";
  options.proxyCheck = async () => ({ status: "working", attempts: 3, successes: 3, ip, country, rotating: false });
  const health = async () => (await handleUiRequest(new Request("http://localhost/ui/api/proxy-health"), launcher, store, null, options))!.json();
  const [row] = rowsOf(await events(await request("check", { scope: { all: true } })));
  expect((await health()).marks).toEqual({});
  country = "DE"; ip = "203.0.113.2";
  await events(await request("check", { scope: { all: true } }));
  const marked = await health();
  expect(marked.marks).toEqual({ [row!.proxyId!]: { moved: { from: "US", to: "DE" } } });
  expect(marked.marked).toEqual({ p1: row!.proxyId, p2: row!.proxyId });
  expect((await request("dismiss-country", {})).status).toBe(400);
  expect((await request("dismiss-country", { proxyId: row!.proxyId })).status).toBe(200);
  expect((await health()).marks).toEqual({});
});

test("Change IP calls the saved link once, and no answer but the editor quotes it", async () => {
  const { store, request, options, launcher } = setup();
  options.proxyCheck = async () => ({ status: "working", attempts: 3, successes: 3, ip: "203.0.113.1", country: "US" });
  const id = rowsOf(await events(await request("check", { scope: { all: true } })))[0]!.proxyId!;
  let calls = 0, status = 200;
  const provider = Bun.serve({ port: 0, fetch: () => { calls++; return new Response("ok", { status }); } });
  const link = `http://127.0.0.1:${provider.port}/rotate?token=secret-token`;
  try {
    expect((await request("change-ip", { proxyId: id })).status).toBe(404);
    for (const url of ["ftp://provider.example/secret-token", "secret-token"]) {
      const rejected = await request("link-save", { proxyId: id, url });
      expect(rejected.status).toBe(400);
      expect(await rejected.text()).not.toContain("secret-token");
    }
    expect((await request("link-save", { proxyId: id, url: link })).status).toBe(200);
    expect(await (await request("link", { proxyId: id })).json()).toEqual({ ok: true, url: link });
    const health = await (await handleUiRequest(new Request("http://localhost/ui/api/proxy-health"), launcher, store, null, options))!.text();
    expect(JSON.parse(health).marks[id]).toEqual({ changeIp: true });
    expect(health).not.toContain("secret-token");
    expect(await (await request("change-ip", { proxyId: id })).json()).toEqual({ ok: true });
    expect(calls).toBe(1);
    status = 429;
    const refused = await request("change-ip", { proxyId: id });
    expect(await refused.json()).toEqual({ ok: false, error: "The change-IP link answered with an error", linkStatus: 429 });
    expect(calls).toBe(2);
    await provider.stop(true);
    const gone = await request("change-ip", { proxyId: id });
    expect(gone.status).toBe(502);
    expect(await gone.text()).not.toContain("secret-token");
    // A list keeps the link of a proxy that a profile has, and saving an empty one removes it.
    await events(await request("list", { scope: { all: true } }));
    expect(store.getProxyLink(id)).toBe(link);
    await request("link-save", { proxyId: id, url: "" });
    expect(store.listProxyLinkIds()).toEqual([]);
  } finally { await provider.stop(true); }
});

test("a change-IP link stays while a saved proxy or a profile, also one in Trash, has the proxy", async () => {
  const { store, request } = setup(["p1"]);
  const list = async () => { await events(await request("list", { scope: { all: true } })); };
  const [key] = (await (await request("pool-add", { input: "spare.example:9000:u:p" })).json()).keys as string[];
  const spare = key!.slice("pool:".length);
  const used = rowsOf(await events(await request("list", { scope: { all: true } }))).find((row) => !row.pool)!.proxyId!;
  for (const proxyId of [spare, used]) await request("link-save", { proxyId, url: "https://provider.example/rotate" });
  store.trashProfile("p1");
  await list();
  expect(store.listProxyLinkIds().sort()).toEqual([spare, used].sort());
  await request("pool-remove", { keys: [key] });
  expect(store.listProxyLinkIds()).toEqual([used]);
  store.deleteProfile("p1");
  await list();
  expect(store.listProxyLinkIds()).toEqual([]);
});

test("deleting a saved proxy keeps its link when a profile has the proxy now", async () => {
  const { store, request } = setup([]);
  const [key] = (await (await request("pool-add", { input: "old.example:8080:test-user:test-private-proxy" })).json()).keys as string[];
  await request("link-save", { proxyId: key!.slice("pool:".length), url: "https://provider.example/rotate" });
  store.upsertProfile({ ...buildNewProfile({ name: "p1", proxy }, () => false), id: "p1" });
  await request("pool-remove", { keys: [key] });
  expect(store.listProxyLinkIds()).toEqual([key!.slice("pool:".length)]);
});

test("Cloud: a change-IP link stays for a profile in Trash and goes when the profile is purged", async () => {
  const { store, request } = setup([]);
  const options = cloudOptions();
  const client = options.cloudConnection!.client as any;
  const listProxies = client.listProfileProxies.bind(client);
  let trashedAt: number | null = null, purged = false;
  client.listProfileProxies = async () => {
    const result = await listProxies();
    return { ...result, profiles: trashedAt === null ? result.profiles : [] };
  };
  client.listProfiles = async () => ({ ok: true, profiles: purged ? [] : [{ id: "p1", trashedAt }] });
  const list = async () => { await events(await request("list", { scope: { all: true } }, options)); };
  const id = rowsOf(await events(await request("list", { scope: { all: true } }, options)))[0]!.proxyId!;
  await request("link-save", { proxyId: id, url: "https://provider.example/rotate" }, options);
  trashedAt = 1;
  await list();
  await list();
  expect(store.listProxyLinkIds()).toEqual([id]);
  // A list on this computer alone says nothing about the proxies of the account.
  await events(await request("list", { scope: { all: true } }));
  expect(store.listProxyLinkIds()).toEqual([id]);
  purged = true;
  await list();
  expect(store.listProxyLinkIds()).toEqual([]);
});

test("Change IP sends the link's login as a header, only to the host of the link", async () => {
  const { store, request, options } = setup();
  options.proxyCheck = async () => ({ status: "working", attempts: 3, successes: 3 });
  const id = rowsOf(await events(await request("check", { scope: { all: true } })))[0]!.proxyId!;
  const seen: Array<[string, string | null]> = [];
  const other = Bun.serve({ port: 0, fetch: (req) => { seen.push(["other", req.headers.get("authorization")]); return new Response("ok"); } });
  const provider = Bun.serve({ port: 0, fetch: (req) => {
    seen.push([new URL(req.url).pathname, req.headers.get("authorization")]);
    return Response.redirect(`http://localhost:${other.port}/done`, 302);
  } });
  try {
    await request("link-save", { proxyId: id, url: `http://us%40er:p%3Ass%25%C3%A9@127.0.0.1:${provider.port}/rotate` });
    expect(await (await request("change-ip", { proxyId: id })).json()).toEqual({ ok: true });
    const login = `Basic ${Buffer.from("us@er:p:ss%é").toString("base64")}`;
    expect(seen).toEqual([["/rotate", login], ["other", null]]);
    await provider.stop(true);
    const failed = await (await request("change-ip", { proxyId: id })).text();
    expect(failed).not.toContain("p%3Ass");
    expect(failed).not.toContain("us%40er");
  } finally { await provider.stop(true); await other.stop(true); }
});
