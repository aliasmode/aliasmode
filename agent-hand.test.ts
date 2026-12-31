// What a page can see of the agent's and MCP tools: the patched Playwright library against a fake browser that
// records what it is told. agent-hand-browser.test.ts has the same against a real one.
import { expect, test } from "bun:test";
import { createRequire } from "node:module";
import { createHand } from "./human-input.mjs";

const require = createRequire(import.meta.url);
type Message = { method: string; params: any; at: number };

/** A Chromium with one tab. Context 1 is the page's own world, context 2 Playwright's. */
async function withChromium(run: (page: any, browser: any, sent: Message[]) => Promise<void>) {
  const sent: Message[] = [];
  const server = Bun.serve({
    port: 0,
    fetch: (request, srv) => srv.upgrade(request) ? undefined : new Response("no", { status: 400 }),
    websocket: {
      message(ws, raw) {
        const { id, method, sessionId, params } = JSON.parse(String(raw));
        sent.push({ method, params, at: performance.now() });
        const context = (contextId: number, name: string) => ws.send(JSON.stringify({ method: "Runtime.executionContextCreated", sessionId, params: { context: {
          id: contextId, uniqueId: String(contextId), origin: "", name, auxData: { frameId: "tab", isDefault: !name, type: name ? "isolated" : "default" },
        } } }));
        const answers: Record<string, () => object> = {
          "Browser.getVersion": () => ({ product: "Chrome/160.0.0.0", userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/160.0.0.0" }),
          "Page.getFrameTree": () => ({ frameTree: { frame: { id: "tab", loaderId: "load", url: "https://example.com/", securityOrigin: "https://example.com", mimeType: "text/html" } } }),
          "Runtime.evaluate": () => ({ result: { type: "object", objectId: `utility script ${params.contextId}` } }),
          "Runtime.callFunctionOn": () => ({ result: { type: "string", value: "x" } }),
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
    await run(browser.contexts()[0].pages()[0], browser, sent);
    await browser.close();
  } finally {
    server.stop(true);
  }
}

const calls = (sent: Message[]) => sent.filter((message) => message.method === "Runtime.callFunctionOn").map((message) => message.params);

test("only a script that is run on purpose counts as a click of the user", async () => {
  await withChromium(async (page, browser, sent) => {
    await page.title();
    expect(calls(sent).map((call) => call.userGesture)).toEqual([false]);

    sent.length = 0;
    await page.evaluate(() => 1);
    expect(calls(sent).map((call) => call.userGesture)).toEqual([true]);

    // browser_evaluate runs in Playwright's world, and the agent asked for it.
    sent.length = 0;
    const { toImpl } = browser._connection;
    await toImpl(page.mainFrame()).evaluateExpression("1", { world: "utility", userGesture: true });
    expect(calls(sent).map((call) => call.userGesture)).toEqual([true]);
  });
});

test("a picture leaves the page's text fields alone", async () => {
  // Hiding the caret wrote a style on every field of the page, which its scripts can watch.
  const { Screenshotter } = require("./node_modules/playwright-core/lib/server/screenshotter.js");
  const hidden: boolean[] = [];
  const stop = new Error("prepared");
  const screenshotter = new Screenshotter({});
  Object.assign(screenshotter, {
    _originalViewportSize: async () => ({ width: 100, height: 100 }),
    _preparePageForScreenshot: async (_progress: unknown, _frame: unknown, _style: unknown, hideCaret: boolean) => {
      hidden.push(hideCaret);
      throw stop;
    },
  });
  screenshotter._page = { mainFrame: () => null };
  const progress = { log() {} };
  for (const options of [{}, { caret: "hide" }]) {
    await expect(screenshotter.screenshotPage(progress, options)).rejects.toBe(stop);
    await expect(screenshotter.screenshotElement(progress, { _frame: null }, options)).rejects.toBe(stop);
  }
  expect(hidden).toEqual([false, false, true, true]);
});

/** The tools' hand on the tab's browser context, as PlaywrightToolProxy sets it. */
function giveHand(page: any, browser: any, engine: "chromium" | "firefox" = "chromium") {
  browser._connection.toImpl(page.context()).aliasmodeHand = createHand(engine);
}

const keys = (sent: Message[]) => sent.filter((message) => /^Input\.(dispatchKeyEvent|insertText)$/.test(message.method)).map(({ params }) =>
  params.type ? `${params.type === "keyUp" ? "up" : "down"} ${params.key}${params.modifiers ? " +shift" : ""}` : `insert ${params.text}`);

test("capitals and signs come with Shift, and keys stay down as long as a hand holds them", async () => {
  await withChromium(async (page, browser, sent) => {
    // A script that connects by itself gets the library's own typing.
    await page.keyboard.type("H");
    expect(keys(sent)).toEqual(["down H", "up H"]);

    giveHand(page, browser);
    sent.length = 0;
    await page.keyboard.type("Hi!é");
    expect(keys(sent)).toEqual([
      "down Shift +shift", "down H +shift", "up H +shift", "up Shift",
      "down i", "up i",
      "down Shift +shift", "down ! +shift", "up ! +shift", "up Shift",
      "insert é",
    ]);
    const [shift, down, up] = sent.filter((message) => message.method === "Input.dispatchKeyEvent");
    expect(down!.at - shift!.at).toBeGreaterThan(25);
    expect(up!.at - down!.at).toBeGreaterThan(40);
    expect(sent.find((message) => message.params.key === "!")!.params.code).toBe("Digit1");

    // browser_press_key and the Enter after a text.
    for (const [key, expected] of [["A", ["down Shift +shift", "down A +shift", "up A +shift", "up Shift"]], ["Enter", ["down Enter", "up Enter"]]] as const) {
      sent.length = 0;
      await page.keyboard.press(key);
      expect(keys(sent)).toEqual([...expected]);
      const events = sent.filter((message) => message.method === "Input.dispatchKeyEvent" && message.params.key === key);
      expect(events[1]!.at - events[0]!.at).toBeGreaterThan(40);
    }
  });
});

test("Firefox keys are left to the engine", async () => {
  await withChromium(async (page, browser, sent) => {
    giveHand(page, browser, "firefox");
    await page.keyboard.type("H");
    expect(keys(sent)).toEqual(["down H", "up H"]);
  });
});
