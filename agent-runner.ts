import { spawn, type ChildProcessByStdio } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { CloudApiError } from "./cloud-client.ts";
import {
  AgentSecretError,
  AgentSecretVault,
  extractHostnameFromEvaluateResult,
  resolveToolCallSecrets,
  modelSecretView,
  normalizeDomain,
  type AgentSecretKind,
  type AgentSecretSaveInput,
  type AgentSecretSummary,
  type GetProfileSecrets,
  type ProfileSecretValues,
} from "./agent-secrets.ts";
import { splitAttachments } from "./agent-secret-text.ts";
import { maskSecrets } from "./script-secrets.ts";
import type { ProxySpec } from "./types.ts";

export type { AgentSecretKind, AgentSecretSaveInput, AgentSecretSummary, GetProfileSecrets, ProfileSecretValues };

/** OpenAI chat-completions message, the format DeepSeek, OpenRouter, Ollama and LM Studio all accept. */
export interface AgentMessage {
  role: "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
  /** Reasoning fields the provider wants back with the next request; only that provider and model get them. */
  carry?: { from: string; message: Record<string, unknown>; calls: unknown[] };
}

/** The agent asks for a login, proxy or secret; the user answers in a form, so the value never enters the chat. */
export interface AgentSecretRequest {
  callId: string;
  kind: AgentSecretKind;
  label: string;
  website?: string;
  reason?: string;
}

export type AgentStatus = "idle" | "running" | "paused" | "error";

export interface AgentConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  status: AgentStatus;
  /** "credits": AliasMode credits ran out; the run continues after a top-up. */
  pauseReason?: "credits" | "secret";
  /** Open requests when `pauseReason` is "secret"; the run continues after the last answer. */
  secretRequests?: AgentSecretRequest[];
  error?: string;
  /** Spent AliasMode credits in micro-USD (1,000,000 = $1). Own models cost nothing here. */
  billedMicro: number;
  messages: AgentMessage[];
}

export type AgentConversationSummary = Omit<AgentConversation, "messages">;

export interface AgentSettings {
  source: "aliasmode" | "own";
  baseUrl?: string;
  model?: string;
  apiKey?: string;
}

export interface OwnModel {
  baseUrl: string;
  model: string;
  apiKey?: string;
}

export interface AgentSettingsView {
  source: "aliasmode" | "own";
  baseUrl: string;
  model: string;
  hasKey: boolean;
}

export interface AgentTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface AgentToolSession {
  /** The tool host stopped (crashed or closed); a new one is needed. */
  readonly exited?: boolean;
  listTools(): Promise<AgentTool[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<string>;
  close(): void;
}

export interface AgentChatRequest {
  messages: ({ role: "system"; content: string } | AgentMessage)[];
  tools: { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } }[];
}

export interface AgentChatResult {
  message: AgentMessage;
  billedMicro?: number;
}

export type AgentChat = (request: AgentChatRequest, signal: AbortSignal) => Promise<AgentChatResult>;

export class AgentError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** AliasMode credits ran out; the conversation pauses until the workspace tops up. */
export class AgentCreditsError extends Error {}

/** Results above this are cut: one page snapshot of a busy feed can be 100k+ characters. */
export const TOOL_RESULT_MAX_CHARS = 40_000;
/** A script the agent reads is never cut: a cut source saved back would destroy the rest of the script. */
const SCRIPT_SOURCE_MAX_CHARS = 150_000;
/** Above this transcript size, old tool output is dropped once (keeps the cached prefix stable afterwards). */
const COMPACT_ABOVE_CHARS = 300_000;
const KEEP_RECENT_TOOL_RESULTS = 2;
const HELPER_IDLE_MS = 30 * 60_000;
const SECRET_SKIPPED = "The user did not add this. Go on without it, or say what cannot be done.";
const COMPACTED = "[Older tool output removed to save space. Call the tool again if you need it.]";
/** Tools that return files or images the agent cannot use. */
/** Tools that return files or images the agent cannot use, and browser_run_code: it runs in a Node `vm`,
    which is no sandbox, so a page that talks the agent into calling it could run code on this computer. */
const HIDDEN_TOOLS = new Set(["browser_take_screenshot", "browser_pdf_save", "browser_start_tracing", "browser_stop_tracing", "browser_install", "browser_run_code"]);
/** Downloads and upload files live in one folder; above this size the oldest files are deleted after a run. */
export const AGENT_FILES_MAX_BYTES = 1024 ** 3;
/** Older chats beyond this many are deleted when a new chat starts. */
export const AGENT_MAX_CONVERSATIONS = 200;

