import process from "node:process";
import { pathToFileURL } from "node:url";
import { createConnection } from "@playwright/mcp";
import { chromium } from "playwright-core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ListRootsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { connectChromiumForTools } from "../playwright-worker.mjs";
import { createHand } from "../human-input.mjs";

const CAPABILITIES = ["core", "core-tabs", "vision", "pdf", "testing", "tracing"];
const FILTERED_TOOLS = new Set(["browser_close", "browser_install"]);

export async function connectOfficial(version, contextGetter) {
  const server = await createConnection({ capabilities: CAPABILITIES }, contextGetter);
  const client = new Client(
    { name: "aliasmode-playwright-proxy", version },
    { capabilities: { roots: { listChanged: false } } },
  );
  client.setRequestHandler(ListRootsRequestSchema, async () => ({
    roots: [{ uri: pathToFileURL(process.cwd()).href, name: "workspace" }],
  }));
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
    const listed = await client.listTools();
    return {
      client,
      server,
      tools: listed.tools.filter((tool) => !FILTERED_TOOLS.has(tool.name)),
    };
  } catch (error) {
    await client.close().catch(() => {});
    await server.close().catch(() => {});
    throw error;
  }
}

export function nonClosingContext(context) {
  return new Proxy(context, {
    get(target, property) {
      if (property === "close") return async () => {};
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export class PlaywrightToolProxy {
  constructor(version, connectOverCDP = (endpoint, { timeout }) => connectChromiumForTools(chromium, endpoint, timeout)) {
    this.version = version;
    this.connectOverCDP = connectOverCDP;
    this.tools = [];
  }

  async initialize() {
    if (this.tools.length) return;
    const official = await connectOfficial(this.version, async () => {
      throw new Error("select an open AliasMode browser first");
    });
    this.tools = official.tools;
    await official.client.close().catch(() => {});
    await official.server.close().catch(() => {});
  }

  async attach(endpoint) {
    await this.detach();
    const browser = await this.connectOverCDP(endpoint, { timeout: 30_000 });
    const context = browser.contexts()[0];
    if (!context) {
      await browser.close();
      throw new Error("AliasMode browser did not expose a persistent context");
    }
    // The tools type and click as a person does. A script that connects by itself is left as the library has it.
    const own = context._connection?.toImpl?.(context);
    this.hand = createHand("chromium");
    if (own) own.aliasmodeHand = this.hand;

    try {
      const official = await connectOfficial(
        this.version,
        async () => nonClosingContext(context),
      );
      this.browser = browser;
      this.officialServer = official.server;
      this.officialClient = official.client;
      this.tools = official.tools;
    } catch (error) {
      await browser.close().catch(() => {});
      throw error;
    }
  }

  listTools() {
    return this.tools;
  }

  async callTool(name, args) {
    if (!this.officialClient) throw new Error("select an open AliasMode browser first");
    if (FILTERED_TOOLS.has(name)) throw new Error("AliasMode owns browser lifecycle operations");
    // A form's fields are typed one after another in one call, which the client gives up after 60 s.
    if (this.hand) this.hand.typingTime = Math.min(2e4, 4e4 / (args?.fields?.length || 1));
    return await this.officialClient.callTool({ name, arguments: args ?? {} });
  }

  async detach() {
    const client = this.officialClient;
    const server = this.officialServer;
    const browser = this.browser;
    this.officialClient = undefined;
    this.officialServer = undefined;
    this.browser = undefined;
    await client?.close().catch(() => {});
    await server?.close().catch(() => {});
    // A CDP-connected Browser closes only its Playwright transport. The guarded
    // context close above prevents the official MCP server from closing AliasMode.
    await browser?.close().catch(() => {});
  }
}
