import { beforeEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const transportStatsKey = Symbol.for("aliasmode.playwrightTransportStats");
const require = createRequire(import.meta.url);
const transportPath = fileURLToPath(
  new URL("./node_modules/playwright-core/lib/server/transport.js", import.meta.url),
);
const browserContextPath = fileURLToPath(
  new URL("./node_modules/playwright-core/lib/server/browserContext.js", import.meta.url),
);
const chromiumBrowserPath = fileURLToPath(
  new URL("./node_modules/playwright-core/lib/server/chromium/crBrowser.js", import.meta.url),
);
const firefoxNetworkPath = fileURLToPath(
  new URL("./node_modules/playwright-core/lib/server/firefox/ffNetworkManager.js", import.meta.url),
);
const firefoxPagePath = fileURLToPath(
  new URL("./node_modules/playwright-core/lib/server/firefox/ffPage.js", import.meta.url),
);

function transportStats() {
  return (globalThis as any)[transportStatsKey] as {
    opened: number;
    closed: number;
    forced: number;
    active: number;
  };
}

class FakeSocket extends EventEmitter {
  readyState = 1;
  closeCalls = 0;
  terminateCalls = 0;

  constructor(private readonly closeGracefully: boolean) {
    super();
  }

  addEventListener(event: string, listener: (...args: any[]) => void) {
    this.on(event, listener);
  }

  close() {
    this.closeCalls++;
    if (this.closeGracefully) this.finishClose();
  }

  terminate() {
    this.terminateCalls++;
    this.finishClose();
  }

  private finishClose() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit("close", { code: 1000, reason: "" });
  }
}

function fakeTransport(WebSocketTransport: any, socket: FakeSocket) {
  const transport = Object.create(WebSocketTransport.prototype);
  Object.assign(transport, {
    _ws: socket,
    _progress: undefined,
    _logUrl: "test",
    _closeTimer: undefined,
    _closeRequested: false,
    _closed: false,
  });
  socket.addEventListener("close", () => transport._didClose());
  transportStats().opened = 1;
  transportStats().active = 1;
  return transport;
}