export const AGENT_SYSTEM_PROMPT = `You are the AliasMode agent. AliasMode is an antidetect browser manager: every profile is a separate browser identity with its own fingerprint, cookies and proxy. You work for the user inside their AliasMode app and act through tools.

How to work:
- Do the whole task yourself. Do not ask for confirmation; ask a question only when the task cannot be done without the answer.
- To act on a website in a profile: call aliasmode_browser_open without startupUrls (it opens the profile and selects it), then browser_navigate in the current tab. Profiles restore their saved tabs, so do not pile up new ones. Only one browser is selected at a time; use aliasmode_browser_select to switch between open browsers.
- Read pages with browser_snapshot and act with the element refs it returns. Prefer browser_navigate to a known URL over clicking through menus.
- Use aliasmode_profiles_list to find profiles by name, group, or proxy. When you create profiles that reuse proxies from other profiles, copy those proxy settings.
- Deleting a profile moves it to Trash. You can list Trash and restore profiles from it. You cannot empty Trash; only the user can.
- Close browsers you opened when the task no longer needs them, unless the user wants them open.
- Never ask the user to write passwords, proxy logins, 2FA keys, or API keys in chat. When a task needs one that you do not have, call aliasmode_secrets_list first, then aliasmode_secrets_request: the user fills in a secure form and you get the placeholders.
- A line like [Saved login "Name": {{cred:id.username}} {{cred:id.password}}] under a user message is a secret the user attached for this task. Use its placeholders.
- Use opaque placeholders such as {{cred:<id>.username}}, {{cred:<id>.email}}, {{cred:<id>.password}}, {{cred:<id>.emailPassword}}, {{cred:<id>.totp}}, {{proxy:<id>}}, {{secret:<id>}}, or {{profile:<profileId>.password}} / {{profile:<profileId>.totp}} in browser_type, browser_fill_form, aliasmode_profile_create / aliasmode_profile_update (or proxySecretId / credentialSecretId), and aliasmode_scripts_run inputs. Never place secret placeholders in URLs, browser_evaluate, or script source.
- You can run library scripts on profiles. Pass useCredentials when a script needs the profiles' saved logins. You can also create schedules and set a profile's run-on-open script.
- Your tools cover only a part of the app. Never say that the app lacks a feature because you have no tool for it; say that you do not know.
- Synchronizer: the user works in one open profile (the main profile), and the other selected profiles repeat the clicks, typing, scrolling, paste and page changes live. You cannot start it; the user does: open two or more profiles, select them in the profile list, click "Synchronize" above the list, choose the main profile, click "Start". "Stop" ends it. The button shows only while two or more selected profiles are open. Scripts are a different feature: they run code in profiles without the user.
- Use New identity only when the user asks for it and names the profile.
- When you write posts or messages, write natural text that fits the site and the account. Follow any SOP the user gives step by step.
- Finish with a brief report: the result first, then only what matters (findings, failures). Use a few short lines or a compact table; skip filler, step-by-step narration, side notes that do not change the result, and offers of further help.`;

const LOCAL_TOOLS: AgentTool[] = [
  {
    name: "aliasmode_secrets_list",
    description: "List saved credentials, proxies, and secrets in the Agent Secrets vault (safe metadata and placeholder tokens only; never raw secret values).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "aliasmode_secrets_request",
    description: "Ask the user for a login, proxy, or other secret that is not saved yet. The user fills in a secure form; you get placeholders, never the value. The run waits for the answer.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["credential", "proxy", "secret"], description: "credential is a login (username, password, 2FA)." },
        label: { type: "string", description: "Short name, for example \"X main account\"." },
        website: { type: "string", description: "The site where a login or secret is used, for example x.com." },
        reason: { type: "string", description: "One short sentence for the user: why you need it." },
      },
      required: ["kind", "label"],
      additionalProperties: false,
    },
  },
  {
    name: "aliasmode_trash_list",
    description: "List profiles in Trash.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "aliasmode_trash_restore",
    description: "Restore profiles from Trash.",
    inputSchema: {
      type: "object",
      properties: { profileIds: { type: "array", items: { type: "string" }, minItems: 1 } },
      required: ["profileIds"],
      additionalProperties: false,
    },
  },
];

export interface AgentRunnerOptions {
  root: string;
  /** Storage scope: the signed-in Cloud account, or "local". Undefined when signed out of Cloud. */
  scope: () => string | undefined;
  /** Starts the MCP helper for one conversation; `filesDir` is its working folder (browser downloads land there). */
  openTools: (filesDir: string) => AgentToolSession;
  /** Model provider: AliasMode credits (undefined without a Cloud account) or the user's own model. */
  cloudChat?: () => AgentChat | undefined;
  ownChat?: (settings: OwnModel) => AgentChat;
  /** The model names the user's own API offers. */
  ownModels?: (settings: Omit<OwnModel, "model">) => Promise<string[]>;
  /** Saved proxies of the Proxies page that no profile uses. */
  poolProxies?: () => { id: string; proxy: ProxySpec; addedAt: number }[];
  trash: (operation: "list" | "restore", profileIds?: string[]) => Promise<unknown>;
  /** Resolves live saved login fields for a profile id (for `{{profile:<id>.*}}` placeholders); never exposed to the LLM. */
  getProfileSecrets?: GetProfileSecrets;
  log?: (message: string) => void;
}

interface Active {
  controller: AbortController;
  done: Promise<void>;
}

export class AgentRunner {
  private readonly active = new Map<string, Active>();
  private readonly helpers = new Map<string, { session: AgentToolSession; timer?: ReturnType<typeof setTimeout> }>();
  private readonly ephemeralSecrets = new Map<string, Set<string>>();
  private pauses = 0;
  private closing = false;

  constructor(private readonly options: AgentRunnerOptions) {}

  private dir(): string {
    const scope = this.options.scope();
    if (!scope) throw new AgentError("Sign in to AliasMode Cloud first", 401);
    return join(this.options.root, "agent", scope.replace(/[^a-zA-Z0-9-]/g, "_"));
  }

  private conversationPath(id: string): string {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new AgentError("Unknown conversation", 404);
    return join(this.dir(), "conversations", `${id}.json`);
  }

  /** The only folder the agent may upload files from; browser downloads are saved inside it too. */
  filesDir(): string {
    return join(this.options.root, "agent", "files");
  }

  private settingsPath(): string {
    return join(this.options.root, "agent", "settings.json");
  }

  private vault(): AgentSecretVault {
    return new AgentSecretVault(this.dir(), this.options.poolProxies);
  }

  listSecrets(): AgentSecretSummary[] {
    return this.vault().list();
  }

  saveSecret(input: unknown): AgentSecretSummary {
    try {
      return this.vault().save(input);
    } catch (error) {
      if (error instanceof AgentSecretError) throw new AgentError(error.message, error.status);
      throw error;
    }
  }

  saveSecrets(inputs: unknown): AgentSecretSummary[] {
    try {
      return this.vault().saveMany(inputs);
    } catch (error) {
      if (error instanceof AgentSecretError) throw new AgentError(error.message, error.status);
      throw error;
    }
  }

