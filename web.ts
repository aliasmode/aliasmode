/**
 * Dashboard + API server. Serves the Phase A web UI at "/" and routes
 * `/ui/api/*` to the dashboard API, with the AdsPower-compatible API
 * (handleRequest) as the fallback — so automation `/api/v1|v2/*` calls are
 * unaffected. The HTML import lives only here so unit tests (which import
 * server.ts / ui.ts) never trigger React bundling.
 */

import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import trayPanel from "./web/tray-panel.html";
import index from "./web/index.html";
import { profileDisplayNo, type Launcher } from "./launcher.ts";
import type { ProfileStore } from "./store.ts";
import type { RemoteCoordinator } from "./remote.ts";
import type { AppConfigStore } from "./app-config.ts";
import type { CloudAuthRuntime } from "./cloud-auth.ts";
import type { CloudConnectionRuntime } from "./cloud-connection.ts";
import type { CloudBrowserLifecycle } from "./cloud-browser.ts";
import { helperEnvironment, type McpTunnelLifecycle } from "./mcp-tunnel.ts";
import type { PendingSyncRuntime } from "./pending-sync.ts";
import type { StatePaths } from "./paths.ts";
import type { StorageRuntimeContext } from "./storage-location.ts";
import {
  handleRequest,
  handleRemoteBrowserControl,
  handleCloudBrowserControl,
  handleNewIdentityRequest,
  handleAutomationHealthSnapshot,
  isAdsPowerBrowserControl,
  isLoopbackAddress,
  type BrowserLifecycleContext,
} from "./server.ts";
import { handleUiRequest, type UiHealthMetadata } from "./ui.ts";
import { ScriptLibrary, ScriptSupervisor, prefetchPythonFor } from "./scripts.ts";
import { Scheduler } from "./scheduler.ts";
import { Synchronizer } from "./synchronizer.ts";
import { AgentRunner, InProcessToolSession, McpHelperSession, cloudChat, ownModelChat, ownModelList, spawnMcpHelper } from "./agent-runner.ts";
import { handleTrashRequest } from "./trash.ts";
import { PythonRuntime } from "./python-runtime.ts";
import { resolvePlaywrightRuntime } from "./playwright-runtime.ts";

import { exitLocationForEdit, handleUserApi, profileWithEdits, type ProfileRoster } from "./adspower-users.ts";
import { decodePortableProfile } from "./portable-profile.ts";
import { localeAfterProxyExit } from "./profile-locale.ts";
import { proxyUrl } from "./proxy.ts";
import { CloudProfileEditor } from "./cloud-profile-editor.ts";
import { localApiKeyRejection } from "./local-api-key.ts";
import {
  AGENT_CONTROL_MAX_MESSAGE_BYTES,
  AGENT_CONTROL_PATH,
  AGENT_CONTROL_PROTOCOL,
  AgentControlHub,
  type AgentControlDeps,
  type AgentControlSession,
  validAgentAuthorization,
} from "./agent-control.ts";
import {
  LifecycleAdmissionController,
  dispatchWithLifecycleAdmission,
  type LifecycleAdmissionOptions,
} from "./lifecycle-admission.ts";
import { BACKGROUND_HEADER, LifecycleTickets, TICKET_PATH } from "./lifecycle-ticket.ts";

export interface DashboardServerOptions {
  launcher: Launcher;
  store: ProfileStore;
  /** When set, the dashboard routes profiles/open/close/import/move via the hub. */
  remote?: RemoteCoordinator | null;
  appConfig?: AppConfigStore;
  paths?: StatePaths;
  storage?: StorageRuntimeContext;
  defaultCloudUrl?: string;
  cloudAuth?: CloudAuthRuntime;
  cloudConnection?: CloudConnectionRuntime;
  pendingSync?: PendingSyncRuntime;
  cloudBrowser?: CloudBrowserLifecycle;
  mcpTunnel?: McpTunnelLifecycle;
  port?: number;
  /**
   * Bind address. Loopback only by default — the dashboard is unauthenticated
   * (the API's key is optional) and can start/stop browsers, so it must not be reachable
   * from other hosts. Remote access is Phase B (VPS behind Tailscale + auth).
   */
  hostname?: string;
  log?: (msg: string) => void;
  lifecycleAdmissionOptions?: LifecycleAdmissionOptions;
  lifecycleAdmission?: LifecycleAdmissionController;
  health?: UiHealthMetadata | null;
  /** Desktop-generated nonce used by the installed agent adapter. */
  agentNonce?: string;
  /** True while a script run uses the profile; the desktop automation API asks the dashboard's runner. */
  scriptBusy?: (profileId: string) => boolean;
}