describe("Playwright CDP compatibility patch", () => {
  const { WebSocketTransport } = require(transportPath);

  beforeEach(() => {
    Object.assign(transportStats(), { opened: 0, closed: 0, forced: 0, active: 0 });
  });

  test("pins the patched Playwright version and installs its external WebSocket dependency", async () => {
    const packageJson = await Bun.file(new URL("./package.json", import.meta.url)).json() as {
      dependencies?: Record<string, string>;
      patchedDependencies?: Record<string, string>;
    };

    expect(packageJson.dependencies?.["playwright-core"]).toBe("1.58.2");
    expect(packageJson.dependencies?.ws).toBe("8.21.0");
    expect(packageJson.patchedDependencies?.["playwright-core@1.58.2"])
      .toBe("patches/playwright-core@1.58.2.patch");
  });

  test("the page tools run nothing in the page's own world", async () => {
    const installed = (file: string) => Bun.file(new URL(`./node_modules/${file}`, import.meta.url)).text();
    expect(await installed("playwright-core/lib/server/dom.js")).toContain('if (this._context.world === "main")\n      return;');
    expect(await installed("playwright/lib/mcp/browser/tab.js")).not.toContain("page.evaluate(() => new Promise(");
    expect(await installed("playwright/lib/mcp/browser/tools/evaluate.js")).toContain('world: "utility"');
  });

  test("installs the external ws and hardened transport patch", async () => {
    const patch = await Bun.file(
      new URL("./patches/playwright-core@1.58.2.patch", import.meta.url),
    ).text();
    const installed = await Bun.file(new URL(
      "./node_modules/playwright-core/lib/server/transport.js",
      import.meta.url,
    )).text();
    const installedContext = await Bun.file(new URL(
      "./node_modules/playwright-core/lib/server/browserContext.js",
      import.meta.url,
    )).text();
    const installedChromium = await Bun.file(new URL(
      "./node_modules/playwright-core/lib/server/chromium/crBrowser.js",
      import.meta.url,
    )).text();

    for (const source of [patch, installed]) {
      expect(source).toContain("const perMessageDeflate = false");
      expect(source).toContain("const kWebSocketCloseTimeout = 5e3");
      expect(source).toContain("this._ws.terminate()");
      expect(source).not.toContain("closeTimeout:");
    }
    expect(patch).toContain('const _rawWs = require("ws")');
    for (const source of [patch, installedContext]) {
      expect(source).toContain("if (!options.name && !options.domain && !options.path)");
    }
    for (const source of [patch, installedChromium]) {
      expect(source).toContain('browserContextId: this._browserContextId, background: !this._browser.opensPagesInFront');
    }
    expect(installed.match(/(?:this|transport)\._ws\.close\(\)/g)).toHaveLength(1);
  });

  test("a Firefox event for a removed frame changes nothing", () => {
    // Before, the first event threw where nobody catches: the worker ended and closed the whole browser.
    // The second one put the embedded frame in the place of the page's main frame.
    const { FFPage } = require(firefoxPagePath);
    const calls: string[] = [];
    const page = Object.create(FFPage.prototype);
    Object.assign(page, {
      _workers: new Map(),
      _page: { frameManager: {
        frame: (id: string) => id === "main" ? {} : null,
        frameCommittedNewDocumentNavigation: (id: string) => { calls.push(`navigated ${id}`); },
        frameAttached: (id: string, parent?: string) => { calls.push(`attached ${id} to ${parent}`); },
      } },
    });
    page._onNavigationCommitted({ frameId: "removed", url: "https://ad.example/" });
    page._onFrameAttached({ frameId: "child", parentFrameId: "removed" });
    expect(calls).toEqual([]);
    page._onFrameAttached({ frameId: "main" });
    page._onFrameAttached({ frameId: "child", parentFrameId: "main" });
    page._onNavigationCommitted({ frameId: "main", url: "https://example.com/" });
    expect(calls).toEqual(["attached main to undefined", "attached child to main", "navigated main"]);
  });

  test("creates Chromium pages without activating a minimized window, and in front for scripts and tools", async () => {
    const { CRBrowserContext } = require(chromiumBrowserPath);
    const sent: Array<{ method: string; params: unknown }> = [];
    const page = {};
    const context = Object.create(CRBrowserContext.prototype);
    Object.assign(context, {
      _browserContextId: "context-1",
      _browser: {
        _session: {
          async send(method: string, params: unknown) {
            sent.push({ method, params });
            return { targetId: "target-1" };
          },
        },
        _crPages: new Map([["target-1", { _page: page }]]),
      },
    });

    expect(await CRBrowserContext.prototype.doCreateNewPage.call(context)).toBe(page);
    expect(sent).toEqual([{
      method: "Target.createTarget",
      params: { url: "about:blank", browserContextId: "context-1", background: true },
    }]);

    sent.length = 0;
    context._browser.opensPagesInFront = true;
    expect(await CRBrowserContext.prototype.doCreateNewPage.call(context)).toBe(page);
    expect(sent[0]?.params).toMatchObject({ background: false });
  });

  test("attaching to an open tab never emulates its colour scheme, and AliasMode's helpers not its focus", async () => {
    // A browser with one open tab, as AliasMode's helpers find it after a launch.
    const tabMethods: string[] = [];
    const emulatedMedia: unknown[] = [];
    const server = Bun.serve({
      port: 0,
      fetch: (request, srv) => srv.upgrade(request) ? undefined : new Response("no", { status: 400 }),
      websocket: {
        message(ws, raw) {
          const { id, method, sessionId, params } = JSON.parse(String(raw));
          if (sessionId) tabMethods.push(method);
          if (method === "Emulation.setEmulatedMedia") emulatedMedia.push(params);
          const result = method === "Browser.getVersion"
            ? { product: "Chrome/155.0.0.0", userAgent: "Chrome/155.0.0.0" }
            : method === "Page.getFrameTree"
              ? { frameTree: { frame: { id: "tab", loaderId: "load", url: "https://example.com/", securityOrigin: "https://example.com", mimeType: "text/html" } } }
              : {};
          ws.send(JSON.stringify({ id, result, ...(sessionId ? { sessionId } : {}) }));
          if (method === "Target.setAutoAttach" && !sessionId) {
            ws.send(JSON.stringify({ method: "Target.attachedToTarget", params: {
              sessionId: "tab-session",
              targetInfo: { targetId: "tab", type: "page", title: "", url: "https://example.com/", attached: true, canAccessOpener: false, browserContextId: "default" },
              waitingForDebugger: false,
            } }));
          }
        },
      },
    });
    const { chromium } = require("playwright-core");
    const switchKey = Symbol.for("aliasmode.playwrightFocusEmulation");
    const attach = async (focusEmulation: boolean | undefined) => {
      tabMethods.length = 0;
      (globalThis as any)[switchKey] = focusEmulation;
      try {
        const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${server.port}/devtools/browser/test`, { timeout: 5_000 });
        await browser.close();
      } finally {
        delete (globalThis as any)[switchKey];
      }
      return [...tabMethods];
    };
    try {
      const helper = await attach(false);
      expect(helper).toContain("Runtime.runIfWaitingForDebugger");
      expect(helper).not.toContain("Emulation.setFocusEmulationEnabled");
      // Other Playwright users, such as the agent runner, keep Playwright's default.
      expect(await attach(undefined)).toContain("Emulation.setFocusEmulationEnabled");
      // No attach changes the colour scheme, motion, forced colours or contrast the open tab sees.
      expect(emulatedMedia).toHaveLength(2);
      for (const sent of emulatedMedia) {
        expect(sent).toEqual({ media: "", features: ["prefers-color-scheme", "prefers-reduced-motion", "forced-colors", "prefers-contrast"].map((name) => ({ name, value: "" })) });
      }
    } finally {
      server.stop(true);
    }
  });

  test("Firefox hides storage helpers but keeps normal pages visible", async () => {
    const { FFBrowserContext } = require(fileURLToPath(new URL(
      "./node_modules/playwright-core/lib/server/firefox/ffBrowser.js", import.meta.url,
    )));
    const sent: Array<{ method: string; params: unknown }> = [];
    const page = {};
    const context = Object.create(FFBrowserContext.prototype);
    Object.assign(context, {
      _browserContextId: "context-1",
      _browser: {
        session: {
          async send(method: string, params: unknown) {
            sent.push({ method, params });
            return { targetId: "target-1" };
          },
        },
        _ffPages: new Map([["target-1", { _page: page }]]),
      },
    });
    for (const storagePage of [false, true, false]) {
      context._creatingStorageStatePage = storagePage;
      expect(await context.doCreateNewPage()).toBe(page);
      expect(sent.at(-1)).toEqual({
        method: "Browser.newPage",
        params: { browserContextId: "context-1", ...(storagePage ? { hidden: true } : {}) },
      });
    }
  });

  test("a service worker of the site does not answer a Firefox storage helper", async () => {
    const { FFPage } = require(firefoxPagePath);
    const { FFNetworkManager } = require(firefoxNetworkPath);
    for (const isStorageStatePage of [true, false]) {
      const sent: Array<{ method: string; params: unknown }> = [];
      const _networkManager = Object.create(FFNetworkManager.prototype);
      _networkManager._session = { async send(method: string, params: unknown) { sent.push({ method, params }); } };
      await FFPage.prototype.updateRequestInterception.call({
        _page: { isStorageStatePage, needsRequestInterception: () => true }, _networkManager,
      });
      expect(sent[0]).toEqual({
        method: "Network.setRequestInterception", params: { enabled: true, bypassServiceWorker: isStorageStatePage },
      });
    }
  });

  test("a Firefox cookie keeps the site that embeds it", async () => {
    const { FFBrowserContext } = require(fileURLToPath(new URL(
      "./node_modules/playwright-core/lib/server/firefox/ffBrowser.js", import.meta.url,
    )));
    const own = { name: "id", value: "own", domain: "site.example", path: "/", expires: -1, httpOnly: false, secure: true, sameSite: "None" };
    const embedded = { ...own, value: "embedded", partitionKey: { topLevelSite: "https://around.example", hasCrossSiteAncestor: true } };
    let written: any[] = [];
    const context = Object.create(FFBrowserContext.prototype);
    Object.assign(context, {
      _browser: {
        session: {
          async send(method: string, params: any) {
            if (method === "Browser.getCookies") return { cookies: [own, embedded] };
            if (method === "Browser.setCookies") written = params.cookies;
          },
        },
      },
    });
    const cookies = await context.doGetCookies([]);
    expect(cookies).toEqual([own, { ...embedded, partitionKey: "https://around.example", _crHasCrossSiteAncestor: true }]);
    await context.addCookies(cookies);
    // An engine that does not know partitions refuses the field, so only an embedded cookie has it.
    expect(written.map(({ value, partitionKey }) => ({ value, partitionKey }))).toEqual([
      { value: "own", partitionKey: undefined }, { value: "embedded", partitionKey: embedded.partitionKey },
    ]);
    expect(written[0]).not.toHaveProperty("partitionKey");
  });

  test("unfiltered cookie clearing skips the unnecessary cookie read", async () => {
    const { BrowserContext } = require(browserContextPath);
    const events: string[] = [];
    const context = {
      async cookies() {
        events.push("read");
        return [
          { name: "keep", value: "1", domain: ".x.com", path: "/" },
          { name: "remove", value: "2", domain: ".x.com", path: "/" },
        ];
      },
      async doClearCookies() { events.push("clear"); },
      async addCookies(cookies: any[]) { events.push(`add:${cookies.map((cookie) => cookie.name).join(",")}`); },
    };

    await BrowserContext.prototype.clearCookies.call(context, {});
    expect(events).toEqual(["clear"]);

    events.length = 0;
    await BrowserContext.prototype.clearCookies.call(context, { name: "remove" });
    expect(events).toEqual(["read", "clear", "add:keep"]);
  });

  test("graceful close clears the fallback without terminating", async () => {
    const socket = new FakeSocket(true);
    const transport = fakeTransport(WebSocketTransport, socket);

    await transport.closeAndWait(5);
    await Bun.sleep(10);

    expect(socket.closeCalls).toBe(1);
    expect(socket.terminateCalls).toBe(0);
    expect(transportStats()).toEqual({ opened: 1, closed: 1, forced: 0, active: 0 });
  });

  test("stalled and repeated closes force-terminate exactly once", async () => {
    const socket = new FakeSocket(false);
    const transport = fakeTransport(WebSocketTransport, socket);

    const closed = transport.closeAndWait(5);
    transport.close(5);
    transport.close(5);
    await closed;
    transport._didClose();

    expect(socket.closeCalls).toBe(1);
    expect(socket.terminateCalls).toBe(1);
    expect(transportStats()).toEqual({ opened: 1, closed: 1, forced: 1, active: 0 });
  });

  test("a Firefox request that finishes without a response fails instead of throwing", () => {
    const { FFNetworkManager } = require(firefoxNetworkPath);
    const failed: unknown[] = [];
    const request = { _existingResponse: () => null, _setFailureText: (text: string) => failed.push(text) };
    const manager = Object.create(FFNetworkManager.prototype);
    manager._requests = new Map([["r1", { _id: "r1", request }]]);
    manager._page = { frameManager: { requestFailed: (failedRequest: unknown, canceled: boolean) => failed.push(failedRequest, canceled) } };

    expect(() => manager._onRequestFinished({ requestId: "r1", transferSize: 0, encodedBodySize: 0 })).not.toThrow();
    expect(failed).toEqual(["NS_ERROR_FAILURE", request, false]);
    expect(manager._requests.size).toBe(0);
  });
});

test("the main frame keeps its session when Chromium shows a page it loaded in advance", () => {
  const { CRPage } = require(fileURLToPath(new URL("./node_modules/playwright-core/lib/server/chromium/crPage.js", import.meta.url)));
  const frame = (id: string, parent: unknown) => ({ _id: id, parentFrame: () => parent });
  const main = frame("new id", null);
  const page = { _sessions: new Map([["target", "main session"]]), _mainFrameSession: "main session", _page: { frameManager: { mainFrame: () => main } } };
  expect(CRPage.prototype._sessionForFrame.call(page, frame("child", main))).toBe("main session");
  expect(() => CRPage.prototype._sessionForFrame.call(page, frame("gone", null))).toThrow("detached");
});

test("a resize by a script moves the window's edges, and the page keeps its screen and pixel ratio", async () => {
  // A window with one tab. Its frame takes 8 by 147, and it is never narrower than 508.
  const window = { width: 1248, height: 972, windowState: "normal" };
  let emulated: { width: number; height: number } | null = null;
  const sent: Array<[string, any]> = [];
  const commands: string[] = [];
  const server = Bun.serve({
    port: 0,
    fetch: (request, srv) => srv.upgrade(request) ? undefined : new Response("no", { status: 400 }),
    websocket: {
      message(ws, raw) {
        const { id, method, sessionId, params } = JSON.parse(String(raw));
        const event = (name: string, body: object) => ws.send(JSON.stringify({ method: name, params: body, sessionId }));
        const context = (contextId: number, name: string) => event("Runtime.executionContextCreated", { context: {
          id: contextId, uniqueId: String(contextId), origin: "", name, auxData: { frameId: "tab", isDefault: !name, type: name ? "isolated" : "default" },
        } });
        if (/^Browser\.setWindowBounds$|DeviceMetricsOverride$/.test(method)) sent.push([method, params?.bounds ?? params ?? {}]);
        if (method === "Input.dispatchKeyEvent") commands.push(...params.commands ?? []);
        if (method === "Emulation.setDeviceMetricsOverride") emulated = params;
        if (method === "Emulation.clearDeviceMetricsOverride") emulated = null;
        if (method === "Browser.setWindowBounds") {
          Object.assign(window, params.bounds);
          window.width = Math.max(window.width, 508);
        }
        const answers: Record<string, () => object> = {
          "Browser.getVersion": () => ({ product: "Chrome/159.0.0.0", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/159.0.0.0" }),
          "Page.getFrameTree": () => ({ frameTree: { frame: { id: "tab", loaderId: "load", url: "https://example.com/", securityOrigin: "https://example.com", mimeType: "text/html" } } }),
          "Browser.getWindowForTarget": () => ({ windowId: 1, bounds: { left: 0, top: 0, ...window } }),
          "Runtime.evaluate": () => ({ result: { type: "object", objectId: "utility script" } }),
          // The page's size, in Playwright's own form of an array.
          "Runtime.callFunctionOn": () => ({ result: { type: "object", value: { id: 1, a: emulated ? [emulated.width, emulated.height] : [window.width - 8, window.height - 147] } } }),
        };
        ws.send(JSON.stringify({ id, result: answers[method]?.() ?? {}, ...(sessionId ? { sessionId } : {}) }));
        if (method === "Runtime.enable") context(1, "");
        if (method === "Page.createIsolatedWorld") context(2, params.worldName);
        if (method === "Target.setAutoAttach" && !sessionId) {
          ws.send(JSON.stringify({ method: "Target.attachedToTarget", params: {
            sessionId: "tab-session",
            targetInfo: { targetId: "tab", type: "page", title: "", url: "https://example.com/", attached: true, canAccessOpener: false, browserContextId: "default" },
            waitingForDebugger: false,
          } }));
        }
      },
    },
  });
  const { chromium } = require("playwright-core");
  try {
    const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${server.port}/devtools/browser/test`, { timeout: 5_000 });
    const page = browser.contexts()[0].pages()[0];
    await page.setViewportSize({ width: 1100, height: 700 });
    expect(sent).toEqual([["Browser.setWindowBounds", { width: 1108, height: 847 }]]);

    // No window is this narrow: the page's size is emulated, but no screen and no pixel ratio.
    sent.length = 0;
    await page.setViewportSize({ width: 375, height: 812 });
    expect(sent.map(([method]) => method)).toEqual(["Browser.setWindowBounds", "Emulation.setDeviceMetricsOverride"]);
    expect(sent[1]?.[1]).toMatchObject({ width: 375, height: 812, mobile: false, deviceScaleFactor: 0 });
    expect(sent[1]?.[1]).not.toHaveProperty("screenWidth");
    expect(sent[1]?.[1]).not.toHaveProperty("screenHeight");

    // The next size that fits ends that. A minimized window stays minimized.
    sent.length = 0;
    await page.setViewportSize({ width: 900, height: 600 });
    expect(sent).toEqual([["Emulation.clearDeviceMetricsOverride", {}], ["Browser.setWindowBounds", { width: 908, height: 747 }]]);
    sent.length = 0;
    window.windowState = "minimized";
    await page.setViewportSize({ width: 1000, height: 650 });
    expect(sent.map(([method]) => method)).toEqual(["Emulation.setDeviceMetricsOverride"]);

    // The browser of a Mac profile edits text by the shortcuts of this computer.
    await page.keyboard.press("ControlOrMeta+a");
    expect(commands).toEqual(process.platform === "darwin" ? ["selectAll"] : []);
    await browser.close();
  } finally {
    server.stop(true);
  }
});