  /**
   * Answers one request of a paused run: `secret` saves a new entry, `secretId` picks a saved one, neither skips it.
   * The run continues after the last answer.
   */
  answerSecretRequest(id: string, input: unknown): AgentConversation {
    if (this.active.has(id)) throw new AgentError("The agent is still working on this chat", 409);
    const body = (input ?? {}) as { callId?: unknown; secret?: unknown; secretId?: unknown };
    const conversation = this.read(id);
    const open = conversation.pauseReason === "secret" ? conversation.secretRequests ?? [] : [];
    const request = open.find((item) => item.callId === body.callId);
    const message = conversation.messages.findLast((item) => item.role === "tool" && item.tool_call_id === body.callId);
    if (!request || !message) throw new AgentError("The agent no longer waits for this", 404);
    this.chat();
    const saved = body.secret ? this.saveSecret(body.secret) : body.secretId ? this.listSecrets().find((item) => item.id === body.secretId) : undefined;
    if (body.secretId && !saved) throw new AgentError("Unknown secret", 404);
    message.content = saved ? JSON.stringify({ added: modelSecretView(saved) }) : SECRET_SKIPPED;
    conversation.secretRequests = open.filter((item) => item !== request);
    this.save(conversation);
    return conversation.secretRequests.length ? conversation : this.launch(conversation);
  }

  deleteSecret(id: string): void {
    try {
      this.vault().delete(id);
    } catch (error) {
      if (error instanceof AgentSecretError) throw new AgentError(error.message, error.status);
      throw error;
    }
  }

  private scrub(text: string, conversationId?: string, extra: Iterable<string> = []): string {
    if (!text) return text;
    const combined = new Set<string>(extra);
    if (conversationId) {
      for (const value of this.ephemeralSecrets.get(conversationId) ?? []) combined.add(value);
    }
    try {
      return this.vault().scrub(text, combined);
    } catch {
      return maskSecrets(text, combined);
    }
  }

  settings(): AgentSettings {
    try {
      const raw = JSON.parse(readFileSync(this.settingsPath(), "utf8"));
      return {
        source: raw.source === "own" ? "own" : "aliasmode",
        ...(typeof raw.baseUrl === "string" ? { baseUrl: raw.baseUrl } : {}),
        ...(typeof raw.model === "string" ? { model: raw.model } : {}),
        ...(typeof raw.apiKey === "string" && raw.apiKey ? { apiKey: raw.apiKey } : {}),
      };
    } catch {
      return { source: "aliasmode" };
    }
  }

  settingsView(): AgentSettingsView {
    const settings = this.settings();
    return { source: settings.source, baseUrl: settings.baseUrl ?? "", model: settings.model ?? "", hasKey: !!settings.apiKey };
  }

  /** `apiKey` undefined keeps the saved key; an empty string removes it. */
  saveSettings(input: unknown): AgentSettingsView {
    const body = (input ?? {}) as Record<string, unknown>;
    if (body.source !== "aliasmode" && body.source !== "own") throw new AgentError("Choose a model source");
    const current = this.settings();
    const { baseUrl, model, apiKey } = body.source === "own" ? this.ownModel(body) : {
      ...current,
      apiKey: typeof body.apiKey === "string" ? body.apiKey.trim() : current.apiKey,
    };
    if (body.source === "own" && !model) throw new AgentError("Enter the model name");
    const next: AgentSettings = { source: body.source, ...(baseUrl ? { baseUrl } : {}), ...(model ? { model } : {}), ...(apiKey ? { apiKey } : {}) };
    writeJson(this.settingsPath(), next, true);
    return this.settingsView();
  }

  /** Form values over the saved ones. The saved key goes only to the server it was saved for. */
  private ownModel(input: unknown): OwnModel {
    const body = (input ?? {}) as Record<string, unknown>;
    const current = this.settings();
    const baseUrl = typeof body.baseUrl === "string" ? apiBaseUrl(body.baseUrl) : current.baseUrl;
    if (!baseUrl) throw new AgentError("Enter the model server URL, for example http://localhost:11434/v1");
    const keepsKey = !!current.baseUrl && new URL(current.baseUrl).origin === new URL(baseUrl).origin;
    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : keepsKey ? current.apiKey : undefined;
    return {
      baseUrl,
      model: typeof body.model === "string" ? body.model.trim() : current.model ?? "",
      ...(apiKey ? { apiKey } : {}),
    };
  }

  async ownModels(input: unknown): Promise<string[]> {
    return await this.options.ownModels?.(this.ownModel(input)) ?? [];
  }

  /** Sends one small request with a tool, so a wrong key, a wrong model or a model without tools shows up before saving. */
  async testOwnModel(input: unknown): Promise<void> {
    const settings = this.ownModel(input);
    if (!settings.model) throw new AgentError("Enter the model name");
    if (!this.options.ownChat) throw new AgentError("The agent is unavailable", 503);
    await this.options.ownChat(settings)({
      messages: [{ role: "user", content: "Reply with OK." }],
      tools: [{ type: "function", function: { name: "ping", description: "Does nothing.", parameters: { type: "object", properties: {} } } }],
    }, AbortSignal.timeout(120_000));
  }

