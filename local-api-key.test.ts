import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runDiagnostics } from "./diagnose.ts";
import { buildNewProfile } from "./create.ts";
import { localApiHeaders, readLocalApiKey } from "./local-api-key.ts";
import { statePaths } from "./paths.ts";
import { ProfileStore } from "./store.ts";
import { serveAutomationApi, serveDashboard } from "./web.ts";

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step();
});

function setup(serve: typeof serveAutomationApi | typeof serveDashboard) {
  const root = mkdtempSync(join(tmpdir(), "aliasmode-local-api-key-"));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const paths = statePaths(root);
  const store = new ProfileStore(":memory:");
  cleanup.push(() => store.close());
  const server = serve({ port: 0, launcher: {} as any, store, paths, log: () => {} });
  cleanup.push(() => server.stop(true));
  const origin = `http://127.0.0.1:${server.port}`;
  return { paths, origin };
}

const ROUTES = ["/status", "/api/v1/status", "/api/v1/user/list", "/api/v1/group/list",
  "/api/v1/browser/start?user_id=x", "/api/v2/browser-profile/new-identity", "/api/v1/unknown"];

for (const [name, serve] of [["automation listener", serveAutomationApi], ["dashboard listener", serveDashboard]] as const) {
  test(`${name}: the Local API needs the key only while it is required, without a restart`, async () => {
    const { paths, origin } = setup(serve);
    // The app's own settings route lives on the dashboard; use one to drive both listeners.
    const dashboard = serveDashboard({ port: 0, launcher: {} as any, store: new ProfileStore(":memory:"), paths, log: () => {} });
    cleanup.push(() => dashboard.stop(true));
    const settings = async (change?: object) => (await fetch(`http://127.0.0.1:${dashboard.port}/ui/api/local-api-key`, change
      ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(change) }
      : undefined)).json() as Promise<{ required: boolean; key?: string }>;
    const status = async (authorization?: string) =>
      (await fetch(`${origin}/status`, { headers: authorization ? { authorization } : {} })).status;

    expect(await settings()).toMatchObject({ required: false });
    expect(await status()).toBe(200);
    expect(localApiHeaders(paths.localApiKey)).toEqual({});

    const { key } = await settings({ required: true });
    expect(Buffer.from(key!, "base64url").length).toBeGreaterThanOrEqual(16);
    if (process.platform !== "win32") expect(statSync(paths.localApiKey).mode & 0o777).toBe(0o600);
    for (const route of ROUTES) {
      for (const headers of [{}, { authorization: "Bearer wrong" }, { authorization: key! }] as Record<string, string>[]) {
        const response = await fetch(origin + route, { headers });
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ code: -1, msg: "missing or wrong API key", data: {} });
      }
    }
    expect(await status(`Bearer ${key}`)).toBe(200);
    expect((await fetch(`${origin}/api/v1/user/list`, { headers: localApiHeaders(paths.localApiKey) })).status).toBe(200);

    const next = (await settings({ newKey: true })).key!;
    expect(next).not.toBe(key);
    expect(await status(`Bearer ${key}`)).toBe(401);
    expect(await status(`Bearer ${next}`)).toBe(200);

    await settings({ required: false });
    expect(await status()).toBe(200);
    // Turning it on again keeps the key, so set-up clients keep working.
    expect((await settings({ required: true })).key).toBe(next);
    expect(readLocalApiKey(paths.localApiKey)).toEqual({ required: true, key: next });
  });
}

test("diagnose sends the key with its API calls", async () => {
  const seen: (string | null)[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).startsWith("http://aliasmode.invalid/")) seen.push(new Headers(init?.headers).get("authorization"));
    return Response.json({ code: -1, msg: "no browser in this test", data: {} });
  }) as typeof fetch;
  cleanup.push(() => { globalThis.fetch = real; });
  const profile = buildNewProfile({ chromiumRuntime: "cloakbrowser", name: "diagnose" }, () => false);
  await runDiagnostics({ baseUrl: "http://aliasmode.invalid", headers: { authorization: "Bearer k" }, profiles: [profile], log: () => {} });
  expect(seen.length).toBeGreaterThan(0);
  expect(new Set(seen)).toEqual(new Set(["Bearer k"]));
});