type AgentSocketData = {
  session: AgentControlSession;
};

function escapeHtml(s: unknown): string {
  return String(s ?? "").replace(/[&<>"]/g, (c) => (({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }) as Record<string, string>)[c]!);
}

/**
 * AdsPower-style identity card for one profile: Name / Profile-No / Group / Platform /
 * Proxy and stored identity data only. This page never makes an egress lookup:
 * the operator can use the dashboard's explicit proxy check when needed.
 */
function renderProfileCard(store: ProfileStore, id: string): Response {
  const p = store.getProfile(id);
  if (!p) return new Response("unknown profile", { status: 404, headers: { "content-type": "text/plain" } });
  const engine = typeof p === "object" && "engine" in p && p.engine === "firefox" ? "firefox" : "chromium";
  // Named as in the dashboard.
  const browser = engine === "firefox" ? "AliasMode Firefox" : p.chromiumRuntime ? "AliasMode Chromium" : "CloakBrowser";
  const capabilities = engine === "firefox"
    ? "Native Firefox profile · Playwright, MCP, and Firefox add-ons"
    : "CDP, PDF, and Chrome extensions";
  // Same number the browser window title and identity bookmark show: the
  // operator's custom NO. first, the store serial as fallback.
  const no = profileDisplayNo(p.customNo, store.getSerial(id)) ?? "?";
  const proxy = p.proxy ? `${p.proxy.type}://${p.proxy.host}:${p.proxy.port}` : "none";
  const title = `${p.name || "profile"} · #${no}`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  body{font-family:'Segoe UI',system-ui,sans-serif;margin:0;background:#0f172a;color:#e2e8f0}
  .hero{background:linear-gradient(135deg,#1d4ed8,#2563eb);padding:26px;text-align:center}
  .browser{font-size:22px;font-weight:700;letter-spacing:.5px} .capabilities{opacity:.9;margin-top:4px}
  .card{max-width:640px;margin:22px auto;background:#1e293b;border-radius:12px;overflow:hidden;box-shadow:0 10px 30px rgba(0,0,0,.3)}
  h2{padding:16px 20px 6px;margin:0;font-size:15px;letter-spacing:.5px;opacity:.6;text-transform:uppercase}
  .row{display:flex;justify-content:space-between;gap:16px;padding:13px 20px;border-top:1px solid #334155}
  .k{opacity:.65} .v{font-weight:600;text-align:right;word-break:break-all}
</style></head>
<body>
  <div class="hero"><div class="browser">${escapeHtml(browser)}</div><div class="capabilities">${escapeHtml(capabilities)}</div></div>
  <div class="card">
    <h2>Account</h2>
    <div class="row"><span class="k">Name</span><span class="v">${escapeHtml(p.name)}</span></div>
    <div class="row"><span class="k">Profile No / ID</span><span class="v">${escapeHtml(no)} / ${escapeHtml(id)}</span></div>
    <div class="row"><span class="k">Group</span><span class="v">${escapeHtml(p.group) || "—"}</span></div>
    <div class="row"><span class="k">Platform</span><span class="v">${escapeHtml(p.platform) || "—"}</span></div>
    <div class="row"><span class="k">Browser</span><span class="v">${escapeHtml(browser)}</span></div>
    <div class="row"><span class="k">Timezone</span><span class="v">${escapeHtml(p.timezone) || "—"}</span></div>
    <div class="row"><span class="k">Proxy</span><span class="v">${escapeHtml(proxy)}</span></div>
  </div>
</body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

function cloudAutomationError(req: Request, opts: DashboardServerOptions): Response | null {
  if (opts.appConfig?.read().mode !== "cloud" || opts.remote) return null;
  const pathname = new URL(req.url).pathname;
  if (
    opts.cloudBrowser &&
    (pathname === "/api/v1/status" || pathname === "/status" || isAdsPowerBrowserControl(pathname) ||
      pathname === "/api/v2/browser-profile/new-identity" || isCloudProfileRoute(req))
  ) {
    return null;
  }
  return Response.json(
    { ok: false, error: "AliasMode Cloud does not expose this local API route" },
    { status: 503 },
  );
}

function automationHealthResponse(
  req: Request,
  clientAddress: string | undefined,
  remote: RemoteCoordinator | null | undefined,
): Response | Promise<Response> | null {
  if (new URL(req.url).pathname !== "/api/xactions/health-snapshot") return null;
  if (!isLoopbackAddress(clientAddress)) {
    return Response.json({ ok: false, error: "loopback access only" }, { status: 403 });
  }
  if (!remote) {
    return Response.json({ ok: false, error: "remote hub is not configured" }, { status: 503 });
  }
  return handleAutomationHealthSnapshot(req, remote);
}

/** AdsPower list/create/update routes backed by Cloud folders and profiles. */
function isCloudProfileRoute(req: Request): boolean {
  const pathname = new URL(req.url).pathname;
  return (req.method === "GET" && (pathname === "/api/v1/group/list" || pathname === "/api/v1/user/list")) ||
    (req.method === "POST" && (pathname === "/api/v1/group/create" || pathname === "/api/v1/user/create" ||
      pathname === "/api/v1/user/update"));
}

async function handleAutomationRequest(
  req: Request,
  opts: DashboardServerOptions,
  lifecycle: BrowserLifecycleContext,
): Promise<Response> {
  const { launcher, store } = opts;
  if (!opts.remote && opts.cloudBrowser && isCloudProfileRoute(req)) {
    const cloudBrowser = opts.cloudBrowser;
    try {
      const listGroups = async () => {
        if (!opts.cloudConnection) throw new Error("Cloud connection is unavailable");
        const { folders } = await opts.cloudConnection.client.listFolders();
        return folders.filter((folder) => folder.archivedAt === null).map((folder) => folder.name);
      };
      const roster: ProfileRoster = {
        listProfiles: async () => (await cloudBrowser.listRoster()).profiles,
        listGroups,
        createGroup: async (name) => {
          if (!(await listGroups()).includes(name)) await opts.cloudConnection!.client.createFolder(name);
        },
        createProfile: (profile) => cloudBrowser.create(profile),
        // Same paths as the Edit dialog: a profile open on this device is edited
        // live and its session sync carries the change; a closed one is saved to Cloud.
        updateProfile: async (id, edits) => {
          if (cloudBrowser.canEditLive?.(id) === true) {
            const live = store.getProfile(id);
            if (!live) throw new Error(`no such profile: ${id}`);
            const exit = await exitLocationForEdit(live, edits);
            const next = profileWithEdits(live, edits, exit?.timezone ?? null);
            if (exit) next.locale = localeAfterProxyExit(live, exit);
            if (!(await cloudBrowser.commitLiveEdit?.(next))) {
              throw new Error("the browser just closed; retry the update");
            }
            return;
          }
          if (!opts.cloudConnection) throw new Error("Cloud connection is unavailable");
          const editor = new CloudProfileEditor(opts.cloudConnection.client, store);
          const { expectedVersion } = await editor.get(id);
          // The Cloud editor takes the Edit dialog's proxy text and looks up the new proxy's timezone.
          const { proxy, ...set } = edits;
          await editor.save(id, expectedVersion, "proxy" in edits ? { ...set, proxy: proxy ? proxyUrl(proxy) : "" } : set);
        },
      };
      const users = await handleUserApi(req, launcher, store, null, undefined, roster);
      if (users) return users;
    } catch (error) {
      return Response.json({ code: -1, msg: error instanceof Error ? error.message : String(error), data: {} });
    }
  }
  const users = await handleUserApi(req, launcher, store, opts.remote);
  if (users) return users;
  const pathname = new URL(req.url).pathname;
  if (pathname === "/api/v2/browser-profile/new-identity") {
    return handleNewIdentityRequest(req, {
      launcher, store, remote: opts.remote,
      cloudBrowser: opts.cloudBrowser,
      cloudClient: opts.cloudConnection?.client,
      scriptBusy: opts.scriptBusy,
    });
  }
  if (opts.remote && isAdsPowerBrowserControl(pathname)) {
    return handleRemoteBrowserControl(req, opts.remote, launcher, store, lifecycle);
  }
  if (opts.cloudBrowser && isAdsPowerBrowserControl(pathname)) {
    return handleCloudBrowserControl(req, opts.cloudBrowser, launcher, store, lifecycle);
  }
  return handleRequest(req, launcher, store, lifecycle);
}

export function serveAutomationApi(opts: Omit<DashboardServerOptions, "hostname">) {
  const { port = 50400 } = opts;
  const hostname = "127.0.0.1";
  const log = opts.log ?? ((m) => console.log(`[aliasmode] ${m}`));
  const admission = opts.lifecycleAdmission ?? new LifecycleAdmissionController(opts.lifecycleAdmissionOptions);
  const lifecycle = { admission };
  try {
    const server = Bun.serve({
      port,
      hostname,
      idleTimeout: 240,
      fetch: async (req, server) => {
        const health = automationHealthResponse(req, server.requestIP(req)?.address, opts.remote);
        if (health) return health;
        const rejected = localApiKeyRejection(req, opts.paths?.localApiKey);
        if (rejected) return rejected;
        return dispatchWithLifecycleAdmission(req, admission, async () => {
          const cloudError = cloudAutomationError(req, opts);
          if (cloudError) return cloudError;
          return handleAutomationRequest(req, opts, lifecycle);
        });
      },
    });
    log(`automation API on http://${hostname}:${server.port}`);
    return server;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const message = `automation API could not bind to http://${hostname}:${port}: ${detail}`;
    log(message);
    throw new Error(message);
  }
}

// `paths` is required so this listener cannot miss the user's Local API key.
export function serveDesktopAutomationApi(opts: Omit<DashboardServerOptions, "hostname" | "port"> & { paths: StatePaths }) {
  try {
    return serveAutomationApi({ ...opts, port: 50400 });
  } catch {
    return undefined;
  }
}

export function serveDashboard(opts: DashboardServerOptions) {
  const { launcher, store, port = 50400, hostname = "127.0.0.1" } = opts;
  const runtimeMode = opts.appConfig?.read().mode;
  const log = opts.log ?? ((m) => console.log(`[aliasmode] ${m}`));
  const admission = opts.lifecycleAdmission ?? new LifecycleAdmissionController(opts.lifecycleAdmissionOptions);
  const lifecycle = { admission };
  const agentNonce = opts.agentNonce;
  const agentControlDeps: AgentControlDeps = {
    launcher,
    store,
    admission,
    remote: opts.remote,
    cloudBrowser: opts.cloudBrowser,
    cloudConnection: opts.cloudConnection,
    log,
  };
  const agentHub = agentNonce ? new AgentControlHub(agentControlDeps) : undefined;
  const library = agentNonce && opts.paths ? new ScriptLibrary(opts.paths.root, runtimeMode === "cloud", opts.cloudConnection, opts.defaultCloudUrl) : undefined;
  // The desktop app downloads Python for Python scripts; a source checkout uses python3.
  const python = library && resolvePlaywrightRuntime().kind === "packaged"
    ? new PythonRuntime(opts.paths!.runtimes, { log })
    : undefined;
  const runner = library && agentNonce ? new ScriptSupervisor({
    root: opts.paths!.root, library, launcher, store, admission, python,
    remote: opts.remote, cloudBrowser: opts.cloudBrowser, cloudConnection: opts.cloudConnection, log,
  }) : undefined;
  const scriptBusy = (profileId: string) => runner?.usesProfile(profileId) ?? false;
  const automationOpts = { ...opts, scriptBusy };
  const scheduler = library && runner ? new Scheduler({ root: opts.paths!.root, runner, scope: () => library.scope(), isOpen: opts.remote ? undefined : (id) => launcher.certifiedActive(id), log }) : undefined;
  scheduler?.start();
  const synchronizer = new Synchronizer({ launch: (id) => store.getLaunch(id), log });
  const scripts = library && agentNonce && runner ? { library, nonce: agentNonce, python, runner, scheduler } : undefined;
  // The hub and the in-process host share this object, so they see the runner set here.
  if (scripts) agentControlDeps.scripts = scripts;
  // The desktop app drives browsers through its packaged `aliasmode-mcp` helper; a source checkout
  // runs the same MCP host inside this server.
  const packaged = resolvePlaywrightRuntime().kind === "packaged";
  const agentControl = agentHub ?? new AgentControlHub(agentControlDeps);
  const agent = opts.paths && (!packaged || scripts) ? new AgentRunner({
    root: opts.paths.root,
    scope: () => runtimeMode === "cloud" ? opts.cloudConnection?.accountId() : "local",
    openTools: packaged
      ? (filesDir) => new McpHelperSession(() => spawnMcpHelper(
        join(dirname(process.execPath), process.platform === "win32" ? "aliasmode-mcp.exe" : "aliasmode-mcp"),
        helperEnvironment(),
        filesDir,
      ))
      // A computed path keeps the compiled sidecar from bundling the MCP host and Playwright.
      : () => new InProcessToolSession(async () => (await import(pathToFileURL(join(import.meta.dir, "agent", "in-process-host.mjs")).href))
        .connectInProcess(agentControl.connect())),
    cloudChat: () => {
      const client = runtimeMode === "cloud" && opts.cloudConnection?.accountId() ? opts.cloudConnection.client : undefined;
      return client ? cloudChat((body, signal) => client.aiChat(body, signal)) : undefined;
    },
    ownChat: (settings) => ownModelChat(settings),
    ownModels: (settings) => ownModelList(settings),
    poolProxies: () => store.listPoolProxies(),
    trash: async (operation, profileIds) => {
      const response = await handleTrashRequest(new Request(`http://127.0.0.1/ui/api/trash${operation === "restore" ? "/restore" : ""}`, {
        method: operation === "restore" ? "POST" : "GET",
        ...(operation === "restore" ? { body: JSON.stringify({ ids: profileIds ?? [] }) } : {}),
      }), store, launcher, { cloudBrowser: opts.cloudBrowser, cloudConnection: opts.cloudConnection, cloudAuth: opts.cloudAuth });
      const body = await response.json() as Record<string, unknown>;
      if (body.ok !== true) throw new Error(String(body.error ?? "Trash request failed"));
      const { ok: _ok, ...result } = body;
      return result;
    },
    getProfileSecrets: async (profileId) => {
      const local = store.getProfile(profileId);
      const profile = opts.cloudBrowser && opts.cloudConnection?.deviceId()
        ? await opts.cloudConnection.client.getProfile(profileId)
          .then((res) => decodePortableProfile(res.payload).profile)
          .catch(() => local)
        : local;
      if (!profile) return null;
      return {
        username: profile.username || undefined,
        password: profile.password || undefined,
        email: profile.email || undefined,
        emailPassword: profile.emailPassword || undefined,
        twofa: profile.twofa || undefined,
      };
    },
    log,
  }) : undefined;
  if (library && python) {
    python.prune();
    // A user who already has a Python script gets the runtime before the first run.
    void library.list().then((items) => prefetchPythonFor(python, items), () => {});
  }
  const tickets = new LifecycleTickets();
  const server = Bun.serve<AgentSocketData>({
    port,
    hostname,
    // Queue wait plus a complete remote restore can legitimately hold a lifecycle
    // response for several minutes while the shared transition cap does its job.
    idleTimeout: 240,
    // Development mode watches the app folder for hot reload. On Windows that
    // watcher leaks kernel memory on every database write until the host stalls.
    development: false,
    routes: { "/": index, "/tray-panel": trayPanel },
    websocket: {
      maxPayloadLength: AGENT_CONTROL_MAX_MESSAGE_BYTES,
      message(socket, message) {
        const raw = typeof message === "string" ? message : new Uint8Array(message);
        void socket.data.session.enqueue(raw).then((response) => {
          socket.send(JSON.stringify(response));
        });
      },
      close(socket) {
        void socket.data.session.disconnect();
      },
    },
    fetch: async (req, server) => {
      const reqUrl = new URL(req.url);
      if ((reqUrl.pathname.startsWith("/ui/api/tray/") || reqUrl.pathname === "/ui/api/scripts" || reqUrl.pathname.startsWith("/ui/api/scripts/")
        || reqUrl.pathname === "/ui/api/agent" || reqUrl.pathname.startsWith("/ui/api/agent/")
        || reqUrl.pathname === "/ui/api/storage" || reqUrl.pathname.startsWith("/ui/api/storage/"))
        && !isLoopbackAddress(server.requestIP(req)?.address)) {
        return Response.json({ ok: false, error: "loopback access only" }, { status: 403 });
      }
      if (reqUrl.pathname === AGENT_CONTROL_PATH) {
        if (!isLoopbackAddress(server.requestIP(req)?.address)) {
          return Response.json({ ok: false, error: "loopback access only" }, { status: 403 });
        }
        if (!agentHub || !agentNonce) {
          return Response.json({ ok: false, error: "agent control is unavailable" }, { status: 503 });
        }
        if (req.headers.get("sec-websocket-protocol") !== AGENT_CONTROL_PROTOCOL) {
          return Response.json({ ok: false, error: "agent protocol mismatch" }, { status: 426 });
        }
        if (!validAgentAuthorization(req.headers.get("authorization"), agentNonce)) {
          return Response.json({ ok: false, error: "agent authorization failed" }, { status: 401 });
        }
        const session = agentHub.connect();
        const upgraded = server.upgrade(req, {
          data: { session },
        });
        if (!upgraded) {
          void session.disconnect();
          return Response.json({ ok: false, error: "WebSocket upgrade failed" }, { status: 400 });
        }
        return undefined;
      }
      // The automation client publishes through this local coordinator without entering the
      // browser lifecycle admission queue. Even if the dashboard is deliberately
      // bound beyond loopback, this ingestion route remains local-only.
      const health = automationHealthResponse(req, server.requestIP(req)?.address, opts.remote);
      if (health) return health;
      const rejected = localApiKeyRejection(req, opts.paths?.localApiKey);
      if (rejected) return rejected;
      if (opts.cloudBrowser && req.method === "POST" && reqUrl.pathname === "/ui/api/profiles/update-file") {
        // A large batch must retain its result connection until all Cloud writes finish.
        server.timeout(req, 0);
      }

      if (req.method === "GET" && reqUrl.pathname.startsWith(TICKET_PATH)) return tickets.collect(reqUrl.pathname.slice(TICKET_PATH.length));
      const dispatch = (req: Request) => dispatchWithLifecycleAdmission(req, admission, async () => {
        const ui = await handleUiRequest(req, launcher, store, opts.remote, {
          appConfig: opts.appConfig,
          paths: opts.paths,
          storage: opts.storage,
          defaultCloudUrl: opts.defaultCloudUrl,
          cloudAuth: opts.cloudAuth,
          cloudConnection: opts.cloudConnection,
          pendingSync: opts.pendingSync,
          cloudBrowser: opts.cloudBrowser,
          mcpTunnel: opts.mcpTunnel,
          health: opts.health,
          scripts,
          agent,
          synchronizer,
          runtimeMode,
        });
        if (ui) return ui;
        const cloudError = cloudAutomationError(req, opts);
        if (cloudError) return cloudError;
        // Per-profile identity "card" (AdsPower-style landing page). Opened as a tab and
        // pointed to by the bookmark, so an operator can always see which account a window is.
        if (reqUrl.pathname === "/card") return renderProfileCard(store, reqUrl.searchParams.get("id") ?? "");
        return handleAutomationRequest(req, automationOpts, lifecycle);
      });
      return req.method === "POST" && reqUrl.pathname.startsWith("/ui/api/profiles/") && req.headers.has(BACKGROUND_HEADER)
        ? tickets.start(req, dispatch)
        : dispatch(req);
    },
  });
  void agentHub?.cleanupTemporaryProfiles();
  log(`dashboard + API on http://${hostname}:${server.port}  (UI at /, AliasMode Local API under /api; AdsPower-compatible)`);
  return Object.assign(server, {
    scriptBusy,
    stopScripts: () => Promise.all([scheduler ? scheduler.shutdown() : scripts?.runner.shutdown(), agent?.shutdown(), synchronizer.stop()]).then(() => {}),
  });
}