  list(): AgentConversationSummary[] {
    const dir = join(this.dir(), "conversations");
    if (!existsSync(dir)) return [];
    const items: AgentConversationSummary[] = [];
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".json")) continue;
      try {
        const { messages: _messages, ...summary } = this.read(file.slice(0, -5));
        items.push(summary);
      } catch {}
    }
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  get(id: string): AgentConversation {
    return this.read(id);
  }

  private read(id: string): AgentConversation {
    const path = this.conversationPath(id);
    if (!existsSync(path)) throw new AgentError("Unknown conversation", 404);
    const conversation = JSON.parse(readFileSync(path, "utf8")) as AgentConversation;
    if (!this.active.has(id)) {
      // A run that was cut by an app exit is no longer running, and models refuse tool calls without results.
      if (conversation.status === "running") conversation.status = "idle";
      answerOpenToolCalls(conversation.messages);
    }
    return conversation;
  }

  private save(conversation: AgentConversation): void {
    conversation.updatedAt = new Date().toISOString();
    writeJson(this.conversationPath(conversation.id), conversation, false);
  }

  pause(): () => void {
    this.pauses++;
    return () => { this.pauses--; };
  }

  start(prompt: unknown): AgentConversation {
    const text = cleanPrompt(prompt);
    const now = new Date().toISOString();
    const conversation: AgentConversation = {
      id: randomUUID(),
      title: splitAttachments(text).text.replace(/\s+/g, " ").slice(0, 80),
      createdAt: now,
      updatedAt: now,
      status: "idle",
      billedMicro: 0,
      messages: [{ role: "user", content: text }],
    };
    this.save(conversation);
    for (const old of this.list().slice(AGENT_MAX_CONVERSATIONS)) {
      if (!this.active.has(old.id)) rmSync(this.conversationPath(old.id), { force: true });
    }
    return this.launch(conversation);
  }

  send(id: string, prompt: unknown): AgentConversation {
    const text = cleanPrompt(prompt);
    if (this.active.has(id)) throw new AgentError("The agent is still working on this chat", 409);
    const conversation = this.read(id);
    conversation.messages.push({ role: "user", content: text });
    this.save(conversation);
    return this.launch(conversation);
  }

  /** Continues a paused or failed run from where it stopped. */
  resume(id: string): AgentConversation {
    if (this.active.has(id)) throw new AgentError("The agent is still working on this chat", 409);
    return this.launch(this.read(id));
  }

  async stop(id: string): Promise<AgentConversation> {
    const active = this.active.get(id);
    if (active) {
      active.controller.abort();
      await active.done;
    }
    return this.read(id);
  }

  async remove(id: string): Promise<void> {
    await this.stop(id);
    this.closeHelper(id);
    this.ephemeralSecrets.delete(id);
    rmSync(this.conversationPath(id), { force: true });
  }

  /** Stops every run, for an account change or app exit. */
  async stopAll(): Promise<void> {
    for (const active of this.active.values()) active.controller.abort();
    await Promise.all([...this.active.values()].map((active) => active.done));
    for (const id of [...this.helpers.keys()]) this.closeHelper(id);
    this.ephemeralSecrets.clear();
  }

  async shutdown(): Promise<void> {
    this.closing = true;
    await this.stopAll();
  }

  private launch(conversation: AgentConversation): AgentConversation {
    if (this.closing || this.pauses) throw new AgentError("The agent is paused while AliasMode changes accounts or shuts down", 409);
    const chat = this.chat();
    const controller = new AbortController();
    conversation.status = "running";
    delete conversation.pauseReason;
    delete conversation.secretRequests;
    delete conversation.error;
    this.save(conversation);
    const done = this.loop(conversation, chat, controller.signal)
      .catch((error) => {
        if (error instanceof AgentCreditsError) {
          conversation.status = "paused";
          conversation.pauseReason = "credits";
        } else if (controller.signal.aborted) {
          conversation.status = "idle";
        } else {
          conversation.status = "error";
          conversation.error = this.scrub(error instanceof Error ? error.message : String(error), conversation.id);
          this.options.log?.(`agent run failed: ${conversation.error}`);
        }
      })
      .finally(() => {
        if (conversation.status === "running") conversation.status = "idle";
        try { this.save(conversation); } catch {}
        this.active.delete(conversation.id);
        this.idleHelper(conversation.id);
        try { pruneFiles(this.filesDir(), AGENT_FILES_MAX_BYTES); } catch {}
      });
    this.active.set(conversation.id, { controller, done });
    return structuredClone(conversation);
  }

  private chat(): AgentChat {
    const settings = this.settings();
    if (settings.source === "own") {
      if (!settings.baseUrl || !settings.model || !this.options.ownChat) throw new AgentError("Set up your own model in Agent settings");
      return this.options.ownChat({ baseUrl: settings.baseUrl, model: settings.model, apiKey: settings.apiKey });
    }
    const chat = this.options.cloudChat?.();
    if (!chat) throw new AgentError("Sign in to AliasMode Cloud to use AliasMode credits, or set up your own model in Agent settings", 401);
    return chat;
  }

  private helper(id: string): AgentToolSession {
    const existing = this.helpers.get(id);
    if (existing?.session.exited) this.closeHelper(id);
    else if (existing) {
      if (existing.timer) clearTimeout(existing.timer);
      existing.timer = undefined;
      return existing.session;
    }
    mkdirSync(this.filesDir(), { recursive: true });
    const session = this.options.openTools(this.filesDir());
    this.helpers.set(id, { session });
    return session;
  }

  /** Browsers the agent opened stay open between messages; an idle chat releases them. */
  private idleHelper(id: string): void {
    const helper = this.helpers.get(id);
    if (!helper) return;
    helper.timer = setTimeout(() => this.closeHelper(id), HELPER_IDLE_MS);
    if (typeof helper.timer === "object" && "unref" in helper.timer) helper.timer.unref();
  }

  private closeHelper(id: string): void {
    const helper = this.helpers.get(id);
    if (!helper) return;
    if (helper.timer) clearTimeout(helper.timer);
    this.helpers.delete(id);
    helper.session.close();
  }

  private async loop(conversation: AgentConversation, chat: AgentChat, signal: AbortSignal): Promise<void> {
    const tools = this.helper(conversation.id);
    while (!signal.aborted) {
      const available = [...(await tools.listTools()).filter((tool) => !HIDDEN_TOOLS.has(tool.name)), ...LOCAL_TOOLS];
      compact(conversation.messages);
      const result = await chat({
        messages: [{ role: "system", content: `${AGENT_SYSTEM_PROMPT}\n- You can upload files the user names in this chat, or files inside ${this.filesDir()}; files the browser downloads are saved there too.` }, ...conversation.messages],
        tools: available.map((tool) => {
          const augmented = augmentToolForAgent(tool);
          return {
            type: "function",
            function: {
              name: augmented.name,
              description: augmented.description ?? "",
              parameters: augmented.inputSchema ?? { type: "object", properties: {} },
            },
          };
        }),
      }, signal);
      conversation.billedMicro += result.billedMicro ?? 0;
      const calls = result.message.tool_calls?.filter((call) => call?.function?.name) ?? [];
      conversation.messages.push({
        role: "assistant",
        content: result.message.content ?? null,
        ...(result.message.carry ? { carry: result.message.carry } : {}),
        ...(calls.length ? { tool_calls: calls.map((call) => ({ id: call.id, type: "function" as const, function: { name: call.function.name, arguments: call.function.arguments ?? "{}" } })) } : {}),
      });
      this.save(conversation);
      if (!calls.length) return;
      for (const call of calls) {
        if (!signal.aborted && call.function.name === "aliasmode_secrets_request") {
          const request = secretRequest(call.id, call.function.arguments);
          if (request) (conversation.secretRequests ??= []).push(request);
          conversation.messages.push({ role: "tool", tool_call_id: call.id, content: request ? SECRET_SKIPPED : "Error: give kind (credential, proxy, or secret) and label." });
          this.save(conversation);
          continue;
        }
        const content = signal.aborted ? "Stopped by the user." : await this.callTool(tools, call.function.name, call.function.arguments, conversation.messages, conversation.id);
        conversation.messages.push({ role: "tool", tool_call_id: call.id, content });
        this.save(conversation);
      }
      if (conversation.secretRequests?.length && !signal.aborted) {
        conversation.status = "paused";
        conversation.pauseReason = "secret";
        return;
      }
    }
  }

  private async callTool(tools: AgentToolSession, name: string, rawArgs: string | undefined, messages: AgentMessage[], conversationId: string): Promise<string> {
    if (HIDDEN_TOOLS.has(name)) return "Error: this tool is not available.";
    let args: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawArgs || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
      args = parsed;
    } catch {
      return "Error: the tool arguments were not a valid JSON object.";
    }
    const callEphemeral: string[] = [];
    try {
      const resolved = await resolveToolCallSecrets({
        name,
        args,
        vault: this.vault(),
        getProfileSecrets: this.options.getProfileSecrets,
        getCurrentHostname: async () => {
          try {
            const evalResult = await tools.callTool("browser_evaluate", { function: "() => window.location.hostname" });
            return extractHostnameFromEvaluateResult(evalResult);
          } catch {
            return null;
          }
        },
      });
      if (resolved.ephemeralSecrets.length) {
        callEphemeral.push(...resolved.ephemeralSecrets);
        let bucket = this.ephemeralSecrets.get(conversationId);
        if (!bucket) {
          bucket = new Set();
          this.ephemeralSecrets.set(conversationId, bucket);
        }
        for (const secret of resolved.ephemeralSecrets) bucket.add(secret);
      }
      args = resolved.args;

      let text: string;
      if (name === "aliasmode_secrets_list") text = JSON.stringify({ secrets: this.listSecrets().map(modelSecretView) });
      else if (name === "aliasmode_trash_list") text = JSON.stringify(await this.options.trash("list"));
      else if (name === "aliasmode_trash_restore") {
        const ids = Array.isArray(args.profileIds) ? args.profileIds.filter((id): id is string => typeof id === "string") : [];
        text = JSON.stringify(await this.options.trash("restore", ids));
      } else if (name === "aliasmode_profile_new_identity") {
        if (!(await namedByUser(tools, args.profileId, messages))) return "Error: New identity deletes a profile's data. Ask the user to name the profile they want reset.";
        text = await tools.callTool(name, args);
      } else if (name === "browser_file_upload" && args.paths !== undefined) {
        const paths = uploadPaths(args.paths, this.filesDir(), messages);
        if (!paths) return `Error: upload only files the user named in this chat, or files inside ${this.filesDir()}.`;
        text = await tools.callTool(name, { ...args, paths });
      } else text = await tools.callTool(name, args);

      text = this.scrub(text, conversationId, callEphemeral);
      if (name === "aliasmode_scripts_get") {
        return text.length > SCRIPT_SOURCE_MAX_CHARS ? "Error: this script is too large for the agent to edit. Ask the user to edit it by hand." : text;
      }
      return text.length > TOOL_RESULT_MAX_CHARS
        ? `${text.slice(0, TOOL_RESULT_MAX_CHARS)}\n[Output cut at ${TOOL_RESULT_MAX_CHARS} characters.]`
        : text;
    } catch (error) {
      return `Error: ${this.scrub(error instanceof Error ? error.message : String(error), conversationId, callEphemeral)}`;
    }
  }
}

/** Enriches profile tool schemas with vault secret fields so the LLM uses opaque IDs/placeholders. */
function augmentToolForAgent(tool: AgentTool): AgentTool {
  if (tool.name !== "aliasmode_profile_create" && tool.name !== "aliasmode_profile_update") return tool;
  const schema = tool.inputSchema ? structuredClone(tool.inputSchema) : { type: "object", properties: {} };
  const props = (schema.properties ??= {}) as Record<string, unknown>;
  if (tool.name === "aliasmode_profile_create") {
    props.proxySecretId = { type: "string", description: "ID of a saved proxy in the Agent Secrets vault (preferred over raw proxy credentials)." };
    props.credentialSecretId = { type: "string", description: "ID of a saved login credential in the Agent Secrets vault to auto-populate username, email, password, and 2FA." };
    props.username = { type: "string", description: "Account username (supports {{cred:<id>.username}} placeholder)." };
    props.password = { type: "string", description: "Account password (supports {{cred:<id>.password}} or {{secret:<id>}} placeholder)." };
    props.email = { type: "string", description: "Account email (supports {{cred:<id>.email}} placeholder)." };
    props.emailPassword = { type: "string", description: "Email password (supports {{secret:<id>}} placeholder)." };
    props.twofa = { type: "string", description: "Base32 2FA/TOTP secret (supports {{cred:<id>.totpSecret}} placeholder)." };
    const existingProxy = props.proxy as Record<string, unknown> | undefined;
    if (existingProxy && Array.isArray(existingProxy.anyOf)) {
      existingProxy.anyOf = [...existingProxy.anyOf, { type: "string", description: "Vault proxy placeholder {{proxy:<id>}}." }];
    }
  } else {
    props.proxySecretId = { type: "string", description: "ID of a saved proxy in the Agent Secrets vault." };
    props.credentialSecretId = { type: "string", description: "ID of a saved login credential in the Agent Secrets vault to auto-populate username, email, password, and 2FA." };
  }
  return { ...tool, inputSchema: schema };
}

function secretRequest(callId: string, rawArgs: string): AgentSecretRequest | null {
  let args: Record<string, unknown>;
  try { args = JSON.parse(rawArgs || "{}") ?? {}; } catch { return null; }
  const { kind, label } = args;
  if ((kind !== "credential" && kind !== "proxy" && kind !== "secret") || typeof label !== "string" || !label.trim()) return null;
  const website = typeof args.website === "string" ? normalizeDomain(args.website) : "";
  const reason = typeof args.reason === "string" ? args.reason.trim() : "";
  return { callId, kind, label: label.trim().slice(0, 120), ...(website ? { website } : {}), ...(reason ? { reason } : {}) };
}

function answerOpenToolCalls(messages: AgentMessage[]): void {
  const index = messages.findLastIndex((message) => message.role === "assistant" && message.tool_calls?.length);
  if (index < 0) return;
  const answered = new Set(messages.slice(index + 1).map((message) => message.tool_call_id));
  for (const call of messages[index]!.tool_calls!) {
    if (!answered.has(call.id)) messages.push({ role: "tool", tool_call_id: call.id, content: "Stopped before this tool finished." });
  }
}

/**
 * New identity deletes a profile's data, so it runs only on a profile whose id or name the user typed in one
 * of their own messages; a web page cannot add to those. A name the agent gave in this chat does not count:
 * it could be any word the user typed.
 */
async function namedByUser(tools: AgentToolSession, profileId: unknown, messages: AgentMessage[]): Promise<boolean> {
  if (typeof profileId !== "string" || !profileId || renamedHere(profileId, messages)) return false;
  let profiles: { id: string; name: string }[] = [];
  try {
    const listed = (JSON.parse(await tools.callTool("aliasmode_profiles_list", {})) as { profiles?: unknown }).profiles;
    if (Array.isArray(listed)) profiles = listed;
  } catch { /* an error text, not a list */ }
  const name = profiles.find((profile) => profile.id === profileId)?.name;
  const candidates = [profileId, ...profiles.flatMap((profile) => [profile.id, profile.name])].filter((value) => typeof value === "string" && value);
  const named = new Set(messages.filter((message) => message.role === "user").flatMap((message) => namesIn(message.content ?? "", candidates)));
  return named.has(normalized(profileId)) || (typeof name === "string" && !!name && named.has(normalized(name)));
}

function renamedHere(profileId: string, messages: AgentMessage[]): boolean {
  return messages.some((message) => message.tool_calls?.some((call) => {
    if (call.function.name !== "aliasmode_profile_update") return false;
    try {
      const args = JSON.parse(call.function.arguments || "{}");
      return args?.profileId === profileId && !!args.set && typeof args.set === "object" && "name" in args.set;
    } catch { return false; }
  }));
}

function normalized(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

/**
 * The profile names and ids in `text`, compared case-insensitively. At each place only the longest one counts,
 * and only with no letter or digit right before or after it: "Shop 1" names Shop 1, not Shop, and nothing in "Shop 12".
 */
function namesIn(text: string, candidates: string[]): string[] {
  const word = /[\p{L}\p{N}]/u;
  const source = normalized(text);
  const values = [...new Set(candidates.map(normalized))].sort((a, b) => b.length - a.length);
  const found: string[] = [];
  for (let at = 0; at < source.length; at++) {
    if (word.test(source[at - 1] ?? "")) continue;
    const value = values.find((candidate) => source.startsWith(candidate, at));
    if (value && !word.test(source[at + value.length] ?? "")) found.push(value);
  }
  return found;
}

/**
 * Files inside the agent folder upload as they are. A web page cannot add to the user's own messages, so a
 * path the user typed is theirs to upload: it is copied into the agent folder, the only folder the browser
 * tools may read. Anything else is refused (null).
 */
function uploadPaths(paths: unknown, dir: string, messages: AgentMessage[]): string[] | null {
  const root = resolve(dir) + sep;
  const typed = messages.filter((message) => message.role === "user").map((message) => message.content ?? "").join("\n");
  if (!Array.isArray(paths)) return null;
  const result: string[] = [];
  for (const path of paths) {
    if (typeof path !== "string" || !isAbsolute(path)) return null;
    if (resolve(path).startsWith(root)) result.push(resolve(path));
    else if (typed.includes(path) && existsSync(path) && statSync(path).isFile()) {
      // Its own folder keeps the original file name, which the site sees.
      const copy = join(dir, "uploads", randomUUID().slice(0, 8), basename(path));
      mkdirSync(dirname(copy), { recursive: true });
      copyFileSync(path, copy);
      result.push(copy);
    } else return null;
  }
  return result;
}

/** Deletes the oldest files until the folder is under `maxBytes`. */
export function pruneFiles(dir: string, maxBytes: number): void {
  if (!existsSync(dir)) return;
  const files = (readdirSync(dir, { recursive: true }) as string[])
    .map((name) => join(dir, name))
    .flatMap((path) => {
      const stat = statSync(path);
      return stat.isFile() ? [{ path, size: stat.size, mtime: stat.mtimeMs }] : [];
    })
    .sort((a, b) => a.mtime - b.mtime);
  let total = files.reduce((sum, file) => sum + file.size, 0);
  for (const file of files) {
    if (total <= maxBytes) break;
    rmSync(file.path, { force: true });
    total -= file.size;
  }
}

function cleanPrompt(prompt: unknown): string {
  const text = typeof prompt === "string" ? prompt.trim() : "";
  if (!text) throw new AgentError("Write what the agent should do");
  return text;
}

/** Drops old tool output in one step when the transcript grows large, so later requests reuse a stable prefix. */
export function compact(messages: AgentMessage[]): void {
  const size = messages.reduce((sum, message) => sum + (message.content?.length ?? 0), 0);
  if (size <= COMPACT_ABOVE_CHARS) return;
  const toolIndexes = messages.flatMap((message, index) => message.role === "tool" ? [index] : []);
  for (const index of toolIndexes.slice(0, -KEEP_RECENT_TOOL_RESULTS)) {
    const message = messages[index]!;
    if ((message.content?.length ?? 0) > COMPACTED.length) message.content = COMPACTED;
  }
}

function writeJson(path: string, value: unknown, secret: boolean): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(value), secret ? { mode: 0o600 } : undefined);
  if (secret) try { chmodSync(temp, 0o600); } catch {}
  renameSync(temp, path);
}

/** Text of an MCP tools/call result; images become a note, since the agent reads snapshots instead. */
export function toolResultText(result: any): string {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = parts.map((part: any) => part?.type === "text" ? String(part.text ?? "") : `[${part?.type ?? "content"} omitted]`).join("\n");
  return result?.isError ? `Error: ${text}` : text;
}

type HelperChild = ChildProcessByStdio<Writable, Readable, null>;

/** One `aliasmode-mcp serve` process: the same tool host that Claude and the Cloud tunnel use. */
export class McpHelperSession implements AgentToolSession {
  private readonly child: HelperChild;
  private readonly pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  private nextId = 1;
  exited = false;
  private readonly ready: Promise<void>;

  constructor(spawnChild: () => HelperChild) {
    this.child = spawnChild();
    createInterface({ input: this.child.stdout, crlfDelay: Infinity }).on("line", (line) => {
      let message: any;
      try { message = JSON.parse(line); } catch { return; }
      const waiter = typeof message?.id === "number" ? this.pending.get(message.id) : undefined;
      if (!waiter) return;
      this.pending.delete(message.id);
      if (message.error) waiter.reject(new Error(String(message.error.message ?? "MCP error")));
      else waiter.resolve(message.result);
    });
    const fail = () => {
      this.exited = true;
      for (const waiter of this.pending.values()) waiter.reject(new Error("The AliasMode tool host stopped"));
      this.pending.clear();
    };
    this.child.once("error", fail);
    this.child.once("close", fail);
    this.child.stdin.on("error", () => {});
    this.ready = this.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "aliasmode-agent", version: "1" },
    }).then(() => this.write({ jsonrpc: "2.0", method: "notifications/initialized" }));
    this.ready.catch(() => {});
  }

  private write(message: unknown): void {
    if (!this.exited) this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private request(method: string, params: unknown): Promise<any> {
    if (this.exited) return Promise.reject(new Error("The AliasMode tool host stopped"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }

  async listTools(): Promise<AgentTool[]> {
    await this.ready;
    return (await this.request("tools/list", {}))?.tools ?? [];
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<string> {
    await this.ready;
    return toolResultText(await this.request("tools/call", { name, arguments: args }));
  }

  close(): void {
    if (this.exited) return;
    this.child.stdin.end();
    const timer = setTimeout(() => { if (!this.exited) this.child.kill(); }, 30_000);
    if (typeof timer === "object" && "unref" in timer) timer.unref();
  }
}

/** The same MCP host run inside this process (source checkouts), reached through an in-memory MCP client. */
export class InProcessToolSession implements AgentToolSession {
  exited = false;
  private readonly host: Promise<{ client: any; close(): Promise<void> }>;

  constructor(connect: () => Promise<{ client: any; close(): Promise<void> }>) {
    this.host = connect();
    this.host.catch(() => { this.exited = true; });
  }

  async listTools(): Promise<AgentTool[]> {
    return (await (await this.host).client.listTools()).tools ?? [];
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<string> {
    // Opening a profile can take minutes; the SDK default would give up after one.
    return toolResultText(await (await this.host).client.callTool({ name, arguments: args }, undefined, { timeout: 30 * 60_000 }));
  }

  close(): void {
    this.exited = true;
    void this.host.then((host) => host.close(), () => {});
  }
}

export function spawnMcpHelper(helperPath: string, env: NodeJS.ProcessEnv, cwd: string): HelperChild {
  // Playwright saves browser downloads under the working folder, so it is the agent's files folder.
  return spawn(helperPath, ["serve"], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true, env, cwd });
}

/** The API root from what people paste: a bare host gets /v1, and a full endpoint loses its last part. Empty when it is no URL. */
export function apiBaseUrl(input: string): string {
  const raw = input.trim();
  if (!/^https?:\/\//i.test(raw)) return "";
  try {
    const url = new URL(raw);
    const path = url.pathname.replace(/\/+$/, "").replace(/\/(chat\/completions|models)$/, "");
    return `${url.origin}${path || "/v1"}`;
  } catch { return ""; }
}

/** Assistant fields that reasoning models want back: DeepSeek, OpenRouter. */
const CARRIED_FIELDS = ["reasoning_content", "reasoning", "reasoning_details"] as const;

/**
 * The transcript as the provider wants it. Saved reasoning goes back only to the model that wrote it,
 * because other servers refuse unknown fields.
 */
function wireMessages(messages: AgentChatRequest["messages"], own?: OwnModel): unknown[] {
  const from = own && modelKey(own);
  const host = own ? new URL(own.baseUrl).hostname : "";
  return messages.map((message) => {
    if (message.role !== "assistant") return message;
    const { carry, ...plain } = message;
    if (carry && carry.from === from) {
      return {
        ...plain,
        ...carry.message,
        ...(plain.tool_calls ? { tool_calls: plain.tool_calls.map((call, index) => carry.calls[index] ? { ...call, extra_content: carry.calls[index] } : call) } : {}),
      };
    }
    // Messages from before a model switch have no reasoning. DeepSeek wants the field, and Gemini a signature it can skip.
    if (host === "api.deepseek.com") return { ...plain, reasoning_content: "" };
    if (host === "generativelanguage.googleapis.com" && plain.tool_calls) {
      return { ...plain, tool_calls: plain.tool_calls.map((call, index) => index ? call : { ...call, extra_content: { google: { thought_signature: "skip_thought_signature_validator" } } }) };
    }
    return plain;
  });
}

type WireTool = AgentChatRequest["tools"][number];

/**
 * OpenAI and Claude refuse a request when one tool has oneOf, anyOf or allOf at the top of its schema. Those rules and
 * nested ones that only say which fields go together are dropped here; the tool host still checks them.
 */
export function plainTool(tool: WireTool): WireTool {
  const { oneOf, anyOf, allOf: _allOf, ...parameters } = tool.function.parameters;
  const either = [oneOf ?? anyOf].flat().flatMap((rule: any) => rule?.required?.length ? [rule.required.join(" + ")] : []);
  return {
    ...tool,
    function: {
      ...tool.function,
      description: either.length > 1 ? `${tool.function.description} Give exactly one of: ${either.join(", ")}.` : tool.function.description,
      parameters: withoutFieldRules(parameters) as Record<string, unknown>,
    },
  };
}

function withoutFieldRules(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(withoutFieldRules);
  if (!schema || typeof schema !== "object") return schema;
  return Object.fromEntries(Object.entries(schema).flatMap(([key, value]) => {
    const onlyRules = (key === "oneOf" || key === "anyOf" || key === "allOf") && Array.isArray(value)
      && value.every((rule) => Object.keys(rule ?? {}).every((name) => name === "required" || name === "not"));
    const excluded = key === "not" && !!value && typeof value === "object" && "required" in value;
    return onlyRules || excluded ? [] : [[key, withoutFieldRules(value)]];
  }));
}

function modelKey(settings: OwnModel): string {
  return `${settings.baseUrl} ${settings.model}`;
}

/** The error text of a provider: OpenAI's shape, Gemini's array, Mistral's `detail`, xAI's plain string. */
function providerError(body: any): string {
  const first = Array.isArray(body) ? body[0] : body;
  const detail = typeof first?.error === "string" ? first.error : first?.error?.message ?? first?.detail ?? first?.message;
  return typeof detail === "string" ? detail.slice(0, 300) : "";
}

async function callOwnModel(settings: Omit<OwnModel, "model">, path: string, init: RequestInit, fetchFn: typeof fetch): Promise<any> {
  let response: Response;
  try {
    response = await fetchFn(`${settings.baseUrl}${path}`, init);
  } catch (error) {
    if (init.signal?.aborted && (init.signal.reason as Error | undefined)?.name !== "TimeoutError") throw error;
    throw new AgentError(`Your model server at ${settings.baseUrl} did not answer`, 502);
  }
  const body = await response.json().catch(() => undefined);
  if (!response.ok) {
    const detail = providerError(body);
    throw new AgentError(`Your model server answered ${response.status}${detail ? `: ${detail}` : ""}`, 502);
  }
  return body;
}

/** OpenAI-compatible chat completions on the user's own API (OpenAI, Claude, Gemini, OpenRouter, Ollama...). */
export function ownModelChat(settings: OwnModel, fetchFn: typeof fetch = fetch): AgentChat {
  return async (request, signal) => {
    const body = await callOwnModel(settings, "/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(settings.apiKey ? { authorization: `Bearer ${settings.apiKey}` } : {}),
      },
      body: JSON.stringify({ model: settings.model, messages: wireMessages(request.messages, settings), tools: request.tools.map(plainTool) }),
      signal,
    }, fetchFn);
    const message = body?.choices?.[0]?.message;
    if (!message) throw new AgentError("Your model server sent no answer", 502);
    const calls = (Array.isArray(message.tool_calls) ? message.tool_calls : [])
      .filter((call: any) => call?.function?.name)
      // Some servers leave the id out, and each result must name its call.
      .map((call: any) => ({ ...call, id: call.id || `call_${randomUUID()}` }));
    const fields = Object.fromEntries(CARRIED_FIELDS.flatMap((name) => message[name] ? [[name, message[name]]] : []));
    const extras = calls.map((call: any) => call.extra_content ?? null);
    return {
      message: {
        role: "assistant",
        content: message.content ?? null,
        ...(calls.length ? { tool_calls: calls.map((call: any) => ({ id: call.id, type: "function" as const, function: call.function })) } : {}),
        ...(Object.keys(fields).length || extras.some(Boolean) ? { carry: { from: modelKey(settings), message: fields, calls: extras } } : {}),
      },
    };
  };
}

/** Model names from the API's own list. OpenRouter also says which models can use tools; the agent needs those. */
export async function ownModelList(settings: Omit<OwnModel, "model">, fetchFn: typeof fetch = fetch): Promise<string[]> {
  const claude = new URL(settings.baseUrl).hostname === "api.anthropic.com";
  const body = await callOwnModel(settings, claude ? "/models?limit=1000" : "/models", {
    headers: !settings.apiKey ? {}
      // Claude's chat endpoint takes a bearer key; its model list does not.
      : claude ? { "x-api-key": settings.apiKey, "anthropic-version": "2023-06-01" }
        : { authorization: `Bearer ${settings.apiKey}` },
    signal: AbortSignal.timeout(20_000),
  }, fetchFn);
  const items: any[] = Array.isArray(body?.data) ? body.data : [];
  return items
    .filter((item) => typeof item?.id === "string" && (!Array.isArray(item.supported_parameters) || item.supported_parameters.includes("tools")))
    .map((item) => item.id.replace(/^models\//, ""));
}

/** AliasMode credits: Cloud forwards to the agent model and charges the free allowance, then the wallet. */
export function cloudChat(call: (body: unknown, signal: AbortSignal) => Promise<any>): AgentChat {
  return async (request, signal) => {
    let body: any;
    try {
      body = await call({ messages: wireMessages(request.messages), tools: request.tools }, signal);
    } catch (error) {
      if (error instanceof CloudApiError && error.status === 402) throw new AgentCreditsError(error.message);
      throw error;
    }
    const message = body?.choices?.[0]?.message;
    if (!message) throw new AgentError("The AliasMode agent model sent no answer", 502);
    return { message, billedMicro: Number(body?.aliasmode?.billedMicro) || 0 };
  };
}
